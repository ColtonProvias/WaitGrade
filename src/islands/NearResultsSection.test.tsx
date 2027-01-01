// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the NearResultsSection island.
 */

import {cleanup, render, screen} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {createRef} from 'preact';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../core/constants.js';
import type {
  GeoPlaceEntry,
  NearApiResponse,
  NearStopResult,
} from '../core/types.js';
import {
  NearResultsSection,
  type NearResultsSectionProps,
} from './NearResultsSection.js';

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
    lat: 37.78,
    lon: -122.41,
    modes: ['METRO'],
    services: ['BART'],
    feeds: ['bart'],
    wdGrade: 'A',
    weGrade: 'B',
    weekdayTrips: 120,
    distanceM,
  };
}

const CIVIC = makeStop('civic-center', 'Civic Center', 420);
const EMBARCADERO = makeStop('embarcadero', 'Embarcadero', 650);
const MISSION: GeoPlaceEntry = {
  kind: 'neighborhood',
  key: 'mission-district',
  label: 'Mission District',
  region: 'sf',
  lat: 37.76,
  lon: -122.42,
};

function response(stops: NearStopResult[]): NearApiResponse {
  return {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-01T00:00:00Z',
    query: {lat: 37.78, lon: -122.41, radiusM: 800},
    covered: true,
    distanceKind: 'straight-line',
    barrierCaveat: 'Straight-line distance.',
    stops,
    outsideRadiusNearest: [],
  };
}

/** Props for a covered search whose response holds `stops`, all within the radius. */
function results(stops: NearStopResult[]): Partial<NearResultsSectionProps> {
  return {
    queryCoords: {lat: 37.78, lon: -122.41},
    nearResponse: response(stops),
    filteredInRadiusStops: stops,
    closestStop: stops[0] ?? null,
  };
}

