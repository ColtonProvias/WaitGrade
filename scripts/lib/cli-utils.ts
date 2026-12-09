import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';

/** Absolute path to the repository root directory. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

/** Default local output root (`public/data/v1`) for compiled snapshots and shards. */
export const DEFAULT_DATA_V1_DIR = join(REPO_ROOT, 'public', 'data', 'v1');

/** Production Cloudflare R2 bucket storing WaitGrade `v1/` snapshots and feed state. */
export const R2_BUCKET_NAME = 'waitgrade-snapshots';

/**
 * Extracts the string argument immediately following `flag` in `argv`, or returns
 * `undefined` if `flag` is absent or lacks a following non-empty argument.
 */
export function takeArg(
  argv: readonly string[],
  flag: string,
): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}

/** Computes lowercase hex-encoded SHA-256 digest of a buffer or UTF-8 string. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * Recursively collects absolute paths to `.json` and `.capnp.bin` files under `dir`.
 * Returns `[]` if `dir` does not exist.
 */
export function collectSnapshotFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSnapshotFiles(full));
    } else if (name.endsWith('.json') || name.endsWith('.capnp.bin')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Runs asynchronous `worker` across `items` with up to `limit` concurrent fibers.
 * Resolves immediately for an empty `items` array; preserves caller-defined ordering via `idx`.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const runners = Array.from({length: workerCount}, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) {
        break;
      }
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

/**
 * Locates the native `gtfs-compiler` binary via `WAITGRADE_GTFS_COMPILER` or
 * `target/release/gtfs-compiler`, building via `cargo build --release` when missing,
 * when `rebuildCompiler` is true, or in local non-CI runs. Throws if still missing.
 */
export function resolveCompilerBinary(rebuildCompiler = false): string {
  const explicit = process.env.WAITGRADE_GTFS_COMPILER?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    if (!existsSync(resolved)) {
      throw new Error(`WAITGRADE_GTFS_COMPILER does not exist at ${resolved}`);
    }
    return resolved;
  }

  const releaseBin = join(REPO_ROOT, 'target', 'release', 'gtfs-compiler');
  if (!existsSync(releaseBin) || rebuildCompiler || !process.env.CI) {
    execFileSync('cargo', ['build', '--release', '-p', 'gtfs-compiler'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }
  if (!existsSync(releaseBin)) {
    throw new Error(`Expected compiler binary at ${releaseBin}`);
  }
  return releaseBin;
}
