import {afterEach, describe, expect, it, vi} from 'vitest';

import {
  loadClientSiteIndex,
  resetClientSiteIndexCache,
} from '../src/islands/client-index.js';

afterEach(() => {
  resetClientSiteIndexCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('client-index cache resilience', () => {
  it('returns null without fetching when window is undefined (SSR)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await loadClientSiteIndex()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('clears cache after network rejection so the next call retries and succeeds', async () => {
    const validIndex = {
      stations: [
        {slug: 'ussfo-mlbr', name: 'Millbrae', location: 'Millbrae, CA'},
      ],
      featuredTrips: [],
    };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validIndex), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      );
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadClientSiteIndex()).toEqual(validIndex);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('clears cache on HTTP errors and invalid payloads, and memoizes valid responses', async () => {
    const validIndex = {
      stations: [
        {slug: 'ussjc-snv', name: 'Sunnyvale', location: 'Sunnyvale, CA'},
      ],
      featuredTrips: [],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Server Error', {status: 500}))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({invalid: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validIndex), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      );
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadClientSiteIndex()).toBeNull();

    const firstValid = await loadClientSiteIndex();
    const secondValid = await loadClientSiteIndex();
    expect(firstValid).toEqual(validIndex);
    expect(secondValid).toEqual(validIndex);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
