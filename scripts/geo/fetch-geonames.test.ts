/**
 * @fileoverview Tests the byte limit and atomic write in ensureCachedZip (#315).
 */

import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ensureCachedZip} from './fetch-geonames.js';

const URL = 'https://archive.example/US.zip';
const LIMIT = 4096;

/** A zip-looking payload of `size` bytes whose later bytes are all `fill`. */
function zipBytes(size: number, fill: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0x50, 0x4b, 0x03, 0x04]);
  return bytes;
}

/** A response streaming `chunks` without a Content-Length, recording whether it was cancelled. */
function streamed(chunks: ReadonlyArray<Uint8Array<ArrayBuffer>>) {
  const state = {cancelled: false};
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[next++];
      if (chunk === undefined) {
        controller.close();
      } else {
        controller.enqueue(chunk);
      }
    },
    cancel: () => {
      state.cancelled = true;
    },
  });
  return {response: new Response(body), state};
}

/** A response declaring a Content-Length over the limit. */
function oversizedHeader(): Response {
  return new Response(zipBytes(1024, 1), {headers: {'content-length': '9000'}});
}

/** A stream that passes the limit on its second of three chunks. */
function overflowing() {
  return streamed([zipBytes(3000, 1), zipBytes(3000, 2), zipBytes(3000, 3)]);
}

describe('ensureCachedZip', () => {
  let dir: string;
  let dest: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fetch-geonames-'));
    dest = join(dir, 'US.zip');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, {recursive: true, force: true});
  });

  it('caches an archive within the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(zipBytes(2048, 7)),
    );

    await ensureCachedZip(URL, dest, true, LIMIT);

    expect(readFileSync(dest)).toEqual(Buffer.from(zipBytes(2048, 7)));
  });

  it('leaves no temporary file after caching', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(zipBytes(2048, 7)),
    );

    await ensureCachedZip(URL, dest, true, LIMIT);

    expect(readdirSync(dir)).toEqual(['US.zip']);
  });

  it('rejects a declared Content-Length over the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(oversizedHeader());

    await expect(ensureCachedZip(URL, dest, true, LIMIT)).rejects.toThrow(
      `Content-Length 9000 exceeds maxBytes (${LIMIT}) downloading ${URL}`,
    );
  });

  it('rejects a streamed archive over the limit', async () => {
    const {response} = overflowing();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    await expect(ensureCachedZip(URL, dest, true, LIMIT)).rejects.toThrow(
      `Streamed response body exceeded maxBytes (${LIMIT}) downloading ${URL}`,
    );
  });

  it('cancels the stream once it passes the limit', async () => {
    const {response, state} = overflowing();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    await ensureCachedZip(URL, dest, true, LIMIT).catch(() => {});

    expect(state.cancelled).toBe(true);
  });

  it('keeps the cached archive when a refresh fails', async () => {
    writeFileSync(dest, zipBytes(2048, 9));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(oversizedHeader());

    await ensureCachedZip(URL, dest, true, LIMIT).catch(() => {});

    expect(readFileSync(dest)).toEqual(Buffer.from(zipBytes(2048, 9)));
  });

  it('leaves no temporary file after a failed download', async () => {
    const {response} = overflowing();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    await ensureCachedZip(URL, dest, true, LIMIT).catch(() => {});

    expect(readdirSync(dir)).toEqual([]);
  });
});
