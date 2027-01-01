/**
 * Transport resolution and payload fetching for `scripts/pull-data.ts`.
 * Prefers S3 `GetObjectCommand` over keep-alive HTTPS for `--r2` pulls,
 * with Wrangler CLI fallback when S3 credentials are unset.
 */

import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {promisify} from 'node:util';
import {SITE_ORIGIN, SPEC_VERSION} from '../src/core/constants.js';
import {R2_BUCKET_NAME, REPO_ROOT} from './lib/cli-utils.js';
import {
  DEFAULT_S3_PULL_CONCURRENCY,
  createR2S3Transport,
  resolveR2S3Config,
  withR2Retry,
  type R2S3Transport,
  type RetryR2Options,
} from './publish-r2-s3.js';

const execFileAsync = promisify(execFile);

/** Default public HTTP snapshot mirror URL. */
export const DEFAULT_DATA_URL =
  process.env.WAITGRADE_DATA_URL?.trim() || `${SITE_ORIGIN}/data/v1`;

/** Default per-request network or CLI timeout in milliseconds. */
export const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

/** Default base retry delay in milliseconds for transient pull failures. */
export const DEFAULT_RETRY_DELAY_MS = 300;

/** Default pull concurrency for HTTP, local-dir, and Wrangler fallback transports. */
export const DEFAULT_NON_S3_CONCURRENCY = 8;

/** Default largest accepted payload per file, in bytes, for HTTP and Wrangler pulls. */
const DEFAULT_MAX_PAYLOAD_BYTES = 32 * 1024 * 1024;

/** Command execution signature matching `execFile` for Wrangler R2 fallback tests. */
export type PullWranglerExecFn = (
  file: string,
  args: readonly string[],
  options: {
    cwd: string;
    encoding: 'buffer';
    maxBuffer: number;
    timeout: number;
  },
) => Promise<{stdout: Buffer}>;

/** Transport-relevant options shared by {@link resolvePullR2Transport} and {@link fetchPullPayload}. */
export interface PullTransportOptions {
  /** Transport source: public CDN (`'http'`), Cloudflare R2 (`'r2'`), or local directory (`'source-dir'`). */
  mode: 'http' | 'r2' | 'source-dir';
  /** Base HTTPS URL ending at `/data/v1` used when `mode === 'http'`. */
  baseUrl?: string;
  /** Local filesystem snapshot directory used when `mode === 'source-dir'`. */
  sourceDir?: string;
  /** Maximum concurrent file downloads (default `48` for R2 S3, `8` otherwise). */
  concurrency?: number;
  /** Per-request network/CLI timeout in milliseconds (default `30000`). */
  requestTimeoutMs?: number;
  /** Base exponential backoff delay in milliseconds for transient retries (default `300`). */
  retryDelayMs?: number;
  /** When true in `'r2'` mode, fail fast if R2 S3 credentials are absent instead of using Wrangler. */
  requireS3?: boolean;
  /** Environment variables used to resolve R2 S3 credentials (defaults to `process.env`). */
  env?: Record<string, string | undefined>;
  /** Optional injected S3 transport for deterministic unit tests (caller retains ownership). */
  s3Transport?: R2S3Transport;
  /** Optional Wrangler command runner override for unit tests. */
  wranglerExec?: PullWranglerExecFn;
  /** Largest accepted payload per file in bytes for HTTP and Wrangler pulls (default 32 MiB). */
  maxPayloadBytes?: number;
}

/** Resolved S3 transport and ownership flag returned by {@link resolvePullR2Transport}. */
export interface ResolvedPullTransport {
  s3: R2S3Transport | null;
  owned: boolean;
}

/**
 * Resolves the S3 transport for `mode === 'r2'`, failing fast when `requireS3` is set
 * without S3 credentials (or outside `'r2'` mode), and falling back cleanly to Wrangler otherwise.
 */
