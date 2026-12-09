import {execFile} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, relative, resolve, sep} from 'node:path';
import {promisify} from 'node:util';
import {SITE_ORIGIN, SPEC_VERSION} from '../src/core/constants.js';
import {
  DEFAULT_DATA_V1_DIR,
  R2_BUCKET_NAME,
  REPO_ROOT,
  collectSnapshotFiles,
  runWithConcurrency,
  sha256Hex,
  takeArg,
} from './lib/cli-utils.js';
import type {SnapshotManifest} from './r2-diff.js';

const execFileAsync = promisify(execFile);

const DEFAULT_DATA_URL =
  process.env.WAITGRADE_DATA_URL?.trim() || `${SITE_ORIGIN}/data/v1`;

/** Configuration options for downloading and verifying snapshot trees. */
export interface PullDataOptions {
  /** Transport source: public CDN (`'http'`), Cloudflare R2 CLI (`'r2'`), or local directory (`'source-dir'`). */
  mode: 'http' | 'r2' | 'source-dir';
  /** Base HTTPS URL ending at `/data/v1` used when `mode === 'http'`. */
  baseUrl?: string;
  /** Local filesystem snapshot directory used when `mode === 'source-dir'`. */
  sourceDir?: string;
  /** Destination directory on disk into which verified snapshots are materialized. */
  outDir: string;
  /** When true, skip network/source fetches if every file in local `manifest.json` already verifies. */
  ifMissing?: boolean;
  /** Maximum concurrent file downloads (default `8`). */
  concurrency?: number;
}

/** Summary telemetry returned after syncing a snapshot tree to disk. */
export interface PullDataResult {
  /** Total entries declared by the active `manifest.json`. */
  totalFiles: number;
  /** Number of missing or stale files downloaded and verified. */
  downloaded: number;
  /** Number of files already present locally with matching byte length and SHA-256. */
  skipped: number;
  /** Count of stale local `.json`/`.capnp.bin` files deleted because they are no longer in `manifest.json`. */
  pruned: number;
  /** True when zero files required downloading or pruning. */
  upToDate: boolean;
}

/** Computes lowercase hex-encoded SHA-256 for raw snapshot bytes. */
export function sha256Bytes(buf: Uint8Array): string {
  return sha256Hex(buf);
}

/**
 * Verifies that `filePath` is a regular file whose byte length (when specified) and SHA-256
 * match expected values. Returns false rather than throwing when the file is absent or mismatches.
 */
export function verifyFileSha256(
  filePath: string,
  expectedSha256: string,
  expectedBytes?: number,
): boolean {
  if (!existsSync(filePath)) {
    return false;
  }
  const st = statSync(filePath);
  if (!st.isFile()) {
    return false;
  }
  if (expectedBytes !== undefined && st.size !== expectedBytes) {
    return false;
  }
  const buf = readFileSync(filePath);
  return sha256Bytes(buf) === expectedSha256;
}

/**
 * Resolves a manifest-relative POSIX path cleanly beneath `rootDir`.
 * Throws if `relPath` contains parent traversal (`..`) or escapes `rootDir`.
 */
export function safeResolveWithin(rootDir: string, relPath: string): string {
  const normalizedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedRel || normalizedRel.includes('..')) {
    throw new Error(`Unsafe manifest path: ${relPath}`);
  }
  const resolvedRoot = resolve(rootDir);
  const target = resolve(resolvedRoot, normalizedRel);
  if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error(`Manifest path escapes output directory: ${relPath}`);
  }
  return target;
}

function parseManifest(raw: Uint8Array, sourceLabel: string): SnapshotManifest {
  const parsed = JSON.parse(
    Buffer.from(raw).toString('utf-8'),
  ) as Partial<SnapshotManifest>;
  if (!parsed || typeof parsed.files !== 'object' || parsed.files === null) {
    throw new Error(`Invalid snapshot manifest at ${sourceLabel}`);
  }
  return parsed as SnapshotManifest;
}

