import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join} from 'node:path';
import {
  R2_BUCKET_NAME,
  REPO_ROOT,
  runWithConcurrency,
} from './lib/cli-utils.js';
import {createR2S3Transport, resolveR2S3Config} from './publish-r2-s3.js';

/** Default base age in days before rolling representative-date recompilation. */
export const DEFAULT_SHARD_MAX_AGE_DAYS = 14;

/** Default deterministic jitter span in days added to `DEFAULT_SHARD_MAX_AGE_DAYS`. */
export const DEFAULT_SHARD_MAX_AGE_JITTER_DAYS = 7;

/** Default bounded concurrency for Phase A conditional HTTP feed fetches. */
export const DEFAULT_FETCH_CONCURRENCY = 8;

/** Default conservative concurrency for Phase B `compile-feed` subprocesses. */
export const DEFAULT_COMPILE_CONCURRENCY = 2;

const DEFAULT_REGISTRY_DIFF_MAX_LINES = 80;
const DEFAULT_REGISTRY_DIFF_PREVIEW_LINES = 40;

/** Error result captured when an individual GTFS feed refresh fails in isolation. */
export interface IsolatedFeedFailure {
  /** Feed identifier that failed to download or compile. */
  feedId: string;
  /** Underlying error instance or value. */
  error: unknown;
}

/**
 * Computes a deterministic per-feed staleness threshold in
 * `[baseDays, baseDays + jitterSpan - 1]` so batch-added feeds do not expire together.
 */
export function computeJitteredMaxAgeDays(
  feedId: string,
  baseDays = DEFAULT_SHARD_MAX_AGE_DAYS,
  jitterSpan = DEFAULT_SHARD_MAX_AGE_JITTER_DAYS,
): number {
  if (jitterSpan <= 1) {
    return baseDays;
  }
  const digest = createHash('sha256').update(feedId).digest();
  const bucket = digest.readUInt32BE(0) % jitterSpan;
  return baseDays + bucket;
}

/**
 * Parses an optional `--max-age-days <N>` or `--max-age-days=<N>` CLI flag.
 * Returns `undefined` when omitted and throws when given an invalid value.
 */
export function parseMaxAgeDaysArg(
  rawArgs: readonly string[],
): number | undefined {
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    let rawValue: string | undefined;
    if (arg === '--max-age-days') {
      rawValue = rawArgs[i + 1];
      if (rawValue === undefined) {
        throw new Error('--max-age-days requires a positive number');
      }
    } else if (arg.startsWith('--max-age-days=')) {
      rawValue = arg.slice('--max-age-days='.length);
    }
    if (rawValue !== undefined) {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(
          `Invalid --max-age-days value '${rawValue}': expected a positive number`,
        );
      }
      return parsed;
    }
  }
  return undefined;
}

/** Resolves compile concurrency from env (clamped to `1..4`, default `2`). */
export function resolveCompileConcurrency(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.WAITGRADE_COMPILE_CONCURRENCY?.trim();
  if (!raw) {
    return DEFAULT_COMPILE_CONCURRENCY;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_COMPILE_CONCURRENCY;
  }
  return Math.min(4, parsed);
}

/** Extracts a lowercase host key from a feed URL for per-host request serialization. */
export function extractFeedHost(
  url: string | undefined,
  fallbackId: string,
): string {
  if (!url) {
    return `local:${fallbackId}`;
  }
  try {
    return new URL(url).host.toLowerCase() || `local:${fallbackId}`;
  } catch {
    return `local:${fallbackId}`;
  }
}

/**
 * Runs `worker` across `items` with up to `maxConcurrency` concurrent hosts while
 * strictly serializing items that share the same upstream host. Returns failures
 * sorted deterministically by original input order.
 */
export async function runWithPerHostConcurrency<
  T extends {id: string; url?: string},
