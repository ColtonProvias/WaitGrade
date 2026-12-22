import {execFile} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  DEFAULT_DATA_V1_DIR,
  R2_BUCKET_NAME,
  REPO_ROOT,
  collectSnapshotFiles,
  runWithConcurrency,
  sha256Hex,
  takeArg,
} from './lib/cli-utils.js';
import {
  computeR2SyncPlan,
  type ManifestEntry,
  type SnapshotManifest,
} from './r2-diff.js';

const execFileAsync = promisify(execFile);

/** Default maximum number of attempts for transient R2 object put/delete failures. */
export const DEFAULT_R2_MAX_ATTEMPTS = 3;

/** Default base delay in milliseconds before exponential backoff on transient R2 errors. */
export const DEFAULT_R2_RETRY_DELAY_MS = 500;

/** Command execution signature matching `execFile` for Wrangler CLI test injection. */
export type WranglerExecFn = (
  file: string,
  args: readonly string[],
  options: {cwd: string},
) => Promise<unknown>;

/** Options controlling bounded exponential-backoff retries for R2 object operations. */
export interface RetryR2Options {
  /** Total attempts including the initial try (default `3`). */
  maxAttempts?: number;
  /** Base backoff delay in milliseconds doubled on each retry (default `500`). */
  baseDelayMs?: number;
  /** Injectable delay function for deterministic unit testing. */
  sleep?: (delayMs: number) => Promise<void>;
  /** Optional callback invoked before each retry wait. */
  onRetry?: (
    attempt: number,
    maxAttempts: number,
    delayMs: number,
    error: unknown,
  ) => void;
}

/** Options for Wrangler-backed R2 snapshot upload and delete operations. */
export interface R2ObjectCommandOptions extends RetryR2Options {
  /** Optional command executor overriding `execFile` during unit tests. */
  exec?: WranglerExecFn;
}

const TRANSIENT_NODE_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const PERMANENT_NODE_ERROR_CODES = new Set([
  'ENOENT',
  'EACCES',
  'EPERM',
  'EISDIR',
  'ENOTDIR',
  'EINVAL',
]);

const PERMANENT_R2_TEXT_PATTERNS = [
  /\b(?:unknown argument|unknown option|missing required argument|not enough non-option arguments|invalid argument|mutually exclusive|no such file or directory)\b/i,
  /\b(?:ENOENT|EISDIR|EACCES|EINVAL|ENOTDIR|EPERM)\b/,
  /\b(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+|status(?:\s+code)?[:=\s]+|error[:=\s]+|returned\s+|r2\s+)(?:400|401|403|404|405|409|411|412|413|414|415|422)\b/i,
  /\b(?:400\s+Bad\s+Request|401\s+Unauthorized|403\s+Forbidden|404\s+Not\s+Found|405\s+Method\s+Not\s+Allowed|409\s+Conflict|412\s+Precondition\s+Failed|413\s+(?:Payload|Content)\s+Too\s+Large|422\s+Unprocessable)\b/i,
  /(?:^|\s|:|\(|\[)(?:400|401|403|404)(?:$|\s|:|\)|\]|,)/m,
  /\b(?:NoSuchBucket|NoSuchKey|AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Authentication error|InvalidArgument)\b/i,
  /\b(?:err(?:or)?\s*)?code\s*[:=]?\s*10000\b|"code"\s*:\s*10000\b|\[\s*code\s*:\s*10000\s*\]/i,
];

