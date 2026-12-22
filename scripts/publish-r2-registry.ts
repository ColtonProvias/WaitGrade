import {runWithConcurrency} from './lib/cli-utils.js';

/** Relative path of the canonical Cap'n Proto entity registry snapshot under `v1/`. */
export const REGISTRY_BIN_REL_PATH = 'registry.capnp.bin';

/** Relative prefix under `v1/` reserved for immutable registry backups (never pruned). */
export const REGISTRY_HISTORY_PREFIX = 'registry-history/';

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
  /** Shards, transfer graph, regional/geo bundles, station hubs, and trip snapshots uploaded in Phase 1. */
  dataFiles: string[];
  /** Pointer manifests (`index.json`, `client-index.json`, `entity-index.json`, `registry.capnp.bin`, `agencies.json`, `changelog.json`, `feed-state.json`, `geo/index.json`) uploaded in Phase 2. */
  pointerFiles: string[];
}

/**
 * Compares two POSIX paths using ASCII/UTF-16 code-unit order (`<` / `>`) rather than
 * host locale collation, keeping order consistent with `scripts/r2-diff.ts`.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns `true` when `relPath` lives under an immutable protected R2 prefix
 * (`registry-history/`) that Phase 3 stale-object pruning must never delete.
 */
export function isProtectedR2Path(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return normalized.startsWith(REGISTRY_HISTORY_PREFIX);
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
 * excluding `manifest.json` (which is always committed last after stale deletions).
 */
export function partitionPublishPhases(
  relPaths: readonly string[],
): PublishPhases {
  const dataFiles: string[] = [];
  const pointerFiles: string[] = [];
  for (const raw of relPaths) {
    const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel === 'manifest.json') {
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
  return {dataFiles, pointerFiles};
}

/** Options for {@link executePublishPhases} implementing strict 3-phase R2 rollout. */
export interface ExecutePublishPhasesOptions {
  /** Relative paths of changed files to upload (excluding `manifest.json`). */
  filesToUploadRel: readonly string[];
  /** Relative paths of obsolete R2 objects to delete after pointers update. */
  staleToDelete: readonly string[];
  /** Callback uploading a single relative path to the target bucket. */
  uploadFile: (rel: string) => Promise<void>;
  /** Callback deleting a single stale relative path from the target bucket. */
  deleteFile: (rel: string) => Promise<void>;
  /** Callback uploading `manifest.json` after all uploads and stale deletions finish. */
  uploadManifest: () => Promise<void>;
  /** Optional hook executed after Phase 1 and before Phase 2 pointer rollout (for example immutable registry backup). */
  beforePointerRollout?: () => Promise<void>;
  /** Maximum concurrent object puts/deletes per phase (default `8`). */
  concurrency?: number;
}

/**
 * Executes strict 3-phase R2 snapshot publishing:
 * Phase 1 uploads payload objects (shards, transfer graph, hubs, trips);
 * optional pre-pointer hook archives immutable `registry-history/` backups;
 * Phase 2 uploads pointer manifests (`index.json`, `entity-index.json`, `registry.capnp.bin`, `feed-state.json`);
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
  const prunableStale = filterPrunableR2Paths(opts.staleToDelete);
  if (prunableStale.length > 0) {
    await runWithConcurrency(prunableStale, concurrency, opts.deleteFile);
  }
  await opts.uploadManifest();
}