>(
  items: readonly T[],
  maxConcurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<IsolatedFeedFailure[]> {
  if (items.length === 0) {
    return [];
  }
  const hostGroups = new Map<string, Array<{item: T; index: number}>>();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const host = extractFeedHost(item.url, item.id);
    const existing = hostGroups.get(host);
    if (existing) {
      existing.push({item, index});
    } else {
      hostGroups.set(host, [{item, index}]);
    }
  }
  // Schedule largest host queues first to minimize serial tail latency.
  const queues = Array.from(hostGroups.values()).sort(
    (a, b) => b.length - a.length || a[0].index - b[0].index,
  );
  const indexedFailures: Array<{index: number; failure: IsolatedFeedFailure}> =
    [];
  await runWithConcurrency(queues, maxConcurrency, async (queue) => {
    for (const entry of queue) {
      try {
        await worker(entry.item);
      } catch (err) {
        indexedFailures.push({
          index: entry.index,
          failure: {feedId: entry.item.id, error: err},
        });
      }
    }
  });
  indexedFailures.sort((a, b) => a.index - b.index);
  return indexedFailures.map((entry) => entry.failure);
}

/**
 * Runs `worker` across `items` with bounded concurrency and per-item `try/catch`
 * isolation, returning failures in deterministic original input order.
 */
