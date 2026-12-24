import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {sha256Hex} from './lib/cli-utils.js';

/** Default maximum number of attempts for transient R2 object put/delete failures. */
export const DEFAULT_R2_MAX_ATTEMPTS = 3;

/** Default base delay in milliseconds before exponential backoff on transient R2 errors. */
export const DEFAULT_R2_RETRY_DELAY_MS = 500;

/** Default bounded concurrency for S3 batch uploads to Cloudflare R2. */
export const DEFAULT_S3_CONCURRENCY = 16;

/** Maximum number of keys accepted per S3 `DeleteObjectsCommand` request. */
export const MAX_S3_DELETE_BATCH = 1000;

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

/** Resolved Cloudflare R2 S3-compatible endpoint and credentials. */
export interface R2S3Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
}

/** Result of inspecting environment variables for R2 S3 credentials. */
export interface R2S3EnvResolution {
  config: R2S3Config | null;
  missing: string[];
}

/** Minimal S3 client interface used by batch R2 upload/delete/get helpers. */
export interface S3CommandClient {
  send(command: unknown): Promise<unknown>;
}

/** Transport wrapper returned by {@link createR2S3Transport}. */
export interface R2S3Transport {
  client: S3Client;
  putFile: (
    bucket: string,
    key: string,
    absPath: string,
    contentType: string,
    opts?: RetryR2Options,
  ) => Promise<void>;
  deleteKeys: (
    bucket: string,
    keys: readonly string[],
    opts?: RetryR2Options,
  ) => Promise<void>;
  getJson: <T>(bucket: string, key: string) => Promise<T | null>;
}

/** Error thrown when R2 returns an ETag that does not match the uploaded payload MD5. */
export class R2EtagMismatchError extends Error {
  readonly retryable = true;
  constructor(key: string, expectedMd5: string, actualEtag: string) {
    super(
      `R2 ETag mismatch for ${key}: expected ${expectedMd5}, got ${actualEtag}`,
    );
    this.name = 'R2EtagMismatchError';
  }
}

const TRANSIENT_CODES = new Set(
  [
    'ECONNRESET ETIMEDOUT EAI_AGAIN ECONNREFUSED ENOTFOUND EPIPE',
    'ENETUNREACH EHOSTUNREACH ESOCKETTIMEDOUT UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_SOCKET UND_ERR_HEADERS_TIMEOUT UND_ERR_BODY_TIMEOUT',
    'SlowDown RequestTimeout InternalError ServiceUnavailable',
  ]
    .join(' ')
    .split(' '),
);

const PERMANENT_CODES = new Set(
  [
    'ENOENT EACCES EPERM EISDIR ENOTDIR EINVAL AccessDenied',
    'InvalidAccessKeyId SignatureDoesNotMatch NoSuchBucket',
    'NoSuchKey InvalidArgument',
  ]
    .join(' ')
    .split(' '),
);

const PERMANENT_PATTERNS = [
  /\b(?:unknown argument|unknown option|missing required argument|not enough non-option arguments|invalid argument|mutually exclusive|no such file or directory)\b/i,
  /\b(?:ENOENT|EISDIR|EACCES|EINVAL|ENOTDIR|EPERM)\b/,
  /\b(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+|status(?:\s+code)?[:=\s]+|error[:=\s]+|returned\s+|r2\s+)(?:400|401|403|404|405|409|411|412|413|414|415|422)\b/i,
  /\b(?:400\s+Bad\s+Request|401\s+Unauthorized|403\s+Forbidden|404\s+Not\s+Found|405\s+Method\s+Not\s+Allowed|409\s+Conflict|412\s+Precondition\s+Failed|413\s+(?:Payload|Content)\s+Too\s+Large|422\s+Unprocessable)\b/i,
  /(?:^|\s|:|\(|\[)(?:400|401|403|404)(?:$|\s|:|\)|\]|,)/m,
  /\b(?:NoSuchBucket|NoSuchKey|AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|Authentication error|InvalidArgument)\b/i,
  /\b(?:err(?:or)?\s*)?code\s*[:=]?\s*10000\b|"code"\s*:\s*10000\b|\[\s*code\s*:\s*10000\s*\]/i,
];

