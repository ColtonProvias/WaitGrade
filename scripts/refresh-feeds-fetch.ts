import {existsSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import type {FeedAuthConfig} from '../src/core/config-types.js';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  type FeedStateEntry,
} from './feed-state.js';
import {sha256Hex} from './lib/cli-utils.js';

const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * Maximum allowed GTFS zip archive download size (512 MiB).
 * Provides >2.5x headroom over the largest supported national/metro archives
 * (such as `ch-sbb` and `fr-idfm`) while bounding memory before ZIP validation
 * and parsing.
 */
export const MAX_GTFS_ZIP_BYTES = 512 * 1024 * 1024;

function isValidZipMagic(buf: Uint8Array): boolean {
  return (
    buf.length >= 1024 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}

/** Result returned by a conditional GTFS zip download attempt. */
export interface DownloadOutcome {
  status: number;
  zipSha256?: string;
  bytes?: number;
  etag?: string;
  lastModified?: string;
  skippedMissingAuth?: string;
}

/** Error indicating a download failure that should not be retried. */
export class NonRetryableDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableDownloadError';
  }
}

function parseContentLength(header: string | null): number | undefined {
  if (header === null) {
    return undefined;
  }
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  return Number(trimmed);
}

async function readBoundedResponseBody(
  res: Response,
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredBytes = parseContentLength(res.headers.get('content-length'));
  if (declaredBytes !== undefined && declaredBytes > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new NonRetryableDownloadError(
      `Content-Length ${declaredBytes} exceeds maxBytes (${maxBytes}) downloading ${url}`,
    );
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new NonRetryableDownloadError(
        `Response body (${buf.byteLength} bytes) exceeds maxBytes (${maxBytes}) downloading ${url}`,
      );
    }
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new NonRetryableDownloadError(
          `Streamed response body exceeded maxBytes (${maxBytes}) downloading ${url}`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function assertValidMaxBytes(maxBytes: number): void {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new RangeError(
      `maxBytes must be a positive finite number, got ${maxBytes}`,
    );
  }
}

async function fetchConditionalZipOnce(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  useConditionalHeaders: boolean,
  auth?: FeedAuthConfig,
  maxBytes: number = MAX_GTFS_ZIP_BYTES,
): Promise<DownloadOutcome> {
  assertValidMaxBytes(maxBytes);
  const baseHeaders = buildConditionalHeaders(prev, useConditionalHeaders);
  const applied = applyFeedAuth(url, baseHeaders, auth);
  if (applied.missingEnvVar) {
    return {status: 0, skippedMissingAuth: applied.missingEnvVar};
  }
  const res = await fetch(applied.url, {
    headers: applied.headers,
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (res.status === 304) {
    return {
      status: 304,
      etag: res.headers.get('etag') ?? prev?.etag,
      lastModified: res.headers.get('last-modified') ?? prev?.lastModified,
    };
  }
  if (!res.ok) {
    const msg = `HTTP ${res.status} downloading ${url}`;
    if (
      res.status >= 400 &&
      res.status < 500 &&
      res.status !== 408 &&
      res.status !== 429
    ) {
      throw new NonRetryableDownloadError(msg);
    }
    throw new Error(msg);
  }
  const buf = await readBoundedResponseBody(res, url, maxBytes);
  if (!isValidZipMagic(buf)) {
    throw new NonRetryableDownloadError(
      `Downloaded payload from ${url} is not a valid GTFS .zip archive (${buf.length} bytes)`,
    );
  }
  const tmpPath = `${destPath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, buf);
    renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
  return {
    status: res.status,
    zipSha256: sha256Hex(buf),
    bytes: buf.length,
    etag: res.headers.get('etag') ?? undefined,
    lastModified: res.headers.get('last-modified') ?? undefined,
  };
}

/** Downloads a GTFS zip archive with conditional headers, auth, validation, and bounded retries. */
export async function fetchConditionalZip(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  useConditionalHeaders: boolean,
  auth?: FeedAuthConfig,
  maxBytes: number = MAX_GTFS_ZIP_BYTES,
): Promise<DownloadOutcome> {
  assertValidMaxBytes(maxBytes);
  const maxRetries = 2;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetchConditionalZipOnce(
        url,
        destPath,
        prev,
        useConditionalHeaders,
        auth,
        maxBytes,
      );
    } catch (err) {
      lastError = err;
      if (err instanceof NonRetryableDownloadError || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastError;
}
