import {existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  runWithConcurrency,
  sha256Hex,
} from './lib/cli-utils.js';
import type {ManifestEntry} from './r2-diff.js';
import {META_MAX_BYTES} from './snapshot-caps.js';

/** Relative path of the canonical Cap'n Proto entity registry snapshot under `v1/`. */
export const REGISTRY_BIN_REL_PATH = 'registry.capnp.bin';

/** Relative path of the atomic runtime swap metadata file under `v1/`. */
export const META_JSON_REL_PATH = 'meta.json';

/** Maximum byte size permitted for `v1/meta.json`. */
export const MAX_META_JSON_BYTES = META_MAX_BYTES;

/** Relative prefix under `v1/` reserved for immutable registry backups (never pruned). */
export const REGISTRY_HISTORY_PREFIX = 'registry-history/';
/** R2 prefix for the monthly `archive/<YYYY-MM>/summary.json` snapshots (#138). */
export const ARCHIVE_PREFIX = 'archive/';

/** Pointer manifest paths uploaded in Phase 2 after data files are present. */
export const POINTER_FILE_PATHS = new Set([
  'index.json',
  'client-index.json',
  'entity-index.json',
  REGISTRY_BIN_REL_PATH,
  'agencies.json',
  'changelog.json',
  'feed-state.json',
  'geo/index.json',
]);

/** Grouped relative snapshot paths for phased atomic R2 publishing. */
export interface PublishPhases {
  /** Shards, transfer graph, regional/geo bundles, station hubs, ID buckets, and trip snapshots uploaded in Phase 1. */
  dataFiles: string[];
  /** Pointer manifests (`index.json`, `client-index.json`, `entity-index.json`, `registry.capnp.bin`, `agencies.json`, `changelog.json`, `feed-state.json`, `geo/index.json`) uploaded in Phase 2. */
  pointerFiles: string[];
  /** True when `meta.json` was present and reserved for Phase 2b atomic swap. */
  hasMetaFile?: boolean;
}

/**
 * Compares two POSIX paths using ASCII/UTF-16 code-unit order (`<` / `>`) rather than
 * host locale collation, keeping order consistent with `scripts/r2-diff.ts`.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns `true` when `relPath` lives under a protected R2 prefix (`registry-history/`
 * or `archive/`) that Phase 3 stale-object pruning must never delete.
 */
export function isProtectedR2Path(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return (
    normalized.startsWith(REGISTRY_HISTORY_PREFIX) ||
    normalized.startsWith(ARCHIVE_PREFIX)
  );
}

/**
 * Filters candidate stale R2 relative paths to exclude protected immutable prefixes
 * such as `registry-history/`.
 */
export function filterPrunableR2Paths(relPaths: readonly string[]): string[] {
  return relPaths.filter((rel) => !isProtectedR2Path(rel));
}

/**
 * Builds the immutable `v1/`-relative R2 backup path for a changed `registry.capnp.bin`
 * (`registry-history/<YYYY-MM-DD>-<sha12>.capnp.bin`).
 */
export function buildRegistryBackupRelPath(
  sha256: string,
  now: Date = new Date(),
): string {
  const dateUtc = now.toISOString().slice(0, 10);
  const sha12 = sha256.trim().toLowerCase().slice(0, 12);
  if (!/^[0-9a-f]{12}$/.test(sha12)) {
    throw new Error(
      `Invalid SHA-256 digest for registry backup path: ${sha256}`,
    );
  }
  return `${REGISTRY_HISTORY_PREFIX}${dateUtc}-${sha12}.capnp.bin`;
}

/**
 * Partitions relative snapshot paths into Phase 1 data objects and Phase 2 pointer files,
 * excluding `meta.json` (Phase 2b atomic swap) and `manifest.json` (committed last after
 * stale deletions).
 */
export function partitionPublishPhases(
  relPaths: readonly string[],
): PublishPhases {
  const dataFiles: string[] = [];
  const pointerFiles: string[] = [];
  let hasMetaFile = false;
  for (const raw of relPaths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel === 'manifest.json') {
      continue;
    }
    if (rel === META_JSON_REL_PATH) {
      hasMetaFile = true;
      continue;
    }
    if (POINTER_FILE_PATHS.has(rel)) {
      pointerFiles.push(rel);
    } else {
      dataFiles.push(rel);
    }
  }
  dataFiles.sort(compareCodeUnits);
  pointerFiles.sort(compareCodeUnits);
  return {dataFiles, pointerFiles, ...(hasMetaFile ? {hasMetaFile: true} : {})};
}

/** Options for {@link executePublishPhases} implementing strict phased atomic R2 rollout. */
export interface ExecutePublishPhasesOptions {
  /** Relative paths of changed files to upload (excluding `manifest.json`). */
  filesToUploadRel: readonly string[];
  /** Relative paths of obsolete R2 objects to delete after pointers and `meta.json` update. */
  staleToDelete: readonly string[];
  /** Callback uploading a single relative path to the target bucket. */
  uploadFile: (rel: string) => Promise<void>;
  /** Callback deleting a single stale relative path from the target bucket. */
  deleteFile: (rel: string) => Promise<void>;
  /** Optional batched stale deletion callback (for S3 `DeleteObjectsCommand`). */
  deleteFilesBatch?: (rels: readonly string[]) => Promise<void>;
  /** Callback uploading `meta.json` in Phase 2b strictly after data files, backups, and pointers succeed. */
  uploadMeta?: () => Promise<void>;
  /** Callback uploading `manifest.json` last after all uploads and stale deletions finish. */
  uploadManifest: () => Promise<void>;
  /** Optional hook executed after Phase 1 and before Phase 2 pointer rollout (for example immutable registry backup). */
  beforePointerRollout?: () => Promise<void>;
  /** Maximum concurrent object puts/deletes per phase (default `8`). */
  concurrency?: number;
}

