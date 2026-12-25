import {existsSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import type {FeedAuthConfig} from '../src/core/config-types.js';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  type FeedStateEntry,
} from './feed-state.js';
import {sha256Hex} from './lib/cli-utils.js';

const DOWNLOAD_TIMEOUT_MS = 120_000;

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

class NonRetryableDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableDownloadError';
  }
}

async function fetchConditionalZipOnce(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  useConditionalHeaders: boolean,
  auth?: FeedAuthConfig,
): Promise<DownloadOutcome> {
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
  const buf = new Uint8Array(await res.arrayBuffer());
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
): Promise<DownloadOutcome> {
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
