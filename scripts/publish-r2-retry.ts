/** Default maximum number of attempts for transient R2 object operations. */
export const DEFAULT_R2_MAX_ATTEMPTS = 3;

/** Default base delay in milliseconds before exponential backoff on transient R2 errors. */
export const DEFAULT_R2_RETRY_DELAY_MS = 500;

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

/** Reads an HTTP status code from AWS SDK `$metadata` or standard error properties. */
export function getR2HttpStatus(
  rec: Record<string, unknown>,
): number | undefined {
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
  const status = getR2HttpStatus(record);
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