const TRANSIENT_R2_TEXT_PATTERNS = [
  /\b(?:err(?:or)?\s*)?code\s*[:=]?\s*10001\b|"code"\s*:\s*10001\b|\[\s*code\s*:\s*10001\s*\]/i,
  /\b(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+|status(?:\s+code)?[:=\s]+|error[:=\s]+|returned\s+|r2\s+)(?:408|429|500|502|503|504|520|521|522|523|524)\b/i,
  /\b(?:500\s+Internal\s+Server\s+Error|502\s+Bad\s+Gateway|503\s+Service\s+Unavailable|504\s+Gateway\s+Timeout|429\s+Too\s+Many\s+Requests|408\s+Request\s+Timeout)\b/i,
  /\b(?:500|502|503|504)\s+error\b/i,
  /(?:^|\s|:|\(|\[)(?:500|502|503|504)(?:$|\s|:|\)|\]|,)/m,
  /\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|ENOTFOUND|EPIPE|ENETUNREACH|EHOSTUNREACH|ESOCKETTIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)\b/,
  /socket hang up|fetch failed|network\s+(?:error|timeout|failure)|timed?\s*out|internal error\.?\s*please try again|malformed response from the api|service unavailable|bad gateway|gateway time-?out|too many requests|temporarily unavailable/i,
];

function decodeStreamText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('utf-8');
  }
  return '';
}

function extractR2ErrorText(err: Record<string, unknown>): string {
  const rawMessage = typeof err.message === 'string' ? err.message : '';
  const strippedMessage = rawMessage.startsWith('Command failed: ')
    ? rawMessage.replace(/^Command failed:[^\r\n]*(?:\r?\n|$)/, '')
    : rawMessage;
  const stderr = decodeStreamText(err.stderr);
  const stdout = decodeStreamText(err.stdout);
  return [strippedMessage, stderr, stdout].filter(Boolean).join('\n');
}

function isTransientR2ErrorInner(err: unknown, visited: Set<unknown>): boolean {
  if (typeof err === 'string') {
    if (PERMANENT_R2_TEXT_PATTERNS.some((re) => re.test(err))) {
      return false;
    }
    return TRANSIENT_R2_TEXT_PATTERNS.some((re) => re.test(err));
  }
  if (!err || typeof err !== 'object' || visited.has(err)) {
    return false;
  }
  visited.add(err);

  const record = err as Record<string, unknown>;
  if (typeof record.code === 'string') {
    if (PERMANENT_NODE_ERROR_CODES.has(record.code)) {
      return false;
    }
    if (TRANSIENT_NODE_ERROR_CODES.has(record.code)) {
      return true;
    }
  }

  const statusValue =
    typeof record.status === 'number'
      ? record.status
      : typeof record.statusCode === 'number'
        ? record.statusCode
        : undefined;
  if (statusValue !== undefined) {
    if (
      statusValue === 408 ||
      statusValue === 429 ||
      (statusValue >= 500 && statusValue < 600)
    ) {
      return true;
    }
    if (statusValue >= 400 && statusValue < 500) {
      return false;
    }
  }

  if (record.killed === true && Boolean(record.signal)) {
    return true;
  }

  const combinedText = extractR2ErrorText(record);
  if (combinedText) {
    if (PERMANENT_R2_TEXT_PATTERNS.some((re) => re.test(combinedText))) {
      return false;
    }
    if (TRANSIENT_R2_TEXT_PATTERNS.some((re) => re.test(combinedText))) {
      return true;
    }
  }

  if (record.cause !== undefined) {
    return isTransientR2ErrorInner(record.cause, visited);
  }
  return false;
}

/**
 * Classifies whether a Wrangler R2 CLI or network error is transient and safe to retry
 * (HTTP 5xx, Cloudflare `code 10001`, 408/429, or transient network errors), while returning
 * `false` for permanent 4xx responses and CLI/invalid-argument failures.
 */
export function isTransientR2Error(err: unknown): boolean {
  return isTransientR2ErrorInner(err, new Set());
}

/**
 * Runs an asynchronous R2 operation with bounded exponential-backoff retries when
 * {@link isTransientR2Error} returns `true`, failing fast on permanent errors.
 */
export async function withR2Retry<T>(
  operation: () => Promise<T>,
  opts: RetryR2Options = {},
): Promise<T> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? DEFAULT_R2_MAX_ATTEMPTS);
  const baseDelayMs = Math.max(
    0,
    opts.baseDelayMs ?? DEFAULT_R2_RETRY_DELAY_MS,
  );
  const sleep =
    opts.sleep ??
    ((delayMs: number) =>
      delayMs > 0
        ? new Promise<void>((resolveDelay) => setTimeout(resolveDelay, delayMs))
        : Promise.resolve());

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientR2Error(err)) {
        throw err;
      }
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      opts.onRetry?.(attempt, maxAttempts, delayMs, err);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