export async function runIsolatedConcurrentLoop<T extends {id: string}>(
  items: readonly T[],
  maxConcurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<IsolatedFeedFailure[]> {
  const indexedFailures: Array<{index: number; failure: IsolatedFeedFailure}> =
    [];
  await runWithConcurrency(items, maxConcurrency, async (item, index) => {
    try {
      await worker(item);
    } catch (err) {
      indexedFailures.push({
        index,
        failure: {feedId: item.id, error: err},
      });
    }
  });
  indexedFailures.sort((a, b) => a.index - b.index);
  return indexedFailures.map((entry) => entry.failure);
}

interface BatchShardCheckResponse {
  expected?: number;
  results?: Record<string, {version?: number | null; current?: boolean}>;
}

/**
 * Checks Cap'n Proto shard schema versions in a single batched `gtfs-compiler`
 * invocation per Contract #3, falling back to per-file checks only if an older
 * binary does not support `--batch`.
 */
export function checkShardVersionsBatch(
  compilerBin: string,
  capnpPaths: readonly string[],
  deps?: {
    exists?: (p: string) => boolean;
    exec?: (bin: string, args: readonly string[]) => string;
  },
): Map<string, boolean> {
  const fileExists = deps?.exists ?? existsSync;
  const runExec =
    deps?.exec ??
    ((bin: string, args: readonly string[]) =>
      execFileSync(bin, [...args], {
        cwd: REPO_ROOT,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }));

  const statusByPath = new Map<string, boolean>();
  const existingPaths: string[] = [];
  for (const capnpPath of capnpPaths) {
    if (fileExists(capnpPath)) {
      existingPaths.push(capnpPath);
    } else {
      statusByPath.set(capnpPath, false);
    }
  }
  if (existingPaths.length === 0) {
    return statusByPath;
  }

  try {
    const stdout = runExec(compilerBin, [
      'check-shard-version',
      '--batch',
      ...existingPaths,
    ]);
    const parsed = JSON.parse(stdout) as BatchShardCheckResponse;
    if (parsed && parsed.results && typeof parsed.results === 'object') {
      for (const capnpPath of existingPaths) {
        statusByPath.set(
          capnpPath,
          Boolean(parsed.results[capnpPath]?.current),
        );
      }
      return statusByPath;
    }
  } catch {
    // Fall back to legacy single-path mode for pre-batch binaries.
  }

  for (const capnpPath of existingPaths) {
    try {
      runExec(compilerBin, ['check-shard-version', capnpPath]);
      statusByPath.set(capnpPath, true);
    } catch {
      statusByPath.set(capnpPath, false);
    }
  }
  return statusByPath;
}

/**
 * Copies existing `.schedule.capnp.bin` files from `feedsOutDir` into `stagingFeedsDir`.
 * Deferred until at least one feed needs compiling or assembling.
 */
export function stageExistingShards(
  feedsOutDir: string,
  stagingFeedsDir: string,
): number {
  mkdirSync(stagingFeedsDir, {recursive: true});
  if (!existsSync(feedsOutDir)) {
    return 0;
  }
  let copied = 0;
  for (const name of readdirSync(feedsOutDir)) {
    if (name.endsWith('.schedule.capnp.bin')) {
      copyFileSync(join(feedsOutDir, name), join(stagingFeedsDir, name));
      copied++;
    }
  }
  return copied;
}

/**
 * Caps verbose `diff-registry` stdout to keep CI logs readable while persisting
 * the complete output to `dumpPath` when truncated.
 */
export function summarizeRegistryDiffOutput(
  rawOutput: string,
  opts?: {
    maxLines?: number;
    previewLines?: number;
    dumpPath?: string;
  },
): string {
  const trimmed = rawOutput.trimEnd();
  if (!trimmed) {
    return '';
  }
  const lines = trimmed.split(/\r?\n/);
  const maxLines = opts?.maxLines ?? DEFAULT_REGISTRY_DIFF_MAX_LINES;
  if (lines.length <= maxLines) {
    return trimmed;
  }
  const previewLines = Math.min(
    maxLines,
    opts?.previewLines ?? DEFAULT_REGISTRY_DIFF_PREVIEW_LINES,
  );
  if (opts?.dumpPath) {
    mkdirSync(dirname(opts.dumpPath), {recursive: true});
    writeFileSync(opts.dumpPath, `${trimmed}\n`, 'utf-8');
  }
  const omitted = lines.length - previewLines;
  const suffix = opts?.dumpPath
    ? `  ... (${omitted} more line(s) omitted; full diff written to ${opts.dumpPath})`
    : `  ... (${omitted} more line(s) omitted)`;
  return [...lines.slice(0, previewLines), suffix].join('\n');
}

/**
 * Fetches `v1/feed-state.json` from R2 over S3 when credentials are configured,
 * falling back to `npx wrangler` otherwise. Returns `null` when absent/unreadable.
 */
export async function fetchRemoteFeedStateJson(
  stateKey: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  const s3Resolution = resolveR2S3Config(env);
  if (s3Resolution.config) {
    const transport = createR2S3Transport(s3Resolution.config);
    try {
      const parsed = await transport.getJson<unknown>(R2_BUCKET_NAME, stateKey);
      return parsed === null ? null : JSON.stringify(parsed);
    } finally {
      (transport as {destroy?: () => void}).destroy?.();
    }
  }
  try {
    return execFileSync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'get',
        `${R2_BUCKET_NAME}/${stateKey}`,
        '--remote',
        '--pipe',
      ],
      {cwd: REPO_ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe']},
    );
  } catch {
    return null;
  }
}

/**
 * Uploads `localStatePath` to R2 `stateKey` over S3 when credentials are configured,
 * falling back to `npx wrangler` otherwise.
 */
export async function uploadRemoteFeedStateFile(
  localStatePath: string,
  stateKey: string,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const s3Resolution = resolveR2S3Config(env);
  if (s3Resolution.config) {
    const transport = createR2S3Transport(s3Resolution.config);
    try {
      await transport.putFile(
        R2_BUCKET_NAME,
        stateKey,
        localStatePath,
        'application/json',
      );
      return;
    } finally {
      (transport as {destroy?: () => void}).destroy?.();
    }
  }
  execFileSync(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      `${R2_BUCKET_NAME}/${stateKey}`,
      '--file',
      localStatePath,
      '--content-type',
      'application/json',
      '--remote',
    ],
    {cwd: REPO_ROOT, stdio: 'inherit'},
  );
}
