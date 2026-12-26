import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, relative, resolve, sep} from 'node:path';
import {
  DEFAULT_DATA_V1_DIR,
  R2_BUCKET_NAME,
  collectSnapshotFiles,
  runWithConcurrency,
  sha256Hex,
  takeArg,
} from './lib/cli-utils.js';
import {DEFAULT_S3_PULL_CONCURRENCY} from './publish-r2-s3.js';
import {
  DEFAULT_DATA_URL,
  DEFAULT_NON_S3_CONCURRENCY,
  fetchPullPayload,
  resolvePullR2Transport,
  type PullTransportOptions,
  type PullWranglerExecFn,
} from './pull-data-transport.js';
import type {SnapshotManifest} from './r2-diff.js';

export {type PullWranglerExecFn};

const TMP_FILE_RE = /\.tmp(?:\.[^/]+)?$/;

/** Configuration options for downloading and verifying snapshot trees. */
export interface PullDataOptions extends PullTransportOptions {
  /** Destination directory on disk into which verified snapshots are materialized. */
  outDir: string;
  /** When true, skip network/source fetches if every file in local `manifest.json` already verifies. */
  ifMissing?: boolean;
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
  /** Effective transport used for this pull (`'s3'`, `'wrangler'`, `'http'`, or `'source-dir'`). */
  transport?: 's3' | 'wrangler' | 'http' | 'source-dir';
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
  return sha256Bytes(readFileSync(filePath)) === expectedSha256;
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

/**
 * Recursively deletes orphaned `.tmp` / `.tmp.<pid>` staging files under `rootDir` and returns
 * the number of removed files.
 */
export function sweepTempFiles(rootDir: string): number {
  if (!existsSync(rootDir)) {
    return 0;
  }
  let removed = 0;
  for (const entry of readdirSync(rootDir, {withFileTypes: true})) {
    const full = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      removed += sweepTempFiles(full);
    } else if (entry.isFile() && TMP_FILE_RE.test(entry.name)) {
      try {
        unlinkSync(full);
        removed++;
      } catch {
        // Ignore race if another process cleaned up the temp file
      }
    }
  }
  return removed;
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

function atomicWriteFile(dest: string, payload: Uint8Array): void {
  mkdirSync(dirname(dest), {recursive: true});
  const tmp = `${dest}.tmp.${process.pid}`;
  try {
    writeFileSync(tmp, payload);
    renameSync(tmp, dest);
  } catch (err) {
    try {
      if (existsSync(tmp)) {
        unlinkSync(tmp);
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

/**
 * Synchronizes verified `v1/` snapshots from HTTP, R2 (S3 fast-path with Wrangler fallback),
 * or a local directory into `opts.outDir`. Enforces path containment, verifies byte counts
 * and SHA-256 checksums before atomic rename, prunes orphans, and writes `manifest.json` last.
 */
export async function pullSnapshotsFromSource(
  opts: PullDataOptions,
): Promise<PullDataResult> {
  const {s3, owned} = resolvePullR2Transport(opts);
  const transport: PullDataResult['transport'] =
    opts.mode === 'r2' ? (s3 ? 's3' : 'wrangler') : opts.mode;
  const outDir = resolve(opts.outDir);
  try {
    mkdirSync(outDir, {recursive: true});
    sweepTempFiles(outDir);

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
            transport,
          };
        }
      } catch {
        // Fall through to full manifest pull if local manifest is corrupt
      }
    }

    const manifestBytes = await fetchPullPayload(
      opts,
      'manifest.json',
      s3,
      safeResolveWithin,
    );
    const manifest = parseManifest(manifestBytes, 'manifest.json');
    const fileEntries = Object.entries(manifest.files).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    const missingOrStale = fileEntries.filter(
      ([rel, entry]) =>
        !verifyFileSha256(
          safeResolveWithin(outDir, rel),
          entry.sha256,
          entry.bytes,
        ),
    );

    let downloaded = 0;
    const concurrency =
      opts.concurrency ??
      (s3 ? DEFAULT_S3_PULL_CONCURRENCY : DEFAULT_NON_S3_CONCURRENCY);
    await runWithConcurrency(
      missingOrStale,
      concurrency,
      async ([rel, entry]) => {
        const payload = await fetchPullPayload(
          opts,
          rel,
          s3,
          safeResolveWithin,
        );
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
        atomicWriteFile(safeResolveWithin(outDir, rel), payload);
        downloaded++;
      },
    );

    const expectedRelSet = new Set(fileEntries.map(([rel]) => rel));
    let pruned = 0;
    for (const abs of collectSnapshotFiles(outDir)) {
      const rel = relative(outDir, abs).replace(/\\/g, '/');
      if (rel !== 'manifest.json' && !expectedRelSet.has(rel)) {
        unlinkSync(abs);
        pruned++;
      }
    }

    atomicWriteFile(localManifestPath, manifestBytes);

    return {
      totalFiles: fileEntries.length,
      downloaded,
      skipped: fileEntries.length - downloaded,
      pruned,
      upToDate: downloaded === 0 && pruned === 0,
      transport,
    };
  } finally {
    if (owned) {
      s3?.destroy();
    }
    sweepTempFiles(outDir);
  }
}

function parseConcurrencyArg(raw?: string): number | undefined {
  if (!raw) {
    return undefined;
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) {
    throw new Error(`Invalid --concurrency value: ${raw}`);
  }
  return n;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const useR2 = args.has('--r2');
  const ifMissing = args.has('--if-missing');
  const requireS3 = args.has('--require-s3');
  const sourceDirArg = takeArg(argv, '--source-dir');
  const urlArg = takeArg(argv, '--url');
  const outArg = takeArg(argv, '--out');
  const concurrency = parseConcurrencyArg(takeArg(argv, '--concurrency'));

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
    requireS3,
    concurrency,
  });

  const sourceLabel =
    mode === 'source-dir'
      ? resolve(sourceDirArg ?? '')
      : mode === 'r2'
        ? `r2://${R2_BUCKET_NAME}/v1/ (${result.transport ?? 'r2'})`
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
