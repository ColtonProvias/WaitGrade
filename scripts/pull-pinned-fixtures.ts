import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, rmSync} from 'node:fs';
import {resolve, sep} from 'node:path';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  sha256Hex,
  takeArg,
} from './lib/cli-utils.js';

/** Default path to the committed pinned CI fixture lockfile. */
export const DEFAULT_FIXTURE_LOCK_PATH = resolve(
  REPO_ROOT,
  'tests',
  'fixtures',
  'ci-snapshots.lock.json',
);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/;

/** Schema of `tests/fixtures/ci-snapshots.lock.json`. */
export interface FixtureLock {
  /** Repository-relative path to the pinned `.tar.gz` fixture archive. */
  archive: string;
  /** Expected lowercase hex SHA-256 digest of the archive bytes. */
  sha256: string;
  /** Expected exact byte length of the archive. */
  bytes: number;
}

/** Options controlling how pinned CI fixtures are verified and extracted. */
export interface PullPinnedFixturesOptions {
  /** Path to the fixture lockfile (defaults to `tests/fixtures/ci-snapshots.lock.json`). */
  lockPath?: string;
  /** Optional local archive path override for tests. */
  archivePath?: string;
  /** Destination directory populated with extracted fixture files. */
  outDir?: string;
}

/** Summary returned after verifying and extracting pinned CI fixtures. */
export interface PullPinnedFixturesResult {
  /** Lock metadata used for verification. */
  lock: FixtureLock;
  /** Resolved archive path read from disk. */
  archivePath: string;
  /** Number of entries extracted from the archive. */
  extractedEntries: number;
  /** Verified archive byte length. */
  bytes: number;
  /** Verified lowercase hex SHA-256 digest. */
  sha256: string;
}

/**
 * Parses and strictly validates the pinned fixture lockfile JSON.
 * Throws if any required field is missing or malformed.
 */
