/**
 * S3-first transport and CLI for reading and uploading `v1/feed-state.json`
 * in Cloudflare R2, with Wrangler CLI fallback when S3 credentials are unset.
 */

import {execFile} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {R2_BUCKET_NAME, REPO_ROOT, takeArg} from './lib/cli-utils.js';
import {
  createR2S3Transport,
  resolveR2S3Config,
  summarizeR2Error,
  withR2Retry,
  type R2S3Transport,
  type RetryR2Options,
} from './publish-r2-s3.js';

const execFileAsync = promisify(execFile);

/** Default R2 object key storing incremental GTFS feed refresh state. */
export const FEED_STATE_R2_KEY = 'v1/feed-state.json';

/** Command execution signature matching `execFile` for Wrangler fallback injection. */
export type FeedStateExecFn = (
  file: string,
  args: readonly string[],
  options: {cwd: string; encoding?: 'utf-8'; maxBuffer?: number},
) => Promise<{stdout?: string | Buffer}>;

/** Options for fetching `v1/feed-state.json` from Cloudflare R2. */
export interface FetchFeedStateOptions {
  /** Target R2 bucket name (defaults to {@link R2_BUCKET_NAME}). */
  bucket?: string;
  /** Target R2 object key (defaults to {@link FEED_STATE_R2_KEY}). */
  key?: string;
  /** Environment variables used to resolve R2 S3 credentials (defaults to `process.env`). */
  env?: Record<string, string | undefined>;
  /** Fail fast instead of falling back to Wrangler when S3 credentials are absent. */
  requireS3?: boolean;
  /** Optional pre-constructed S3 transport (caller retains lifecycle ownership). */
  s3?: R2S3Transport;
  /** Optional retry configuration for S3 or Wrangler operations. */
  retryOpts?: RetryR2Options;
  /** Optional Wrangler command runner override for unit tests. */
  exec?: FeedStateExecFn;
}

/** Options for uploading a local `feed-state.json` file to Cloudflare R2. */
export interface UploadFeedStateOptions {
  /** Target R2 bucket name (defaults to {@link R2_BUCKET_NAME}). */
  bucket?: string;
  /** Target R2 object key (defaults to {@link FEED_STATE_R2_KEY}). */
  key?: string;
  /** Target remote R2 bucket when true, or local Wrangler persistence when false. */
  remote?: boolean;
  /** Fail fast instead of falling back to Wrangler when S3 credentials are absent. */
  requireS3?: boolean;
  /** Environment variables used to resolve R2 S3 credentials (defaults to `process.env`). */
  env?: Record<string, string | undefined>;
  /** Optional pre-constructed S3 transport (caller retains lifecycle ownership). */
  s3?: R2S3Transport;
  /** Optional retry configuration for S3 or Wrangler operations. */
  retryOpts?: RetryR2Options;
  /** Optional Wrangler command runner override for unit tests. */
  exec?: FeedStateExecFn;
}

const WRANGLER_NOT_FOUND_RE =
  /specified key does not exist|NoSuchKey|404\s+Not\s+Found|not found/i;

function defaultExec(
  file: string,
  args: readonly string[],
  options: {cwd: string; encoding?: 'utf-8'; maxBuffer?: number},
): Promise<{stdout?: string | Buffer}> {
  return execFileAsync(file, [...args], options);
}

function makeRetryLogger(label: string): RetryR2Options['onRetry'] {
  return (attempt, maxAttempts, delayMs, err) => {
    console.warn(
      `[publish-r2-feed-state] Transient R2 error on ${label} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms: ${summarizeR2Error(err)}`,
    );
  };
}

/**
 * Fetches `v1/feed-state.json` from Cloudflare R2 via S3 `GetObjectCommand` when S3
 * credentials are configured, falling back to Wrangler CLI unless `requireS3` is set.
 * Returns `null` when the object does not exist.
 */