function summarizeR2Error(err: unknown): string {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const extracted = extractR2ErrorText(record).trim();
    if (extracted) {
      return extracted.split(/\r?\n/)[0].slice(0, 200);
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message.split(/\r?\n/)[0].slice(0, 200);
    }
  }
  return String(err).split(/\r?\n/)[0].slice(0, 200);
}

async function runWranglerR2WithRetry(
  wranglerArgs: readonly string[],
  label: string,
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  const runExec: WranglerExecFn =
    opts.exec ??
    ((file, args, execOpts) => execFileAsync(file, [...args], execOpts));
  const onRetry =
    opts.onRetry ??
    ((attempt, maxAttempts, delayMs, err) => {
      console.warn(
        `[publish-r2] Transient R2 error on ${label} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms: ${summarizeR2Error(err)}`,
      );
    });
  await withR2Retry(() => runExec('npx', wranglerArgs, {cwd: REPO_ROOT}), {
    ...opts,
    onRetry,
  });
}

/**
 * Uploads one snapshot file to Cloudflare R2 with bounded retries for transient errors.
 */
export async function uploadSnapshotFile(
  abs: string,
  rel: string,
  scopeFlag: '--remote' | '--local',
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  const key = `${R2_BUCKET_NAME}/v1/${rel}`;
  const contentType = rel.endsWith('.bin')
    ? 'application/octet-stream'
    : 'application/json';
  await runWranglerR2WithRetry(
    [
      'wrangler',
      'r2',
      'object',
      'put',
      key,
      '--file',
      abs,
      '--content-type',
      contentType,
      scopeFlag,
    ],
    `put v1/${rel}`,
    opts,
  );
}

/**
 * Deletes one stale snapshot object from Cloudflare R2 with bounded retries for transient errors.
 */
export async function deleteRemoteObject(
  rel: string,
  scopeFlag: '--remote' | '--local',
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  const key = `${R2_BUCKET_NAME}/v1/${rel}`;
  await runWranglerR2WithRetry(
    ['wrangler', 'r2', 'object', 'delete', key, scopeFlag],
    `delete v1/${rel}`,
    opts,
  );
}

async function fetchRemoteManifest(
  explicitManifestPath?: string,
): Promise<SnapshotManifest | null> {
  if (explicitManifestPath) {
    const abs = resolve(explicitManifestPath);
    if (!existsSync(abs)) {
      return null;
    }
    const parsed = JSON.parse(
      readFileSync(abs, 'utf-8'),
    ) as Partial<SnapshotManifest>;
    if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
      return parsed as SnapshotManifest;
    }
    return null;
  }

  try {
    const {stdout} = await execFileAsync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'get',
        `${R2_BUCKET_NAME}/v1/manifest.json`,
        '--remote',
        '--pipe',
      ],
      {cwd: REPO_ROOT, maxBuffer: 10 * 1024 * 1024},
    );
    const parsed = JSON.parse(stdout) as Partial<SnapshotManifest>;
    if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
      return parsed as SnapshotManifest;
    }
    return null;
  } catch {
    return null;
  }
}

/** Relative path of the canonical Cap'n Proto entity registry snapshot under `v1/`. */
export const REGISTRY_BIN_REL_PATH = 'registry.capnp.bin';

/** Relative prefix under `v1/` reserved for immutable registry backups (never pruned). */
export const REGISTRY_HISTORY_PREFIX = 'registry-history/';