const TRANSIENT_PATTERNS = [
  /\b(?:err(?:or)?\s*)?code\s*[:=]?\s*10001\b|"code"\s*:\s*10001\b|\[\s*code\s*:\s*10001\s*\]/i,
  /\b(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+|status(?:\s+code)?[:=\s]+|error[:=\s]+|returned\s+|r2\s+)(?:408|429|500|502|503|504|520|521|522|523|524)\b/i,
  /\b(?:500\s+Internal\s+Server\s+Error|502\s+Bad\s+Gateway|503\s+Service\s+Unavailable|504\s+Gateway\s+Timeout|429\s+Too\s+Many\s+Requests|408\s+Request\s+Timeout)\b/i,
  /\b(?:500|502|503|504)\s+error\b/i,
  /(?:^|\s|:|\(|\[)(?:500|502|503|504)(?:$|\s|:|\)|\]|,)/m,
  /\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|ENOTFOUND|EPIPE|ENETUNREACH|EHOSTUNREACH|ESOCKETTIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|SlowDown|RequestTimeout|InternalError|ServiceUnavailable)\b/,
  /etag mismatch|socket hang up|fetch failed|network\s+(?:error|timeout|failure)|timed?\s*out|internal error\.?\s*please try again|malformed response from the api|service unavailable|bad gateway|gateway time-?out|too many requests|temporarily unavailable/i,
];

function decodeStreamText(v: unknown): string {
  return typeof v === 'string'
    ? v
    : Buffer.isBuffer(v)
      ? v.toString('utf-8')
      : '';
}

/** Extracts readable message/stderr/stdout text from a Wrangler or AWS SDK error object. */
export function extractR2ErrorText(err: Record<string, unknown>): string {
  const raw = typeof err.message === 'string' ? err.message : '';
  const stripped = raw.startsWith('Command failed: ')
    ? raw.replace(/^Command failed:[^\r\n]*(?:\r?\n|$)/, '')
    : raw;
  return [stripped, decodeStreamText(err.stderr), decodeStreamText(err.stdout)]
    .filter(Boolean)
    .join('\n');
}

function getHttpStatus(rec: Record<string, unknown>): number | undefined {
  const meta = rec.$metadata as Record<string, unknown> | undefined;
  const val = meta?.httpStatusCode ?? rec.status ?? rec.statusCode;
  return typeof val === 'number' ? val : undefined;
}

function classifyText(text: string): boolean | undefined {
  if (PERMANENT_PATTERNS.some((re) => re.test(text))) {
    return false;
  }
  return TRANSIENT_PATTERNS.some((re) => re.test(text)) ? true : undefined;
}

function isTransientR2ErrorInner(err: unknown, visited: Set<unknown>): boolean {
  if (err instanceof R2EtagMismatchError) {
    return true;
  }
  if (typeof err === 'string') {
    return classifyText(err) === true;
  }
  if (!err || typeof err !== 'object' || visited.has(err)) {
    return false;
  }
  visited.add(err);
  const record = err as Record<string, unknown>;
  if (record.retryable === true) {
    return true;
  }
  for (const tag of [record.code, record.name, record.Code]) {
    if (typeof tag === 'string' && PERMANENT_CODES.has(tag)) {
      return false;
    }
    if (typeof tag === 'string' && TRANSIENT_CODES.has(tag)) {
      return true;
    }
  }
  const status = getHttpStatus(record);
  if (status !== undefined) {
    return status === 408 || status === 429 || (status >= 500 && status < 600);
  }
  if (record.killed === true && Boolean(record.signal)) {
    return true;
  }
  const textVerdict = classifyText(extractR2ErrorText(record));
  if (textVerdict !== undefined) {
    return textVerdict;
  }
  return record.cause !== undefined
    ? isTransientR2ErrorInner(record.cause, visited)
    : false;
}

/**
 * Classifies whether a Wrangler CLI, AWS S3 SDK, or network error is transient and safe
 * to retry (`408`, `429`, `5xx`, `SlowDown`, `RequestTimeout`, `InternalError`,
 * `ServiceUnavailable`, Cloudflare `10001`, ETag mismatch, or socket errors), while
 * failing fast on permanent 4xx and credential errors.
 */
export function isTransientR2Error(err: unknown): boolean {
  return isTransientR2ErrorInner(err, new Set());
}

