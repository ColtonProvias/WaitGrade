/**
 * @fileoverview Tests the payload limit on HTTP pulls in fetchPullPayload (#316).
 */

import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  fetchPullPayload,
  type PullTransportOptions,
} from './pull-data-transport.js';

const HTTP: PullTransportOptions = {
  mode: 'http',
  baseUrl: 'https://mirror.example/data/v1',
  maxPayloadBytes: 8,
  retryDelayMs: 0,
};

function pull(): Promise<Uint8Array> {
  return fetchPullPayload(HTTP, 'manifest.json', null, (root, rel) =>
    [root, rel].join('/'),
  );
}

/** A response streaming `chunks` without a Content-Length, recording whether it was cancelled. */
function streamed(chunks: readonly string[]) {
  const state = {cancelled: false};
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[next++];
      if (chunk === undefined) {
        controller.close();
      } else {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
    },
    cancel: () => {
      state.cancelled = true;
    },
  });
  return {response: new Response(body), state};
}

describe('fetchPullPayload over HTTP', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a payload at the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('12345678'));

    const payload = await pull();

    expect(new TextDecoder().decode(payload)).toBe('12345678');
  });

  it('rejects a declared Content-Length over the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('x', {headers: {'content-length': '12'}}),
    );

    await expect(pull()).rejects.toThrow(
      'Content-Length 12 exceeds the 8-byte payload limit fetching https://mirror.example/data/v1/manifest.json',
    );
  });

  it('rejects a streamed body over the limit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      streamed(['12345', '67890']).response,
    );

    await expect(pull()).rejects.toThrow(
      'Response body exceeded the 8-byte payload limit fetching https://mirror.example/data/v1/manifest.json',
    );
  });

  it('cancels the stream once it passes the limit', async () => {
    const {response, state} = streamed(['12345', '67890', 'abcde']);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    await pull().catch(() => {});

    expect(state.cancelled).toBe(true);
  });

  it('does not retry an oversized payload', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response('x', {headers: {'content-length': '12'}})),
      );

    await pull().catch(() => {});

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