function renderSection(props: Partial<NearResultsSectionProps> = {}) {
  const handlers = {
    onApplySelectedPlace: vi.fn(),
    onUseMyLocation: vi.fn(),
    onSetSortBy: vi.fn(),
    onSetModeFilter: vi.fn(),
    onSetRadiusM: vi.fn(),
    onMarkInteracted: vi.fn(),
    onPickOriginStop: vi.fn(),
  };
  render(
    <NearResultsSection
      resultsTopRef={createRef()}
      queryCoords={null}
      unresolvedKind={null}
      uncoveredLabel={null}
      apiError={false}
      apiLoading={false}
      contextCity=""
      cityQuickPlace={null}
      gpsLocating={false}
      nearResponse={null}
      filteredInRadiusStops={[]}
      filteredOutsideStops={[]}
      activeRadiusLabel="0.5 mi"
      radiusM={800}
      modeFilter="ALL"
      sortBy="distance"
      closestStop={null}
      nearWatchlistItem={null}
      emptySubjectLabel="Civic Center"
      destSlug=""
      isGps={false}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe('NearResultsSection', () => {
  afterEach(() => {
    cleanup();
  });

  it('asks for a place before any search', () => {
    renderSection();

    expect(
      screen.getByText(
        'Enter a 5-digit ZIP code, neighborhood, or landmark above, or tap Use my location.',
      ),
    ).toBeTruthy();
  });

  it('names the city in the prompt when it is known', () => {
    renderSection({contextCity: 'San Francisco'});

    expect(
      screen.getByText(
        'Enter a 5-digit ZIP code or neighborhood in San Francisco above, or tap Use my location.',
      ),
    ).toBeTruthy();
  });

  it('searches near the suggested place', async () => {
    const user = userEvent.setup();
    const {onApplySelectedPlace} = renderSection({cityQuickPlace: MISSION});

    await user.click(
      screen.getByRole('button', {name: 'Search near Mission District'}),
    );

    expect(onApplySelectedPlace).toHaveBeenCalledWith(MISSION);
  });

  it('offers location search for a street address', async () => {
    const user = userEvent.setup();
    const {onUseMyLocation} = renderSection({unresolvedKind: 'street-address'});

    await user.click(screen.getByRole('button', {name: 'Use my location'}));

    expect(onUseMyLocation).toHaveBeenCalled();
  });

  it('disables location search while locating', () => {
    renderSection({unresolvedKind: 'street-address', gpsLocating: true});

    expect(
      screen
        .getByRole('button', {name: 'Locating...'})
        .hasAttribute('disabled'),
    ).toBe(true);
  });

  it('explains an unmatched place', () => {
    renderSection({
      unresolvedKind: 'unmatched-place',
      uncoveredLabel: 'Atlantis',
    });

    expect(
      screen.getByText(/match “Atlantis” to a neighborhood, ZIP, or landmark/),
    ).toBeTruthy();
  });

  it('explains an uncovered area', () => {
    renderSection({
      unresolvedKind: 'uncovered-area',
      uncoveredLabel: 'Antarctica',
    });

    expect(
      screen.getByText("WaitGrade doesn't index transit in Antarctica yet."),
    ).toBeTruthy();
  });

  it('summarizes the stops in range', () => {
    renderSection(results([CIVIC, EMBARCADERO]));

    expect(screen.getByText(/^2 stops ≤ 0\.5 mi · Closest:/)).toBeTruthy();
  });

  it('shows a card for each stop in range', () => {
    renderSection(results([CIVIC, EMBARCADERO]));

    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('sorts the stops in range by the chosen order', async () => {
    const user = userEvent.setup();
    const {onSetSortBy, onMarkInteracted} = renderSection(
      results([CIVIC, EMBARCADERO]),
    );

    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Sort nearby stations'}),
      'wd-grade',
    );

    expect(onSetSortBy).toHaveBeenCalledWith('wd-grade');
    expect(onMarkInteracted).toHaveBeenCalled();
  });

  it('says no stations of the filtered mode are in range', () => {
    renderSection({
      ...results([CIVIC, EMBARCADERO]),
      filteredInRadiusStops: [],
      modeFilter: 'METRO',
    });

    expect(screen.getByText('No Subway stations within 0.5 mi.')).toBeTruthy();
  });

  it('shows all stations when the mode filter hides them', async () => {
    const user = userEvent.setup();
    const {onSetModeFilter} = renderSection({
      ...results([CIVIC, EMBARCADERO]),
      filteredInRadiusStops: [],
      modeFilter: 'METRO',
    });

    await user.click(
      screen.getByRole('button', {name: 'Show all 2 nearby stations'}),
    );

    expect(onSetModeFilter).toHaveBeenCalledWith('ALL');
  });

  it('expands the radius to 1 mi when nothing is in range', async () => {
    const user = userEvent.setup();
    const {onSetRadiusM} = renderSection(results([]));

    await user.click(screen.getByRole('button', {name: 'Expand to 1 mi'}));

    expect(onSetRadiusM).toHaveBeenCalledWith(1600);
  });

  it('offers only the 2 mi expansion from a 1 mi radius', () => {
    renderSection({...results([]), radiusM: 1600, activeRadiusLabel: '1 mi'});

    expect(screen.queryByRole('button', {name: 'Expand to 1 mi'})).toBeNull();
    expect(screen.getByRole('button', {name: 'Expand to 2 mi'})).toBeTruthy();
  });

  it('offers no expansion at a 2 mi radius', () => {
    renderSection({...results([]), radiusM: 3200, activeRadiusLabel: '2 mi'});

    expect(
      screen.getByText(
        'No fixed-route stops sit within 2 mi straight-line here.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Expand to 2 mi'})).toBeNull();
  });

  it('lists the closest stations outside the radius', () => {
    renderSection({...results([]), filteredOutsideStops: [EMBARCADERO]});

    expect(screen.getByText('CLOSEST STATIONS OUTSIDE 0.5 MI')).toBeTruthy();
    expect(screen.getByText('Embarcadero')).toBeTruthy();
  });

  it('sorts the stations outside the radius by the chosen order', async () => {
    const user = userEvent.setup();
    const {onSetSortBy} = renderSection({
      ...results([]),
      filteredOutsideStops: [EMBARCADERO],
    });

    await user.selectOptions(
      screen.getByRole('combobox', {
        name: 'Sort closest outside-radius stations',
      }),
      'we-grade',
    );

    expect(onSetSortBy).toHaveBeenCalledWith('we-grade');
  });

  it('shows no prompt while a search is loading', () => {
    renderSection({apiLoading: true});

    expect(screen.queryByText(/Enter a 5-digit ZIP code/)).toBeNull();
  });
});