export function resolvePullR2Transport(
  opts: PullTransportOptions,
): ResolvedPullTransport {
  if (opts.mode !== 'r2') {
    if (opts.requireS3) {
      throw new Error('--require-s3 requires --r2');
    }
    return {s3: null, owned: false};
  }
  if (opts.s3Transport) {
    return {s3: opts.s3Transport, owned: false};
  }
  const env = opts.env ?? process.env;
  const {config, missing} = resolveR2S3Config(env);
  if (config) {
    const concurrency = opts.concurrency ?? DEFAULT_S3_PULL_CONCURRENCY;
    return {
      s3: createR2S3Transport(config, {
        maxSockets: Math.max(64, concurrency),
        requestTimeoutMs: opts.requestTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
      }),
      owned: true,
    };
  }
  if (opts.requireS3) {
    throw new Error(
      `--require-s3 specified but missing R2 S3 environment variable(s): ${missing.join(', ')}`,
    );
  }
  if (env.CLOUDFLARE_API_TOKEN?.trim()) {
    console.warn(
      `[pull-data] R2 S3 credentials missing (${missing.join(', ')}); falling back to Wrangler CLI transport.`,
    );
  }
  return {s3: null, owned: false};
}

/** Fetches one snapshot payload from local disk, R2 S3, R2 Wrangler fallback, or HTTP mirror. */
export async function fetchPullPayload(
  opts: PullTransportOptions,
  relPath: string,
  s3: R2S3Transport | null,
  resolveLocalPath: (rootDir: string, rel: string) => string,
): Promise<Uint8Array> {
  const timeoutMs = opts.requestTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxBytes = opts.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const retryOpts: RetryR2Options = {
    maxAttempts: 3,
    baseDelayMs: opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
  };
  if (opts.mode === 'source-dir') {
    if (!opts.sourceDir) {
      throw new Error('sourceDir required in source-dir mode');
    }
    return new Uint8Array(
      readFileSync(resolveLocalPath(opts.sourceDir, relPath)),
    );
  }

  const cleanRel = relPath.replace(/^\/+/, '');
  if (opts.mode === 'r2') {
    if (s3) {
      const bytes = await s3.getBytes(
        R2_BUCKET_NAME,
        `v1/${cleanRel}`,
        retryOpts,
      );
      if (bytes === null) {
        throw new Error(`R2 object not found: v1/${cleanRel}`);
      }
      return bytes;
    }
    const runWrangler: PullWranglerExecFn =
      opts.wranglerExec ??
      ((file, args, execOpts) => execFileAsync(file, [...args], execOpts));
    return withR2Retry(async () => {
      const {stdout} = await runWrangler(
        'npx',
        [
          'wrangler',
          'r2',
          'object',
          'get',
          `${R2_BUCKET_NAME}/v1/${cleanRel}`,
          '--remote',
          '--pipe',
        ],
        {
          cwd: REPO_ROOT,
          encoding: 'buffer',
          maxBuffer: maxBytes,
          timeout: timeoutMs,
        },
      );
      return new Uint8Array(stdout);
    }, retryOpts);
  }

  const base = (opts.baseUrl ?? DEFAULT_DATA_URL).replace(/\/+$/, '');
  return withR2Retry(async () => {
    const res = await fetch(`${base}/${cleanRel}`, {
      headers: {
        'User-Agent': `WaitGrade-Pull-Data/${SPEC_VERSION} (+${SITE_ORIGIN})`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const err = new Error(
        `HTTP ${res.status} fetching ${base}/${cleanRel}`,
      ) as Error & {status?: number};
      err.status = res.status;
      throw err;
    }
    return readPayloadWithLimit(res, `${base}/${cleanRel}`, maxBytes);
  }, retryOpts);
}

/**
 * Reads a response body, rejecting a declared `Content-Length` over `maxBytes` before
 * reading and cancelling the stream once more than `maxBytes` have arrived.
 */
async function readPayloadWithLimit(
  res: Response,
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(
      `Content-Length ${declared} exceeds the ${maxBytes}-byte payload limit fetching ${url}`,
    );
  }
  if (!res.body) {
    return new Uint8Array(await res.arrayBuffer());
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(
        `Response body exceeded the ${maxBytes}-byte payload limit fetching ${url}`,
      );
    }
    chunks.push(value);
  }
  const payload = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    payload.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return payload;
}