export async function fetchFeedStateFromR2(
  opts: FetchFeedStateOptions = {},
): Promise<string | null> {
  const bucket = opts.bucket ?? R2_BUCKET_NAME;
  const key = opts.key ?? FEED_STATE_R2_KEY;
  const retryOpts: RetryR2Options = {
    onRetry: makeRetryLogger(`get ${key}`),
    ...opts.retryOpts,
  };

  if (opts.s3) {
    return opts.s3.getText(bucket, key, retryOpts);
  }

  const env = opts.env ?? process.env;
  const {config, missing} = resolveR2S3Config(env);
  if (config) {
    const s3 = createR2S3Transport(config);
    try {
      return await s3.getText(bucket, key, retryOpts);
    } finally {
      s3.destroy();
    }
  }

  if (opts.requireS3) {
    throw new Error(
      `--require-s3 specified but missing R2 S3 environment variable(s): ${missing.join(', ')}`,
    );
  }

  const runExec = opts.exec ?? defaultExec;
  try {
    const res = await withR2Retry(
      () =>
        runExec(
          'npx',
          [
            'wrangler',
            'r2',
            'object',
            'get',
            `${bucket}/${key}`,
            '--remote',
            '--pipe',
          ],
          {cwd: REPO_ROOT, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024},
        ),
      retryOpts,
    );
    const stdout = res.stdout ?? '';
    return Buffer.isBuffer(stdout) ? stdout.toString('utf-8') : stdout;
  } catch (err) {
    if (WRANGLER_NOT_FOUND_RE.test(summarizeR2Error(err))) {
      return null;
    }
    throw err;
  }
}

/**
 * Uploads a local `feed-state.json` file to Cloudflare R2 via S3 `PutObjectCommand`
 * (with SHA-256 metadata and MD5 ETag verification) when `--remote` and S3 credentials
 * are configured, falling back to Wrangler CLI unless `requireS3` is set.
 */
export async function uploadFeedStateToR2(
  filePath: string,
  opts: UploadFeedStateOptions = {},
): Promise<'s3' | 'wrangler'> {
  const bucket = opts.bucket ?? R2_BUCKET_NAME;
  const key = opts.key ?? FEED_STATE_R2_KEY;
  const remote = opts.remote ?? false;
  const requireS3 = opts.requireS3 ?? false;

  if (requireS3 && !remote) {
    throw new Error('--require-s3 requires --remote');
  }

  const env = opts.env ?? process.env;
  const resolvedS3 = remote && !opts.s3 ? resolveR2S3Config(env) : null;
  if (requireS3 && !opts.s3 && !resolvedS3?.config) {
    throw new Error(
      `--require-s3 specified but missing R2 S3 environment variable(s): ${(resolvedS3?.missing ?? []).join(', ')}`,
    );
  }

  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new Error(`Feed state file not found: ${absPath}`);
  }
  const body = readFileSync(absPath);
  const retryOpts: RetryR2Options = {
    onRetry: makeRetryLogger(`put ${key}`),
    ...opts.retryOpts,
  };

  if (remote && opts.s3) {
    await opts.s3.putBytes(bucket, key, body, 'application/json', retryOpts);
    return 's3';
  }

  if (remote && resolvedS3?.config) {
    const s3 = createR2S3Transport(resolvedS3.config);
    try {
      await s3.putBytes(bucket, key, body, 'application/json', retryOpts);
    } finally {
      s3.destroy();
    }
    return 's3';
  }

  const scopeFlag = remote ? '--remote' : '--local';
  const runExec = opts.exec ?? defaultExec;
  await withR2Retry(
    () =>
      runExec(
        'npx',
        [
          'wrangler',
          'r2',
          'object',
          'put',
          `${bucket}/${key}`,
          '--file',
          absPath,
          '--content-type',
          'application/json',
          scopeFlag,
        ],
        {cwd: REPO_ROOT},
      ),
    retryOpts,
  );
  return 'wrangler';
}

function defaultFeedStateFilePath(
  env: Record<string, string | undefined> = process.env,
): string {
  const feedsDir = env.WAITGRADE_FEEDS_DIR?.trim()
    ? resolve(env.WAITGRADE_FEEDS_DIR.trim())
    : join(REPO_ROOT, '.cache', 'feeds');
  return join(feedsDir, 'feed-state.json');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const remote = args.has('--remote');
  const local = args.has('--local');
  const requireS3 = args.has('--require-s3');
  if (remote && local) {
    throw new Error('Cannot specify both --remote and --local');
  }
  const filePath = takeArg(argv, '--file') ?? defaultFeedStateFilePath();
  const key = takeArg(argv, '--key') ?? FEED_STATE_R2_KEY;
  const bucket = takeArg(argv, '--bucket') ?? R2_BUCKET_NAME;

  const transport = await uploadFeedStateToR2(filePath, {
    bucket,
    key,
    remote,
    requireS3,
  });
  console.log(
    `[publish-r2-feed-state] Uploaded ${resolve(filePath)} -> r2://${bucket}/${key} (transport=${transport})`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[publish-r2-feed-state] Failed:', err);
    process.exit(1);
  });
}
