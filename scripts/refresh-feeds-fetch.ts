import {createHash} from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type WriteStream,
} from 'node:fs';
import type {FeedAuthConfig} from '../src/core/config-types.js';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  type FeedStateEntry,
} from './feed-state.js';
import {sha256Hex} from './lib/cli-utils.js';

const DOWNLOAD_TIMEOUT_MS = 120_000;
let tmpFileCounter = 0;

/**
 * Maximum allowed GTFS zip archive download size (512 MiB).
 * Provides >2.5x headroom over the largest supported national/metro archives
 * (such as `ch-sbb` and `fr-idfm`) while bounding disk and parser input sizes.
 */
export const MAX_GTFS_ZIP_BYTES = 512 * 1024 * 1024;

function isValidZipHeader(header: Uint8Array, totalBytes: number): boolean {
  return (
    totalBytes >= 1024 &&
    header.length >= 4 &&
    header[0] === 0x50 &&
    header[1] === 0x4b &&
    header[2] === 0x03 &&
    header[3] === 0x04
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

function cleanupTempFile(tmpPath: string): void {
  try {
    if (existsSync(tmpPath)) {
      unlinkSync(tmpPath);
    }
  } catch {
    // Ignore cleanup failures
  }
}

function writeChunkWithBackpressure(
  stream: WriteStream,
  chunk: Uint8Array,
): Promise<void> {
  return new Promise((resolveWrite, rejectWrite) => {
    if (stream.write(chunk)) {
      resolveWrite();
      return;
    }
    const onError = (err: Error): void => {
      stream.off('drain', onDrain);
      rejectWrite(err);
    };
    const onDrain = (): void => {
      stream.off('error', onError);
      resolveWrite();
    };
    stream.once('error', onError);
    stream.once('drain', onDrain);
  });
}

function finishWriteStream(stream: WriteStream): Promise<void> {
  return new Promise((resolveFinish, rejectFinish) => {
    stream.once('error', rejectFinish);
    stream.once('finish', resolveFinish);
    stream.end();
  });
}

async function destroyWriteStream(
  stream: WriteStream | undefined,
): Promise<void> {
  if (!stream || stream.closed || stream.destroyed) {
    return;
  }
  await new Promise<void>((resolveClose) => {
    stream.once('close', () => resolveClose());
    stream.once('error', () => resolveClose());
    stream.destroy();
  });
}

async function streamResponseToTempZip(
  res: Response,
  url: string,
  tmpPath: string,
  maxBytes: number,
): Promise<{bytes: number; zipSha256: string}> {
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
    if (!isValidZipHeader(buf, buf.byteLength)) {
      throw new NonRetryableDownloadError(
        `Downloaded payload from ${url} is not a valid GTFS .zip archive (${buf.byteLength} bytes)`,
      );
    }
    writeFileSync(tmpPath, buf);
    return {bytes: buf.byteLength, zipSha256: sha256Hex(buf)};
  }

  const reader = res.body.getReader();
  const hash = createHash('sha256');
  const magic = new Uint8Array(4);
  let magicFilled = 0;
  let totalBytes = 0;
  let stream: WriteStream | undefined;
  let streamError: Error | undefined;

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
      if (magicFilled < 4) {
        const take = Math.min(4 - magicFilled, value.byteLength);
        magic.set(value.subarray(0, take), magicFilled);
        magicFilled += take;
      }
      if (!stream) {
        stream = createWriteStream(tmpPath);
        stream.on('error', (err) => {
          streamError = err;
        });
      }
      if (streamError) {
        throw streamError;
      }
      hash.update(value);
      await writeChunkWithBackpressure(stream, value);
    }
    if (streamError) {
      throw streamError;
    }
    if (stream) {
      if (stream.errored) {
        throw stream.errored;
      }
      await finishWriteStream(stream);
      stream = undefined;
    }
    if (streamError) {
      throw streamError;
    }
    if (!isValidZipHeader(magic, totalBytes)) {
      throw new NonRetryableDownloadError(
        `Downloaded payload from ${url} is not a valid GTFS .zip archive (${totalBytes} bytes)`,
      );
    }
    return {bytes: totalBytes, zipSha256: hash.digest('hex')};
  } catch (err) {
    await destroyWriteStream(stream);
    cleanupTempFile(tmpPath);
    throw err;
  } finally {
    reader.releaseLock();
  }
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
  const {bytes, zipSha256} = await writeZipResponseAtomically(
    res,
    url,
    destPath,
    maxBytes,
  );
  return {
    status: res.status,
    zipSha256,
    bytes,
    etag: res.headers.get('etag') ?? undefined,
    lastModified: res.headers.get('last-modified') ?? undefined,
  };
}

/**
 * Streams a zip response to `destPath` atomically: writes a temporary file, rejecting a
 * declared or streamed size over `maxBytes` and a body that is not a zip archive, then
 * renames it into place, removing the temporary file on any error.
 */
export async function writeZipResponseAtomically(
  res: Response,
  url: string,
  destPath: string,
  maxBytes: number,
): Promise<{bytes: number; zipSha256: string}> {
  assertValidMaxBytes(maxBytes);
  const tmpPath = `${destPath}.tmp.${process.pid}.${++tmpFileCounter}`;
  try {
    const result = await streamResponseToTempZip(res, url, tmpPath, maxBytes);
    renameSync(tmpPath, destPath);
    return result;
  } catch (err) {
    cleanupTempFile(tmpPath);
    throw err;
  }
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