/** Runs an asynchronous R2 operation with bounded exponential-backoff retries. */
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
    ((ms: number) =>
      ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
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

/** Formats a single-line error summary suitable for retry logs. */
export function summarizeR2Error(err: unknown): string {
  const rec =
    err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const text = rec ? extractR2ErrorText(rec).trim() : '';
  return (text || String(rec?.message ?? err)).split(/\r?\n/)[0].slice(0, 200);
}

/** Resolves Cloudflare R2 S3 credentials and endpoint from process environment. */
export function resolveR2S3Config(
  env: Record<string, string | undefined>,
): R2S3EnvResolution {
  const required = [
    'CLOUDFLARE_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
  ] as const;
  const missing = required.filter((k) => !env[k]?.trim());
  if (missing.length > 0) {
    return {config: null, missing};
  }
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  return {
    config: {
      accountId,
      accessKeyId: env.R2_ACCESS_KEY_ID?.trim() ?? '',
      secretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim() ?? '',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    },
    missing: [],
  };
}

/** Uploads one object to R2 via S3, attaching SHA-256 metadata and verifying MD5 ETag. */
export async function putObjectS3(
  client: S3CommandClient,
  bucket: string,
  key: string,
  body: Uint8Array,
  contentType: string,
  opts: RetryR2Options = {},
): Promise<{etag: string; sha256: string; md5: string}> {
  const md5 = createHash('md5').update(body).digest('hex');
  const sha256 = sha256Hex(body);
  return withR2Retry(async () => {
    const res = (await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: {sha256},
      }),
    )) as {ETag?: string};
    const actualEtag = (res?.ETag ?? '').replace(/^"+|"+$/g, '').toLowerCase();
    if (!actualEtag || actualEtag !== md5) {
      throw new R2EtagMismatchError(key, md5, actualEtag || '<missing>');
    }
    return {etag: actualEtag, sha256, md5};
  }, opts);
}

/** Deletes keys from R2 in batches of up to 1000 objects per S3 `DeleteObjectsCommand`. */
export async function deleteObjectsBatchS3(
  client: S3CommandClient,
  bucket: string,
  keys: readonly string[],
  opts: RetryR2Options = {},
): Promise<void> {
  for (let i = 0; i < keys.length; i += MAX_S3_DELETE_BATCH) {
    const chunk = keys.slice(i, i + MAX_S3_DELETE_BATCH);
    await withR2Retry(async () => {
      const res = (await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: chunk.map((Key) => ({Key})),
            Quiet: true,
          },
        }),
      )) as {Errors?: Array<{Key?: string; Code?: string; Message?: string}>};
      if (res?.Errors && res.Errors.length > 0) {
        const first = res.Errors[0];
        const err = new Error(
          `R2 batch delete failed for ${res.Errors.length} key(s), first=${first.Key}: ${first.Code ?? ''} ${first.Message ?? ''}`.trim(),
        ) as Error & {code?: string};
        err.code = first.Code;
        throw err;
      }
    }, opts);
  }
}

/** Fetches and parses a JSON object from R2 via S3, returning `null` on `NoSuchKey`/404. */
export async function getObjectJsonS3<T>(
  client: S3CommandClient,
  bucket: string,
  key: string,
): Promise<T | null> {
  try {
    const res = (await client.send(
      new GetObjectCommand({Bucket: bucket, Key: key}),
    )) as {Body?: {transformToString?: () => Promise<string>}};
    if (!res?.Body?.transformToString) {
      return null;
    }
    const text = await res.Body.transformToString();
    return JSON.parse(text) as T;
  } catch (err) {
    const rec = err as Record<string, unknown> | null;
    const status = rec ? getHttpStatus(rec) : undefined;
    if (
      status === 404 ||
      rec?.name === 'NoSuchKey' ||
      rec?.Code === 'NoSuchKey'
    ) {
      return null;
    }
    throw err;
  }
}

/** Creates an S3-compatible Cloudflare R2 transport with R2-safe checksum settings. */
export function createR2S3Transport(config: R2S3Config): R2S3Transport {
  const client = new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return {
    client,
    putFile: async (bucket, key, absPath, contentType, opts) => {
      await putObjectS3(
        client,
        bucket,
        key,
        readFileSync(absPath),
        contentType,
        opts,
      );
    },
    deleteKeys: async (bucket, keys, opts) => {
      await deleteObjectsBatchS3(client, bucket, keys, opts);
    },
    getJson: async <T>(bucket: string, key: string) =>
      getObjectJsonS3<T>(client, bucket, key),
  };
}
