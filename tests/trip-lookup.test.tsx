// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the TripLookup island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {ClientSiteIndex} from '../src/core/types.js';
import type * as clientIndexModule from '../src/islands/client-index.js';
import {loadClientSiteIndex} from '../src/islands/client-index.js';
import {TripLookup, type TripLookupProps} from '../src/islands/TripLookup.js';
import {
  VISUAL_LOOKUP_STATIONS,
  VISUAL_LOOKUP_TRIPS,
  VISUAL_SITE_INDEX,
} from './visual/fixtures.js';

vi.mock('../src/islands/client-index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof clientIndexModule>()),
  loadClientSiteIndex: vi.fn(),
  loadGeoIndex: vi.fn(() => Promise.resolve(null)),
  loadGeoPlaces: vi.fn(() => Promise.resolve(null)),
  loadRegionSearchStations: vi.fn(() => Promise.resolve([])),
  searchStationsApi: vi.fn(() => Promise.resolve(null)),
}));

/** A successful client-index load, built from the same fixture. */
function makeClientIndex(): ClientSiteIndex {
  return {
    generatedAt: VISUAL_SITE_INDEX.generatedAt,
    specVersion: VISUAL_SITE_INDEX.specVersion,
    totalStationCount: VISUAL_SITE_INDEX.stations.length,
    feedMeta: VISUAL_SITE_INDEX.feedMeta,
    regions: {},
    stations: VISUAL_SITE_INDEX.stations,
    featuredTrips: VISUAL_SITE_INDEX.featuredTrips,
  };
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
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.mocked(loadClientSiteIndex).mockReset();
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

  it('asks for a destination in the compact form', async () => {
    const navigate = recordNavigation();
    const user = userEvent.setup();
    renderLookup({variant: 'compact', initialOrigin: 'ussfo-embr'});

    await user.click(screen.getByRole('button', {name: 'Go'}));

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

    await user.click(screen.getByRole('button', {name: 'Open'}));

    expect(navigate).toHaveBeenCalledWith('/station/ussfo-daly');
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
