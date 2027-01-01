// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the NearControlsForm island, rendered through
 * NearExplorer so the form runs on the real explorer state.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../core/constants.js';
import type {ModeCode, NearApiResponse, NearStopResult} from '../core/types.js';
import type * as clientIndexModule from './client-index.js';
import {NearExplorer} from './NearExplorer.js';

vi.mock('./client-index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof clientIndexModule>();
  return {
    ...actual,
    loadGeoIndex: vi.fn().mockResolvedValue(null),
    loadGeoPlaces: vi.fn().mockResolvedValue(null),
    loadClientSiteIndex: vi.fn().mockResolvedValue(null),
    loadRegionSearchStations: vi.fn().mockResolvedValue(null),
  };
});

const QUERY_URL = '/near?lat=37.775&lon=-122.419&radius_m=800';

function makeStop(
  slug: string,
  name: string,
  modes: readonly ModeCode[],
): NearStopResult {
  return {
    slug,
    code: slug.toUpperCase(),
    name,
    city: 'San Francisco',
    location: 'San Francisco, CA',
    region: 'sf',
    lat: 37.78,
    lon: -122.41,
    modes: [...modes],
    services: ['BART'],
    feeds: ['bart'],
    wdGrade: 'A',
    weGrade: 'B',
    weekdayTrips: 120,
    distanceM: 400,
  };
}

const CIVIC = makeStop('civic-center', 'Civic Center', ['METRO']);
const CALTRAIN = makeStop('caltrain-4th', '4th & King', ['RAIL']);

/** Makes `navigator.geolocation` report `code` (1 blocked, 2 unavailable) or never answer. */
function fakeGeolocation(code?: number): void {
  vi.spyOn(navigator, 'geolocation', 'get').mockReturnValue({
    getCurrentPosition: (_success, error) => {
      if (code !== undefined) {
        error?.({
          code,
          message: '',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      }
    },
    watchPosition: () => 0,
    clearWatch: () => {},
  });
}

/** Serves `stops` as a covered `/api/v1/near` response and opens `/near` at `url`. */
function renderExplorer(url: string, stops: readonly NearStopResult[] = []) {
  const response: NearApiResponse = {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-01T00:00:00Z',
    query: {lat: 37.775, lon: -122.419, radiusM: 800},
    covered: true,
    distanceKind: 'straight-line',
    barrierCaveat: 'Straight-line distance.',
    stops: [...stops],
    outsideRadiusNearest: [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        String(input).startsWith('/api/v1/near')
          ? new Response(JSON.stringify(response), {
              headers: {'content-type': 'application/json'},
            })
          : new Response('Not found', {status: 404}),
      ),
    ),
  );
  window.history.replaceState({}, '', url);
  render(<NearExplorer />);
}

describe('NearControlsForm', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  it('offers no clear button before a location is typed', () => {
    renderExplorer('/near');

    expect(screen.queryByRole('button', {name: 'Clear location'})).toBeNull();
  });

  it('clears the typed location', async () => {
    const user = userEvent.setup();
    renderExplorer('/near');
    const input = screen.getByRole('combobox', {
      name: 'Neighborhood, ZIP, or landmark',
    });
    await user.type(input, 'Mission');

    await user.click(screen.getByRole('button', {name: 'Clear location'}));

    expect((input as HTMLInputElement).value).toBe('');
  });

  it('explains when the browser has no location services', async () => {
    const user = userEvent.setup();
    renderExplorer('/near');

    await user.click(screen.getByRole('button', {name: 'Use my location'}));

    expect(screen.getByRole('status').textContent).toBe(
      'Location services are unavailable in this browser. Enter a neighborhood, ZIP code, or landmark instead.',
    );
  });

  it('shows Locating... while the location request is pending', async () => {
    const user = userEvent.setup();
    fakeGeolocation();
    renderExplorer('/near');

    await user.click(screen.getByRole('button', {name: 'Use my location'}));

    expect(
      screen
        .getByRole('button', {name: 'Locating...'})
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('explains a blocked location request', async () => {
    const user = userEvent.setup();
    fakeGeolocation(1);
    renderExplorer('/near');

    await user.click(screen.getByRole('button', {name: 'Use my location'}));

    expect(screen.getByRole('status').textContent).toBe(
      'Location access was blocked. Enter a neighborhood, ZIP code, or landmark instead.',
    );
  });

  it('explains a location request that fails for another reason', async () => {
    const user = userEvent.setup();
    fakeGeolocation(2);
    renderExplorer('/near');

    await user.click(screen.getByRole('button', {name: 'Use my location'}));

    expect(screen.getByRole('status').textContent).toBe(
      'Unable to determine your location right now. Enter a neighborhood, ZIP code, or landmark instead.',
    );
  });

  it('hides the radius options before a search', () => {
    renderExplorer('/near');

    expect(screen.queryByRole('group', {name: 'Search radius'})).toBeNull();
  });

  it('marks the default radius as selected after a search', async () => {
    renderExplorer(QUERY_URL, [CIVIC]);

    const radius = await screen.findByRole('group', {name: 'Search radius'});

    expect(
      radius.querySelector('[aria-pressed="true"]')?.textContent?.trim(),
    ).toBe('0.5 mi');
  });

  it('marks the chosen radius as selected', async () => {
    const user = userEvent.setup();
    renderExplorer(QUERY_URL, [CIVIC]);
    await screen.findByRole('group', {name: 'Search radius'});

    await user.click(screen.getByRole('button', {name: '1 mi'}));

    expect(
      screen.getByRole('button', {name: '1 mi'}).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('hides the mode filter when only one mode is nearby', async () => {
    renderExplorer(QUERY_URL, [CIVIC]);
    await screen.findByRole('button', {name: 'Plan trip from here'});

    expect(
      screen.queryByRole('group', {name: 'Filter by transit mode'}),
    ).toBeNull();
  });

  it('marks the chosen mode as selected', async () => {
    const user = userEvent.setup();
    renderExplorer(QUERY_URL, [CIVIC, CALTRAIN]);
    await screen.findByRole('group', {name: 'Filter by transit mode'});

    await user.click(screen.getByRole('button', {name: 'Subway'}));

    expect(
      screen.getByRole('button', {name: 'Subway'}).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('shows the origin picked from a stop card', async () => {
    const user = userEvent.setup();
    renderExplorer(QUERY_URL, [CIVIC]);

    await user.click(
      await screen.findByRole('button', {name: 'Plan trip from here'}),
    );

    expect(
      screen.getByRole('button', {name: 'Clear origin Civic Center'}),
    ).toBeTruthy();
  });

  it('clears the picked origin', async () => {
    const user = userEvent.setup();
    renderExplorer(QUERY_URL, [CIVIC]);
    await user.click(
      await screen.findByRole('button', {name: 'Plan trip from here'}),
    );

    await user.click(
      screen.getByRole('button', {name: 'Clear origin Civic Center'}),
    );

    expect(
      screen.queryByRole('button', {name: 'Clear origin Civic Center'}),
    ).toBeNull();
  });
});