async function fetchPayload(
  opts: PullDataOptions,
  relPath: string,
): Promise<Uint8Array> {
  if (opts.mode === 'source-dir') {
    const dir = opts.sourceDir;
    if (!dir) {
      throw new Error('sourceDir required in source-dir mode');
    }
    const src = safeResolveWithin(dir, relPath);
    return new Uint8Array(readFileSync(src));
  }

  if (opts.mode === 'r2') {
    const {stdout} = await execFileAsync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'get',
        `${R2_BUCKET_NAME}/v1/${relPath}`,
        '--remote',
        '--pipe',
      ],
      {
        cwd: REPO_ROOT,
        encoding: 'buffer',
        maxBuffer: 32 * 1024 * 1024,
      },
    );
    return new Uint8Array(stdout);
  }

  const base = (opts.baseUrl ?? DEFAULT_DATA_URL).replace(/\/+$/, '');
  const cleanRel = relPath.replace(/^\/+/, '');
  const res = await fetch(`${base}/${cleanRel}`, {
    headers: {
      'User-Agent': `WaitGrade-Pull-Data/${SPEC_VERSION} (+${SITE_ORIGIN})`,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${base}/${cleanRel}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Synchronizes verified `v1/` snapshots from HTTP, R2, or a local directory into `opts.outDir`.
 * Enforces path containment, verifies byte counts and SHA-256 checksums before atomic rename,
 * prunes orphaned files removed from the manifest, and writes `manifest.json` last.
 */
export async function pullSnapshotsFromSource(
  opts: PullDataOptions,
): Promise<PullDataResult> {
  const outDir = resolve(opts.outDir);
  mkdirSync(outDir, {recursive: true});

  const localManifestPath = join(outDir, 'manifest.json');
  if (opts.ifMissing && existsSync(localManifestPath)) {
    try {
      const localManifest = parseManifest(
        readFileSync(localManifestPath),
        localManifestPath,
      );
      const entries = Object.entries(localManifest.files);
      if (
        entries.length > 0 &&
        entries.every(([rel, entry]) =>
          verifyFileSha256(
            safeResolveWithin(outDir, rel),
            entry.sha256,
            entry.bytes,
          ),
        )
      ) {
        return {
          totalFiles: entries.length,
          downloaded: 0,
          skipped: entries.length,
          pruned: 0,
          upToDate: true,
        };
      }
    } catch {
      // Fall through to full manifest pull if local manifest is corrupt
    }
  }

  const manifestBytes = await fetchPayload(opts, 'manifest.json');
  const manifest = parseManifest(manifestBytes, 'manifest.json');
  const fileEntries = Object.entries(manifest.files).sort(([a], [b]) =>
    a.localeCompare(b),
  );

  const missingOrStale: Array<[string, {bytes: number; sha256: string}]> = [];
  for (const [rel, entry] of fileEntries) {
    const dest = safeResolveWithin(outDir, rel);
    if (!verifyFileSha256(dest, entry.sha256, entry.bytes)) {
      missingOrStale.push([rel, entry]);
    }
  }

  let downloaded = 0;
  const concurrency = opts.concurrency ?? 8;
  await runWithConcurrency(
    missingOrStale,
    concurrency,
    async ([rel, entry]) => {
      const payload = await fetchPayload(opts, rel);
      if (payload.length !== entry.bytes) {
        throw new Error(
          `Size mismatch for ${rel}: expected ${entry.bytes} bytes, got ${payload.length}`,
        );
      }
      const actualSha = sha256Bytes(payload);
      if (actualSha !== entry.sha256) {
        throw new Error(
          `SHA-256 mismatch for ${rel}: expected ${entry.sha256}, got ${actualSha}`,
        );
      }
      const dest = safeResolveWithin(outDir, rel);
      mkdirSync(dirname(dest), {recursive: true});
      const tmp = `${dest}.tmp.${process.pid}`;
      writeFileSync(tmp, payload);
      renameSync(tmp, dest);
      downloaded++;
    },
  );

  const expectedRelSet = new Set(fileEntries.map(([rel]) => rel));
  let pruned = 0;
  for (const abs of collectSnapshotFiles(outDir)) {
    const rel = relative(outDir, abs).replace(/\\/g, '/');
    if (rel === 'manifest.json') {
      continue;
    }
    if (!expectedRelSet.has(rel)) {
      unlinkSync(abs);
      pruned++;
    }
  }

  const tmpManifest = `${localManifestPath}.tmp.${process.pid}`;
  writeFileSync(tmpManifest, manifestBytes);
  renameSync(tmpManifest, localManifestPath);

  return {
    totalFiles: fileEntries.length,
    downloaded,
    skipped: fileEntries.length - downloaded,
    pruned,
    upToDate: downloaded === 0 && pruned === 0,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const useR2 = args.has('--r2');
  const ifMissing = args.has('--if-missing');
  const sourceDirArg = takeArg(argv, '--source-dir');
  const urlArg = takeArg(argv, '--url');
  const outArg = takeArg(argv, '--out');

  const mode: PullDataOptions['mode'] = sourceDirArg
    ? 'source-dir'
    : useR2
      ? 'r2'
      : 'http';

  const result = await pullSnapshotsFromSource({
    mode,
    baseUrl: urlArg ?? DEFAULT_DATA_URL,
    sourceDir: sourceDirArg ? resolve(sourceDirArg) : undefined,
    outDir: outArg ? resolve(outArg) : DEFAULT_DATA_V1_DIR,
    ifMissing,
  });

  const sourceLabel =
    mode === 'source-dir'
      ? resolve(sourceDirArg ?? '')
      : mode === 'r2'
        ? `r2://${R2_BUCKET_NAME}/v1/`
        : (urlArg ?? DEFAULT_DATA_URL);

  console.log(
    `[pull-data] Verified ${result.totalFiles} snapshot files from ${sourceLabel} (${result.downloaded} fetched, ${result.skipped} cached, ${result.pruned} pruned).`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err) => {
    console.error('[pull-data] Failed:', err);
    process.exit(1);
  });
}
