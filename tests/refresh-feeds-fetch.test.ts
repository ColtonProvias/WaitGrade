import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {sha256Hex} from '../scripts/lib/cli-utils.js';
import {
  fetchConditionalZip,
  MAX_GTFS_ZIP_BYTES,
  NonRetryableDownloadError,
} from '../scripts/refresh-feeds-fetch.js';

const TEST_URL = 'https://example.com/gtfs.zip';
const SMALL_CAP = 2048;

function makeZipBuffer(size: number): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x50;
  buf[1] = 0x4b;
  buf[2] = 0x03;
  buf[3] = 0x04;
  for (let i = 4; i < size; i++) {
    buf[i] = i & 0xff;
  }
  return buf;
}

function makeChunkedStream(
  chunks: Uint8Array[],
  hooks?: {onPull?: () => void; onCancel?: () => void},
): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        hooks?.onPull?.();
        if (index >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(chunks[index++]);
      },
      cancel: () => {
        hooks?.onCancel?.();
      },
    },
    {highWaterMark: 0},
  );
}

function splitBuffer(buf: Uint8Array, chunkSize: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < buf.byteLength; offset += chunkSize) {
    chunks.push(buf.subarray(offset, offset + chunkSize));
  }
  return chunks;
}

describe('fetchConditionalZip byte limit enforcement', () => {
  let tmpDir: string;
  let destPath: string;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'waitgrade-fetch-limit-'));
    destPath = join(tmpDir, 'feed.zip');
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    rmSync(tmpDir, {recursive: true, force: true});
  });

  it('exports a 512 MiB default GTFS zip limit', () => {
    expect(MAX_GTFS_ZIP_BYTES).toBe(512 * 1024 * 1024);
  });

  it('rejects immediately when Content-Length exceeds maxBytes without pulling chunks', async () => {
    const onPull = vi.fn();
    const onCancel = vi.fn();
    const body = makeChunkedStream([makeZipBuffer(SMALL_CAP)], {
      onPull,
      onCancel,
    });
    fetchSpy.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: {'content-length': String(SMALL_CAP + 1)},
      }),
    );

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPull).not.toHaveBeenCalled();
    expect(existsSync(destPath)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('aborts chunked responses without Content-Length when streamed bytes exceed maxBytes', async () => {
    const onCancel = vi.fn();
    const chunks = splitBuffer(makeZipBuffer(SMALL_CAP + 512), 1024);
    const body = makeChunkedStream(chunks, {onCancel});
    fetchSpy.mockResolvedValueOnce(new Response(body, {status: 200}));

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(existsSync(destPath)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('aborts and cancels when a spoofed small Content-Length overflows during streaming', async () => {
    const onCancel = vi.fn();
    const chunks = splitBuffer(makeZipBuffer(SMALL_CAP + 256), 1024);
    const body = makeChunkedStream(chunks, {onCancel});
    fetchSpy.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: {'content-length': '128'},
      }),
    );

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(existsSync(destPath)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('accepts a valid multi-chunk ZIP payload exactly at maxBytes and writes atomically', async () => {
    const payload = makeZipBuffer(SMALL_CAP);
    const chunks = splitBuffer(payload, 512);
    const etag = '"v-exact"';
    const lastModified = 'Sat, 26 Dec 2026 00:00:00 GMT';
    fetchSpy.mockResolvedValueOnce(
      new Response(makeChunkedStream(chunks), {
        status: 200,
        headers: {
          'content-length': String(SMALL_CAP),
          etag,
          'last-modified': lastModified,
        },
      }),
    );

    const outcome = await fetchConditionalZip(
      TEST_URL,
      destPath,
      undefined,
      false,
      undefined,
      SMALL_CAP,
    );

    expect(outcome).toEqual({
      status: 200,
      bytes: SMALL_CAP,
      zipSha256: sha256Hex(payload),
      etag,
      lastModified,
    });
    expect(existsSync(destPath)).toBe(true);
    expect(new Uint8Array(readFileSync(destPath))).toEqual(payload);
    expect(readdirSync(tmpDir)).toEqual(['feed.zip']);
  });

  it('accepts a valid ZIP payload strictly below maxBytes', async () => {
    const payload = makeZipBuffer(1536);
    fetchSpy.mockResolvedValueOnce(
      new Response(makeChunkedStream([payload]), {
        status: 200,
        headers: {'content-length': String(payload.byteLength)},
      }),
    );

    const outcome = await fetchConditionalZip(
      TEST_URL,
      destPath,
      undefined,
      false,
      undefined,
      SMALL_CAP,
    );

    expect(outcome.status).toBe(200);
    expect(outcome.bytes).toBe(1536);
    expect(outcome.zipSha256).toBe(sha256Hex(payload));
    expect(readdirSync(tmpDir)).toEqual(['feed.zip']);
  });

  it('falls back to streaming enforcement when Content-Length is malformed', async () => {
    const onCancel = vi.fn();
    const body = makeChunkedStream(
      splitBuffer(makeZipBuffer(SMALL_CAP + 512), 1024),
      {onCancel},
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: {'content-length': 'not-a-number'},
      }),
    );

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(existsSync(destPath)).toBe(false);
  });

  it('enforces maxBytes when response body is null', async () => {
    const oversized = makeZipBuffer(SMALL_CAP + 1);
    const fakeRes = {
      status: 200,
      ok: true,
      headers: new Headers(),
      body: null,
      arrayBuffer: async () =>
        oversized.buffer.slice(
          oversized.byteOffset,
          oversized.byteOffset + oversized.byteLength,
        ),
    } as Response;
    fetchSpy.mockResolvedValueOnce(fakeRes);

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(existsSync(destPath)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('rejects streamed non-ZIP payloads without leaving temporary files', async () => {
    const htmlPayload = new TextEncoder().encode(
      `<html><body>${'error '.repeat(300)}</body></html>`,
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(makeChunkedStream(splitBuffer(htmlPayload, 256)), {
        status: 200,
        headers: {'content-length': String(htmlPayload.byteLength)},
      }),
    );

    await expect(
      fetchConditionalZip(
        TEST_URL,
        destPath,
        undefined,
        false,
        undefined,
        SMALL_CAP,
      ),
    ).rejects.toThrow(NonRetryableDownloadError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(existsSync(destPath)).toBe(false);
    expect(readdirSync(tmpDir)).toEqual([]);
  });

  it('throws RangeError without calling fetch when maxBytes is invalid', async () => {
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        fetchConditionalZip(
          TEST_URL,
          destPath,
          undefined,
          false,
          undefined,
          invalid,
        ),
      ).rejects.toThrow(RangeError);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
