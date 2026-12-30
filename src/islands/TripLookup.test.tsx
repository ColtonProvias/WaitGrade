// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the TripLookup island.
 */

import {cleanup, render, screen, waitFor} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  VISUAL_LOOKUP_STATIONS,
  VISUAL_LOOKUP_TRIPS,
  VISUAL_SITE_INDEX,
} from '../../tests/visual/fixtures.js';
import {SPEC_VERSION} from '../core/constants.js';
import type {ClientSiteIndex, GeoPlaceEntry} from '../core/types.js';
import type * as clientIndexModule from './client-index.js';
import {
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  searchStationsApi,
} from './client-index.js';
import {TripLookup, type TripLookupProps} from './TripLookup.js';

vi.mock('./client-index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof clientIndexModule>()),
  loadClientSiteIndex: vi.fn(),
  loadGeoIndex: vi.fn(() => Promise.resolve(null)),
  loadGeoPlaces: vi.fn(() => Promise.resolve(null)),
  loadRegionSearchStations: vi.fn(() => Promise.resolve([])),
  searchStationsApi: vi.fn(() => Promise.resolve(null)),
}));

/** A successful client-index load, built from the same fixture. */
function makeClientIndex(
  overrides: Partial<ClientSiteIndex> = {},
): ClientSiteIndex {
  return {
    generatedAt: VISUAL_SITE_INDEX.generatedAt,
    specVersion: VISUAL_SITE_INDEX.specVersion,
    totalStationCount: VISUAL_SITE_INDEX.stations.length,
    feedMeta: VISUAL_SITE_INDEX.feedMeta,
    regions: {},
    stations: VISUAL_SITE_INDEX.stations,
    featuredTrips: VISUAL_SITE_INDEX.featuredTrips,
    ...overrides,
  };
}

/** Creates a deferred promise for deterministic async loading tests. */
function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return {promise, resolve};
}

function renderLookup(props: Partial<TripLookupProps> = {}) {
  return render(
    <TripLookup
      stations={VISUAL_LOOKUP_STATIONS}
      trips={VISUAL_LOOKUP_TRIPS}
      feedGraph={VISUAL_SITE_INDEX.feedGraph}
      totalStationCount={VISUAL_SITE_INDEX.stations.length}
      variant="hero"
      {...props}
    />,
  );
}

/** Records the URL a submit assigns to window.location.href, instead of navigating. */
function recordNavigation() {
  return vi.spyOn(window.location, 'href', 'set').mockImplementation(() => {});
}

function field(name: 'From station' | 'To station'): HTMLElement {
  return screen.getByRole('combobox', {name});
}