export function parseFixtureLock(
  raw: string,
  sourceLabel: string,
): FixtureLock {
  const parsed = JSON.parse(raw) as Partial<FixtureLock>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid fixture lock at ${sourceLabel}: expected object`);
  }
  if (typeof parsed.archive !== 'string' || !parsed.archive.trim()) {
    throw new Error(`Invalid fixture lock at ${sourceLabel}: missing archive`);
  }
  if (
    parsed.archive.startsWith('/') ||
    parsed.archive.startsWith('\\') ||
    WINDOWS_ABS_RE.test(parsed.archive) ||
    parsed.archive.split(/[\\/]/).includes('..')
  ) {
    throw new Error(
      `Invalid fixture lock at ${sourceLabel}: archive must be a safe relative path`,
    );
  }
  if (typeof parsed.sha256 !== 'string' || !SHA256_HEX_RE.test(parsed.sha256)) {
    throw new Error(
      `Invalid fixture lock at ${sourceLabel}: sha256 must be 64 lowercase hex chars`,
    );
  }
  if (
    typeof parsed.bytes !== 'number' ||
    !Number.isSafeInteger(parsed.bytes) ||
    parsed.bytes <= 0
  ) {
    throw new Error(
      `Invalid fixture lock at ${sourceLabel}: bytes must be a positive integer`,
    );
  }
  return {
    archive: parsed.archive,
    sha256: parsed.sha256,
    bytes: parsed.bytes,
  };
}

/**
 * Verifies exact byte length and SHA-256 digest of archive bytes against `lock`.
 * Throws loudly on any mismatch.
 */
export function verifyArchiveDigest(buf: Uint8Array, lock: FixtureLock): void {
  if (buf.byteLength !== lock.bytes) {
    throw new Error(
      `Fixture archive size mismatch for ${lock.archive}: expected ${lock.bytes} bytes, got ${buf.byteLength}`,
    );
  }
  const actualSha = sha256Hex(buf);
  if (actualSha !== lock.sha256) {
    throw new Error(
      `Fixture archive SHA-256 mismatch for ${lock.archive}: expected ${lock.sha256}, got ${actualSha}`,
    );
  }
}

/**
 * Validates that a tar entry path is safe to extract beneath `outDir`.
 * Rejects absolute paths, null bytes, Windows drive paths, and `..` traversal.
 */
export function validateArchiveEntry(entry: string, outDir: string): string {
  if (!entry || entry.includes('\0')) {
    throw new Error(`Unsafe archive entry: ${JSON.stringify(entry)}`);
  }
  if (
    entry.startsWith('/') ||
    entry.startsWith('\\') ||
    WINDOWS_ABS_RE.test(entry)
  ) {
    throw new Error(`Unsafe absolute archive entry: ${entry}`);
  }
  const posix = entry.replace(/\\/g, '/');
  const segments = posix.split('/');
  if (segments.some((seg) => seg === '..')) {
    throw new Error(`Unsafe path traversal in archive entry: ${entry}`);
  }
  const normalized = posix.replace(/^\.\//, '');
  if (!normalized) {
    return resolve(outDir);
  }
  const resolvedRoot = resolve(outDir);
  const target = resolve(resolvedRoot, normalized);
  if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error(`Archive entry escapes output directory: ${entry}`);
  }
  return target;
}

/**
 * Inspects a `.tar.gz` archive for unsafe paths or link entries, replaces `outDir`
 * cleanly, and extracts regular files/directories beneath `outDir`.
 */
export function extractTarballSafely(
  archivePath: string,
  outDir: string,
): number {
  const verboseListing = execFileSync('tar', ['-tvzf', archivePath], {
    encoding: 'utf-8',
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of verboseListing.split('\n')) {
    if (!line) {
      continue;
    }
    const typeChar = line[0];
    if (typeChar !== '-' && typeChar !== 'd') {
      throw new Error(
        `Unsafe non-regular archive entry type '${typeChar}': ${line}`,
      );
    }
  }

  const entryListing = execFileSync('tar', ['-tzf', archivePath], {
    encoding: 'utf-8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const entries = entryListing
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (entries.length === 0) {
    throw new Error(`Fixture archive is empty: ${archivePath}`);
  }
  for (const entry of entries) {
    validateArchiveEntry(entry, outDir);
  }

  const resolvedOut = resolve(outDir);
  rmSync(resolvedOut, {recursive: true, force: true});
  mkdirSync(resolvedOut, {recursive: true});

  execFileSync(
    'tar',
    [
      '-xzf',
      archivePath,
      '-C',
      resolvedOut,
      '--no-same-owner',
      '--no-same-permissions',
    ],
    {stdio: 'pipe'},
  );
  return entries.length;
}

/**
 * Reads the committed local fixture archive (or `--archive` override), verifies
 * exact byte length and SHA-256, and safely extracts it into `outDir`.
 */
export function pullPinnedFixtures(
  opts: PullPinnedFixturesOptions = {},
): PullPinnedFixturesResult {
  const lockPath = resolve(opts.lockPath ?? DEFAULT_FIXTURE_LOCK_PATH);
  if (!existsSync(lockPath)) {
    throw new Error(`Fixture lockfile not found: ${lockPath}`);
  }
  const lock = parseFixtureLock(readFileSync(lockPath, 'utf-8'), lockPath);
  const outDir = resolve(opts.outDir ?? DEFAULT_DATA_V1_DIR);
  const archivePath = opts.archivePath
    ? resolve(opts.archivePath)
    : resolve(REPO_ROOT, lock.archive);

  if (!existsSync(archivePath)) {
    throw new Error(`Local fixture archive not found: ${archivePath}`);
  }
  const payload = new Uint8Array(readFileSync(archivePath));
  verifyArchiveDigest(payload, lock);
  const extractedEntries = extractTarballSafely(archivePath, outDir);

  return {
    lock,
    archivePath,
    extractedEntries,
    bytes: payload.byteLength,
    sha256: lock.sha256,
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  const lockArg = takeArg(argv, '--lock');
  const archiveArg = takeArg(argv, '--archive');
  const outArg = takeArg(argv, '--out');

  const result = pullPinnedFixtures({
    lockPath: lockArg ? resolve(lockArg) : undefined,
    archivePath: archiveArg ? resolve(archiveArg) : undefined,
    outDir: outArg ? resolve(outArg) : undefined,
  });

  console.log(
    `[pull-fixtures] Verified ${result.archivePath} (${result.bytes} bytes, sha256=${result.sha256}) and extracted ${result.extractedEntries} entries.`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  try {
    main();
  } catch (err) {
    console.error('[pull-fixtures] Failed:', err);
    process.exit(1);
  }
}
