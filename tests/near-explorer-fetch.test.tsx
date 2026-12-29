// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for /api/v1/near AbortController and ref-backed label context in NearExplorer.
 */

import {cleanup, render, screen, waitFor} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {NearApiResponse, NearStopResult} from '../src/core/types.js';
import {NearExplorer} from '../src/islands/NearExplorer.js';
import type * as clientIndexModule from '../src/islands/client-index.js';

vi.mock('../src/islands/client-index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof clientIndexModule>();
  return {
    ...actual,
    loadGeoIndex: vi.fn().mockResolvedValue(null),
    loadGeoPlaces: vi.fn().mockResolvedValue(null),
    loadClientSiteIndex: vi.fn().mockResolvedValue(null),
    loadRegionSearchStations: vi.fn().mockResolvedValue(null),
  };
});

interface PendingFetch {
  url: string;
  signal: AbortSignal | undefined;
  resolve: (value: Response) => void;
}

function makeStop(
  slug: string,
  name: string,
  distanceM: number,
): NearStopResult {
  return {
    slug,
    code: slug.toUpperCase(),
    name,
    city: 'San Francisco',
    location: 'San Francisco, CA',
    region: 'sf',
    lat: 37.775,
    lon: -122.419,
    modes: ['METRO'],
    services: ['BART'],
    feeds: ['bart'],
    wdGrade: 'A',
    weGrade: 'B',
    weekdayTrips: 120,
    distanceM,
  };
}

function makeNearResponse(
  lat: number,
  lon: number,
  radiusM: number,
  overrides: Partial<NearApiResponse> = {},
): NearApiResponse {
  return {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-01T00:00:00Z',
    query: {lat, lon, radiusM},
    covered: true,
    distanceKind: 'straight-line',
    barrierCaveat: 'Straight-line distance.',
    stops: [],
    outsideRadiusNearest: [],
    ...overrides,
  };
}

function jsonResponse(payload: NearApiResponse): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {'content-type': 'application/json'},
  });
}

describe('NearExplorer /api/v1/near fetch lifecycle', () => {
  let pending: PendingFetch[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    pending = [];
    fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('/api/v1/near')) {
        return Promise.resolve(new Response('Not found', {status: 404}));
      }
      return new Promise<Response>((resolve) => {
        pending.push({url, signal: init?.signal ?? undefined, resolve});
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(
      {},
      '',
      '/near?lat=37.775&lon=-122.419&radius_m=800&label=Downtown%20SF',
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('aborts superseded requests and ignores stale out-of-order responses', async () => {
    const user = userEvent.setup();
    render(<NearExplorer />);

    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    const first = pending[0];
    expect(first.signal?.aborted).toBe(false);

    // Resolve initial response so radius controls appear, then trigger rapid radius switches.
    first.resolve(
      jsonResponse(
        makeNearResponse(37.775, -122.419, 800, {
          stops: [makeStop('initial-stop', 'Initial Station', 200)],
        }),
      ),
    );
    await screen.findByText('Initial Station', {
      selector: 'strong.near-stop-name',
    });

    await user.click(screen.getByRole('button', {name: '1 mi'}));
    await waitFor(() => {
      expect(pending).toHaveLength(2);
    });
    const req1mi = pending[1];
    expect(req1mi.url).toContain('radius_m=1600');
    expect(req1mi.signal?.aborted).toBe(false);

    await user.click(screen.getByRole('button', {name: '2 mi'}));
    await waitFor(() => {
      expect(pending).toHaveLength(3);
    });
    const req2mi = pending[2];
    expect(req2mi.url).toContain('radius_m=3200');
    expect(req1mi.signal?.aborted).toBe(true);
    expect(req2mi.signal?.aborted).toBe(false);

    // Latest response arrives first, then the aborted stale response resolves later.
    req2mi.resolve(
      jsonResponse(
        makeNearResponse(37.775, -122.419, 3200, {
          stops: [makeStop('latest-stop', 'Latest 2mi Station', 1800)],
        }),
      ),
    );
    await screen.findByText('Latest 2mi Station', {
      selector: 'strong.near-stop-name',
    });

    req1mi.resolve(
      jsonResponse(
        makeNearResponse(37.775, -122.419, 1600, {
          stops: [makeStop('stale-stop', 'Stale 1mi Station', 1100)],
        }),
      ),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(
      screen.getByText('Latest 2mi Station', {
        selector: 'strong.near-stop-name',
      }),
    ).toBeTruthy();
    expect(
      screen.queryByText('Stale 1mi Station', {
        selector: 'strong.near-stop-name',
      }),
    ).toBeNull();
  });

  it('does not refetch /api/v1/near when typing in the location input without changing coords', async () => {
    const user = userEvent.setup();
    render(<NearExplorer />);

    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    pending[0].resolve(
      jsonResponse(
        makeNearResponse(37.775, -122.419, 800, {
          stops: [makeStop('civic-center', 'Civic Center', 150)],
        }),
      ),
    );
    await screen.findByText('Civic Center', {
      selector: 'strong.near-stop-name',
    });

    const input = screen.getByRole('combobox', {
      name: 'Neighborhood, ZIP, or landmark',
    });
    await user.clear(input);
    await user.type(input, 'Mission District');

    expect(pending).toHaveLength(1);
    const nearCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith('/api/v1/near'),
    );
    expect(nearCalls).toHaveLength(1);
  });

  it('populates the uncovered label from latest ref context on uncovered response', async () => {
    window.history.replaceState(
      {},
      '',
      '/near?lat=10&lon=10&radius_m=800&label=Remote%20Island',
    );
    render(<NearExplorer />);

    await waitFor(() => {
      expect(pending).toHaveLength(1);
    });
    pending[0].resolve(
      jsonResponse(makeNearResponse(10, 10, 800, {covered: false})),
    );

    await screen.findByText(
      /WaitGrade doesn't index transit in Remote Island yet\./,
    );
  });
});