describe('TripLookup', () => {
  beforeEach(() => {
    vi.mocked(loadClientSiteIndex).mockResolvedValue(makeClientIndex());
    vi.mocked(loadGeoIndex).mockResolvedValue(null);
    vi.mocked(loadGeoPlaces).mockResolvedValue(null);
    vi.mocked(loadRegionSearchStations).mockResolvedValue([]);
    vi.mocked(searchStationsApi).mockResolvedValue(null);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.mocked(loadClientSiteIndex).mockReset();
    vi.mocked(loadGeoIndex).mockReset();
    vi.mocked(loadGeoPlaces).mockReset();
    vi.mocked(loadRegionSearchStations).mockReset();
    vi.mocked(searchStationsApi).mockReset();
  });

  it('starts on the Trip tab', () => {
    renderLookup();

    expect(
      screen.getByRole('tab', {name: 'Trip'}).getAttribute('aria-selected'),
    ).toBe('true');
    expect(field('From station')).toBeTruthy();
    expect(field('To station')).toBeTruthy();
  });

  it('offers only destinations reachable from the origin', async () => {
    const user = userEvent.setup();
    renderLookup();
    await user.type(field('From station'), 'Tokyo');
    await user.keyboard('{Enter}');

    await user.click(field('To station'));

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toMatch(/^Shin-Osaka/);
  });

  it('keeps Check disabled until a destination is entered', () => {
    renderLookup({initialOrigin: 'ussfo-embr'});

    expect(screen.getByRole('button', {name: 'Check'})).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('goes to the trip page for a valid pair', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup({initialOrigin: 'ussfo-embr', initialDest: 'ussfo-daly'});

    await user.click(screen.getByRole('button', {name: 'Check'}));

    expect(navigate).toHaveBeenCalledWith('/trip/ussfo-embr/ussfo-daly');
  });

  it('rejects the same station as origin and destination', async () => {
    // A guard for preset stations: choosing the destination's station as the
    // origin clears the destination instead (see the next test).
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup({initialOrigin: 'ussfo-embr', initialDest: 'ussfo-embr'});

    await user.click(screen.getByRole('button', {name: 'Check'}));

    expect(
      await screen.findByText(
        'Origin and destination stations must be different.',
      ),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('clears the destination when its station is chosen as the origin', async () => {
    const user = userEvent.setup();
    renderLookup({initialDest: 'ussfo-daly'});
    await user.type(field('From station'), 'Daly City');

    await user.click(screen.getByRole('option', {name: /^Daly City/}));

    expect(field('To station')).toHaveProperty('value', '');
    expect(screen.getByRole('button', {name: 'Check'})).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('asks for a matching origin when none matches', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup();
    await user.type(field('From station'), 'zzzz');
    await user.type(field('To station'), 'Daly City');

    await user.click(screen.getByRole('button', {name: 'Check'}));

    expect(
      await screen.findByText(
        'Select a matching origin station from the list.',
      ),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('disables compact Go without a destination and alerts on Enter', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup({variant: 'compact', initialOrigin: 'ussfo-embr'});

    const goBtn = screen.getByRole('button', {name: 'Go'});
    expect(goBtn).toHaveProperty('disabled', true);

    await user.click(field('To station'));
    await user.keyboard('{Enter}');

    expect(
      await screen.findByText(
        'Select a destination station to compare a trip.',
      ),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('swaps the origin and destination', async () => {
    const user = userEvent.setup();
    renderLookup({initialOrigin: 'ussfo-embr', initialDest: 'ussfo-daly'});

    await user.click(
      screen.getByRole('button', {name: 'Swap origin and destination'}),
    );

    expect(field('From station')).toHaveProperty('value', 'Daly City');
    expect(field('To station')).toHaveProperty('value', 'SF Embarcadero');
  });

  it('swaps raw typed origin and destination values without selecting options', async () => {
    const user = userEvent.setup();
    renderLookup();
    await user.type(field('From station'), 'custom-origin');
    await user.type(field('To station'), 'custom-dest');

    await user.click(
      screen.getByRole('button', {name: 'Swap origin and destination'}),
    );

    expect(field('From station')).toHaveProperty('value', 'custom-dest');
    expect(field('To station')).toHaveProperty('value', 'custom-origin');
  });

  it('opens a station from the Station or place tab', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup();
    await user.click(screen.getByRole('tab', {name: 'Station or place'}));
    await user.type(
      screen.getByRole('combobox', {
        name: 'Station, neighborhood, ZIP, or landmark',
      }),
      'Daly City',
    );

    const openBtn = screen.getByRole('button', {name: 'Open'});
    expect(openBtn).toHaveProperty('disabled', false);
    await user.click(openBtn);

    expect(navigate).toHaveBeenCalledWith('/station/ussfo-daly');
  });

  it('shows no-match state and keeps Open disabled for unmatched unified query including after blur', async () => {
    const user = userEvent.setup();
    renderLookup();
    await user.click(screen.getByRole('tab', {name: 'Station or place'}));
    const unified = screen.getByRole('combobox', {
      name: 'Station, neighborhood, ZIP, or landmark',
    });

    await user.type(unified, 'zzzzzz');

    await waitFor(() => {
      expect(screen.queryAllByRole('option')).toHaveLength(0);
      expect(
        screen.getAllByText('No matching stations or places found.').length,
      ).toBeGreaterThan(0);
      expect(screen.getByRole('button', {name: 'Open'})).toHaveProperty(
        'disabled',
        true,
      );
    });

    await user.tab();

    expect(screen.getByRole('button', {name: 'Open'})).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('shows searching state in unified combobox while async station search is pending', async () => {
    const pendingSearch = createDeferred<null>();
    vi.mocked(searchStationsApi).mockReturnValue(pendingSearch.promise);
    const user = userEvent.setup();
    renderLookup();
    await user.click(screen.getByRole('tab', {name: 'Station or place'}));
    const unified = screen.getByRole('combobox', {
      name: 'Station, neighborhood, ZIP, or landmark',
    });

    await user.type(unified, 'zzzzzz');

    expect(
      screen.getAllByText('Searching stations and places...').length,
    ).toBeGreaterThan(0);

    pendingSearch.resolve(null);

    await waitFor(() => {
      expect(
        screen.getAllByText('No matching stations or places found.').length,
      ).toBeGreaterThan(0);
    });
  });

  it('navigates immediately when clicking a unified station suggestion', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup();
    await user.click(screen.getByRole('tab', {name: 'Station or place'}));
    const unified = screen.getByRole('combobox', {
      name: 'Station, neighborhood, ZIP, or landmark',
    });
    await user.type(unified, 'Daly City');

    await user.click(screen.getByRole('option', {name: /^Daly City/}));

    expect(navigate).toHaveBeenCalledWith('/station/ussfo-daly');
  });

  it('navigates immediately when clicking a unified place suggestion', async () => {
    const navigate = recordNavigation();
    const missionPlace: GeoPlaceEntry = {
      key: '94110',
      label: '94110 · Mission District',
      kind: 'zip',
      region: 'bay-area',
      lat: 37.75,
      lon: -122.418,
    };
    vi.mocked(loadGeoIndex).mockResolvedValue({
      specVersion: SPEC_VERSION,
      generatedAt: VISUAL_SITE_INDEX.generatedAt,
      regions: {
        'bay-area': {
          bbox: {minLat: 37, maxLat: 38, minLon: -123, maxLon: -121},
          stopCount: 1,
          stopsFile: 'bay-area.stops.json',
          placesFile: 'bay-area.places.json',
        },
      },
      zip3ToRegion: {'941': 'bay-area'},
      fsa1ToRegions: {},
    });
    vi.mocked(loadGeoPlaces).mockResolvedValue([missionPlace]);
    const user = userEvent.setup();
    renderLookup();
    await user.click(screen.getByRole('tab', {name: 'Station or place'}));
    const unified = screen.getByRole('combobox', {
      name: 'Station, neighborhood, ZIP, or landmark',
    });
    await user.type(unified, '94110');

    const placeOption = await screen.findByRole('option', {
      name: /94110 · Mission District/,
    });
    await user.click(placeOption);

    expect(navigate).toHaveBeenCalledWith(
      '/near?lat=37.75&lon=-122.418&label=94110+%C2%B7+Mission+District&region=bay-area&q=94110',
    );
  });

  it('loads region stations for an origin loaded from client-index and shows loading text in To', async () => {
    const pendingRegion = createDeferred<ClientSiteIndex['stations']>();
    const clientOrigin: ClientSiteIndex['stations'][number] = {
      code: 'NEWO',
      slug: 'usbos-new-origin',
      name: 'New Origin Hub',
      city: 'Boston',
      citySlug: 'boston',
      location: 'Boston, MA',
      region: 'boston',
      services: ['MBTA'],
      modes: ['METRO'],
      destinationCount: 1,
      weekdayTrips: 300,
      feeds: ['mbta'],
      aliases: [],
    };
    const loadedDest: ClientSiteIndex['stations'][number] = {
      code: 'NEWD',
      slug: 'usbos-new-dest',
      name: 'New Destination Hub',
      city: 'Cambridge',
      citySlug: 'cambridge',
      location: 'Cambridge, MA',
      region: 'boston',
      services: ['MBTA'],
      modes: ['METRO'],
      destinationCount: 1,
      weekdayTrips: 250,
      feeds: ['mbta'],
      aliases: [],
    };
    vi.mocked(loadClientSiteIndex).mockResolvedValue(
      makeClientIndex({
        stations: [...VISUAL_SITE_INDEX.stations, clientOrigin],
      }),
    );
    vi.mocked(loadRegionSearchStations).mockReturnValue(pendingRegion.promise);

    const user = userEvent.setup();
    renderLookup();
    await user.type(field('From station'), 'New Origin Hub');
    await user.click(await screen.findByRole('option', {name: /^New Origin/}));

    await waitFor(() => {
      expect(loadRegionSearchStations).toHaveBeenCalledWith('boston');
    });

    await user.type(field('To station'), 'New Destination');
    expect(
      screen.getByText('Loading reachable destinations from New Origin Hub...'),
    ).toBeTruthy();

    pendingRegion.resolve([loadedDest]);

    expect(
      await screen.findByRole('option', {name: /^New Destination Hub/}),
    ).toBeTruthy();
  });

  it('shows an alert when the station directory fails to load', async () => {
    vi.mocked(loadClientSiteIndex).mockResolvedValue(null);

    renderLookup();

    expect(
      await screen.findByText(/Unable to load the full station directory/),
    ).toBeTruthy();
  });

  it('requests the station directory again with Retry', async () => {
    vi.mocked(loadClientSiteIndex).mockResolvedValue(null);
    const user = userEvent.setup();
    renderLookup();
    const retry = await screen.findByRole('button', {name: 'Retry'});

    await user.click(retry);

    expect(loadClientSiteIndex).toHaveBeenCalledTimes(2);
  });
});