/**
 * Executes strict phased atomic R2 snapshot publishing:
 * Phase 1 uploads payload objects (shards, transfer graph, ID buckets, hubs, trips);
 * optional pre-pointer hook archives immutable `registry-history/` backups;
 * Phase 2 uploads pointer manifests (`index.json`, `entity-index.json`, `registry.capnp.bin`, `feed-state.json`);
 * Phase 2b uploads `meta.json` (atomic runtime swap) strictly after Phase 1, backup, and Phase 2 succeed;
 * Phase 3 prunes non-protected stale objects and uploads `manifest.json` last.
 */
export async function executePublishPhases(
  opts: ExecutePublishPhasesOptions,
): Promise<void> {
  const concurrency = opts.concurrency ?? 8;
  const {dataFiles, pointerFiles} = partitionPublishPhases(
    opts.filesToUploadRel,
  );
  if (dataFiles.length > 0) {
    await runWithConcurrency(dataFiles, concurrency, opts.uploadFile);
  }
  if (opts.beforePointerRollout) {
    await opts.beforePointerRollout();
  }
  for (const rel of pointerFiles) {
    await opts.uploadFile(rel);
  }
  if (opts.uploadMeta) {
    await opts.uploadMeta();
  }
  const prunableStale = filterPrunableR2Paths(opts.staleToDelete);
  if (prunableStale.length > 0) {
    if (opts.deleteFilesBatch) {
      await opts.deleteFilesBatch(prunableStale);
    } else {
      await runWithConcurrency(prunableStale, concurrency, opts.deleteFile);
    }
  }
  await opts.uploadManifest();
}

/** Options for {@link stampSnapshotMeta}. */
export interface StampSnapshotMetaOptions {
  /** Optional explicit `feed-state.json` path checked before `<dataRoot>/feed-state.json`. */
  feedStatePath?: string;
}

/**
 * Resolves the feed-state cache path for publishing `DEFAULT_DATA_V1_DIR`.
 * Returns `undefined` for custom `--data-dir` paths so they stay isolated to
 * `<dataRoot>/feed-state.json`.
 */
export function resolvePublishFeedStatePath(
  dataRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (resolve(dataRoot) !== resolve(DEFAULT_DATA_V1_DIR)) {
    return undefined;
  }
  const cacheDir = resolve(
    env.WAITGRADE_FEEDS_DIR?.trim() || join(REPO_ROOT, '.cache', 'feeds'),
  );
  return join(cacheDir, 'feed-state.json');
}

function computeZipSha256(
  dataRoot: string,
  filesMap: Record<string, ManifestEntry>,
  feedStatePath?: string,
): string {
  const candidates = [
    ...(feedStatePath ? [feedStatePath] : []),
    join(dataRoot, 'feed-state.json'),
  ];
  for (const statePath of candidates) {
    if (!existsSync(statePath)) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(statePath, 'utf-8')) as {
        feeds?: Record<string, {zipSha256?: string}>;
      };
      const entries = Object.entries(parsed.feeds ?? {})
        .filter(([, v]) => typeof v?.zipSha256 === 'string' && v.zipSha256)
        .sort(([a], [b]) => compareCodeUnits(a, b));
      if (entries.length > 0) {
        return sha256Hex(
          entries.map(([id, v]) => `${id}:${v.zipSha256}\n`).join(''),
        );
      }
    } catch {
      // Fall through to deterministic shard hash fallback.
    }
  }
  const shardLines = Object.keys(filesMap)
    .filter((rel) => rel.startsWith('feeds/') && rel.endsWith('.capnp.bin'))
    .sort(compareCodeUnits)
    .map((rel) => `${rel}:${filesMap[rel].sha256}\n`)
    .join('');
  return sha256Hex(shardLines);
}

/**
 * Stamps deterministic `contentSha256` and `zipSha256` into `dataRoot/meta.json` when
 * present, writes atomically, enforces the `< 50 KB` size cap, and updates `filesMap`.
 */
export function stampSnapshotMeta(
  dataRoot: string,
  filesMap: Record<string, ManifestEntry>,
  opts?: StampSnapshotMetaOptions,
): {updated: boolean; bytesDelta: number} {
  const metaPath = join(dataRoot, META_JSON_REL_PATH);
  if (!existsSync(metaPath)) {
    return {updated: false, bytesDelta: 0};
  }
  const prevBytes = filesMap[META_JSON_REL_PATH]?.bytes ?? 0;
  const contentEntries: Record<string, ManifestEntry> = {};
  for (const key of Object.keys(filesMap).sort(compareCodeUnits)) {
    if (key !== META_JSON_REL_PATH && key !== 'manifest.json') {
      contentEntries[key] = filesMap[key];
    }
  }
  const contentSha256 = sha256Hex(JSON.stringify(contentEntries));
  const zipSha256 = computeZipSha256(dataRoot, filesMap, opts?.feedStatePath);
  const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as Record<
    string,
    unknown
  >;
  meta.contentSha256 = contentSha256;
  meta.zipSha256 = zipSha256;
  const buf = Buffer.from(JSON.stringify(meta), 'utf-8');
  if (buf.length >= MAX_META_JSON_BYTES) {
    throw new Error(
      `meta.json exceeds ${MAX_META_JSON_BYTES} byte limit (${buf.length} bytes)`,
    );
  }
  const tmpPath = `${metaPath}.tmp`;
  writeFileSync(tmpPath, buf);
  renameSync(tmpPath, metaPath);
  filesMap[META_JSON_REL_PATH] = {bytes: buf.length, sha256: sha256Hex(buf)};
  return {updated: true, bytesDelta: buf.length - prevBytes};
}