const POINTER_FILE_PATHS = new Set([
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
 * Compares two POSIX paths using ASCII/UTF-16 code-unit order (`<` / `>`) rather than
 * host locale collation, keeping order consistent with `scripts/r2-diff.ts`.
 */
function compareCodeUnits(a: string, b: string): number {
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

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const useRemote = args.has('--remote');
  const useLocal = args.has('--local');
  const forceAll = args.has('--force');
  const forcePrune = args.has('--force-prune');
  const compareRemote = args.has('--compare-remote');
  const remoteManifestArg = takeArg(argv, '--remote-manifest');
  const dataRootArg = takeArg(argv, '--data-dir');
  const dataRoot = dataRootArg ? resolve(dataRootArg) : DEFAULT_DATA_V1_DIR;
  const modeLabel = useRemote ? 'remote' : useLocal ? 'local' : 'dry-run';

  const snapshotFiles = collectSnapshotFiles(dataRoot)
    .filter(
      (abs) => relative(dataRoot, abs).replace(/\\/g, '/') !== 'manifest.json',
    )
    .sort((a, b) =>
      compareCodeUnits(
        relative(dataRoot, a).replace(/\\/g, '/'),
        relative(dataRoot, b).replace(/\\/g, '/'),
      ),
    );

  const filesMap: Record<string, ManifestEntry> = {};
  let totalBytes = 0;

  for (const abs of snapshotFiles) {
    const rel = relative(dataRoot, abs).replace(/\\/g, '/');
    const buf = readFileSync(abs);
    const sha256 = sha256Hex(buf);
    filesMap[rel] = {bytes: buf.length, sha256};
    totalBytes += buf.length;
  }

  const contentSha256 = sha256Hex(JSON.stringify(filesMap));

  const manifest: SnapshotManifest = {
    contentSha256,
    specVersion: SPEC_VERSION,
    totalFiles: snapshotFiles.length,
    totalBytes,
    files: filesMap,
  };

  const manifestPath = join(dataRoot, 'manifest.json');
  writeFileSync(
    manifestPath,
    JSON.stringify(manifest, null, 2) + '\n',
    'utf-8',
  );

  const kb = (totalBytes / 1024).toFixed(1);
  console.log(
    `[publish-r2:${modeLabel}] Manifest written (${manifest.totalFiles} snapshot files, ${kb} KB total) -> ${manifestPath}`,
  );
  console.log(
    `[publish-r2:${modeLabel}] Target R2 bucket prefix: r2://${R2_BUCKET_NAME}/v1/`,
  );

  const shouldCompare =
    useRemote || compareRemote || Boolean(remoteManifestArg);
  const remoteManifest = shouldCompare
    ? await fetchRemoteManifest(remoteManifestArg)
    : null;

  if (!useRemote && !useLocal) {
    if (shouldCompare) {
      if (!remoteManifest) {
        console.log(
          `[publish-r2:dry-run] No remote manifest found; initial sync would upload all ${snapshotFiles.length} snapshot files (0 deletes).`,
        );
        return;
      }
      const plan = computeR2SyncPlan(filesMap, remoteManifest.files, {
        force: forceAll,
        forcePrune,
      });
      const prunableDeletes = filterPrunableR2Paths(plan.toDelete);
      console.log(
        `[publish-r2:dry-run] Diff vs remote: ${plan.toUpload.length} upload(s), ${prunableDeletes.length} stale deletion(s), ${plan.unchangedCount} unchanged.`,
      );
      if (
        plan.toUpload.includes(REGISTRY_BIN_REL_PATH) &&
        filesMap[REGISTRY_BIN_REL_PATH]
      ) {
        const backupRel = buildRegistryBackupRelPath(
          filesMap[REGISTRY_BIN_REL_PATH].sha256,
        );
        console.log(
          `[publish-r2:dry-run] Would archive immutable registry backup -> r2://${R2_BUCKET_NAME}/v1/${backupRel}`,
        );
      }
      if (prunableDeletes.length > 0) {
        const sample = prunableDeletes.slice(0, 20).join(', ');
        console.log(
          `[publish-r2:dry-run] Stale objects preview (${Math.min(20, prunableDeletes.length)}/${prunableDeletes.length}): ${sample}`,
        );
      }
      if (prunableDeletes.length > 0 && plan.pruneBlockedReason) {
        console.log(
          `[publish-r2:dry-run] Safety verdict: BLOCKED (${plan.pruneBlockedReason})`,
        );
      } else {
        console.log('[publish-r2:dry-run] Safety verdict: OK');
      }
    }
    return;
  }

  const scopeFlag = useRemote ? '--remote' : '--local';
  const relToAbs = new Map<string, string>();
  for (const abs of snapshotFiles) {
    relToAbs.set(relative(dataRoot, abs).replace(/\\/g, '/'), abs);
  }
  let filesToUploadRel = Array.from(relToAbs.keys()).sort(compareCodeUnits);
  let staleToDelete: string[] = [];

  if (remoteManifest) {
    const plan = computeR2SyncPlan(filesMap, remoteManifest.files, {
      force: forceAll,
      forcePrune,
    });
    const prunableDeletes = filterPrunableR2Paths(plan.toDelete);
    if (prunableDeletes.length > 0 && plan.pruneBlockedReason) {
      throw new Error(plan.pruneBlockedReason);
    }
    filesToUploadRel = plan.toUpload;
    staleToDelete = prunableDeletes;
    if (filesToUploadRel.length === 0 && staleToDelete.length === 0) {
      console.log(
        `[publish-r2:${modeLabel}] All ${snapshotFiles.length} snapshot files already up to date in r2://${R2_BUCKET_NAME}/v1/ (0 uploads, 0 deletes); skipping manifest rewrite.`,
      );
      return;
    }
    console.log(
      `[publish-r2:${modeLabel}] Uploading ${filesToUploadRel.length}/${snapshotFiles.length} changed file(s), pruning ${staleToDelete.length} stale object(s)...`,
    );
  } else if (useRemote && !forceAll) {
    console.log(
      `[publish-r2:remote] No remote manifest found (initial seed); uploading all ${snapshotFiles.length} snapshot files.`,
    );
  }

  let uploaded = 0;
  let deleted = 0;
  const shouldBackupRegistry =
    useRemote &&
    filesToUploadRel.includes(REGISTRY_BIN_REL_PATH) &&
    Boolean(filesMap[REGISTRY_BIN_REL_PATH]);
  await executePublishPhases({
    filesToUploadRel,
    staleToDelete,
    beforePointerRollout: shouldBackupRegistry
      ? async () => {
          const registryAbs = relToAbs.get(REGISTRY_BIN_REL_PATH);
          const registryEntry = filesMap[REGISTRY_BIN_REL_PATH];
          if (!registryAbs || !registryEntry) {
            throw new Error(
              `Missing local registry file for backup: ${REGISTRY_BIN_REL_PATH}`,
            );
          }
          const backupRel = buildRegistryBackupRelPath(registryEntry.sha256);
          await uploadSnapshotFile(registryAbs, backupRel, scopeFlag);
          console.log(
            `[publish-r2:remote] Archived immutable registry backup -> r2://${R2_BUCKET_NAME}/v1/${backupRel}`,
          );
        }
      : undefined,
    uploadFile: async (rel) => {
      const abs = relToAbs.get(rel);
      if (!abs) {
        throw new Error(`Missing local snapshot file for upload: ${rel}`);
      }
      await uploadSnapshotFile(abs, rel, scopeFlag);
      uploaded++;
      if (uploaded % 25 === 0 || uploaded === filesToUploadRel.length) {
        console.log(
          `[publish-r2:${modeLabel}] Uploaded ${uploaded}/${filesToUploadRel.length} files`,
        );
      }
    },
    deleteFile: async (rel) => {
      await deleteRemoteObject(rel, scopeFlag);
      deleted++;
      if (deleted % 25 === 0 || deleted === staleToDelete.length) {
        console.log(
          `[publish-r2:${modeLabel}] Pruned ${deleted}/${staleToDelete.length} stale object(s)`,
        );
      }
    },
    uploadManifest: async () => {
      await uploadSnapshotFile(manifestPath, 'manifest.json', scopeFlag);
      console.log(
        `[publish-r2:${modeLabel}] Updated r2://${R2_BUCKET_NAME}/v1/manifest.json`,
      );
    },
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err) => {
    console.error('[publish-r2] Failed:', err);
    process.exit(1);
  });
}
