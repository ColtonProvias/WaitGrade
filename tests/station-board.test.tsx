// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the StationBoard island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type * as exportModule from '../src/core/export.js';
import {triggerFileDownload} from '../src/core/export.js';
import type {
  ClientSiteStation,
  StationDestinationRow,
  StationHubSnapshot,
} from '../src/core/types.js';
import {StationBoard} from '../src/islands/StationBoard.js';
import type * as networkModule from '../src/islands/station-network-search.js';
import {fetchStationBoardSearchMatches} from '../src/islands/station-network-search.js';
import {
  VISUAL_INDEXED_STATION_SLUGS,
  VISUAL_STATIONS,
} from './visual/fixtures.js';

vi.mock('../src/core/export.js', async (importOriginal) => ({
  ...(await importOriginal<typeof exportModule>()),
  triggerFileDownload: vi.fn(),
}));
vi.mock('../src/islands/station-network-search.js', async (importOriginal) => ({
  ...(await importOriginal<typeof networkModule>()),
  fetchStationBoardSearchMatches: vi.fn(),
}));

const MILLBRAE = VISUAL_STATIONS['ussfo-mlbr'];
const BASE_DEST = MILLBRAE.destinations[0];

/**
 * Millbrae with 35 destinations copied from its first real one. They're listed
 * Stop 34 down to Stop 00, with ride times and grades arranged so that every
 * sort order gives a different result.
 */
function makeDestination(k: number): StationDestinationRow {
  const name = `Stop ${String(k).padStart(2, '0')}`;
  const caltrain = k % 2 === 1;
  return {
    ...BASE_DEST,
    destSlug: `stop-${String(k).padStart(2, '0')}`,
    destName: name,
    operator: caltrain ? 'Caltrain' : 'BART',
    operatorSlug: caltrain ? 'caltrain' : 'bart',
    durMin: 10 + ((k * 13) % 35),
    distanceKm: 5 + k,
    wdGrade: k === 7 ? 'A' : 'C',
    weGrade: k === 7 ? 'A' : 'D',
  };
}
const BUSY: StationHubSnapshot = {
  ...MILLBRAE,
  destinations: Array.from({length: 35}, (_, i) => makeDestination(34 - i)),
};

function makeNetworkStation(
  slug: string,
  name: string,
  feeds: string[],
): ClientSiteStation {
  return {
    code: slug,
    slug,
    name,
    city: 'Oakland',
    citySlug: 'oakland',
    location: 'Oakland, CA',
    services: ['BART'],
    modes: ['METRO'],
    destinationCount: 3,
    weekdayTrips: 100,
    weekendTrips: 50,
    feeds,
  };
}

function renderBoard(station: StationHubSnapshot = BUSY) {
  return render(
    <StationBoard
      station={station}
      indexedStationSlugs={VISUAL_INDEXED_STATION_SLUGS}
    />,
  );
}

/** Destination names in the All stops list, in order. */
function listNames(): string[] {
  return [...document.querySelectorAll('.sb-flat-dest')].map(
    (el) => el.textContent ?? '',
  );
}

function liveStatus(): string {
  return document.querySelector('[aria-live="polite"]')?.textContent ?? '';
}

async function showAllStops(user: ReturnType<typeof userEvent.setup>) {
  const view = screen.getByRole('group', {name: 'Destination view mode'});
  await user.click(within(view).getByRole('button', {name: 'All stops'}));
}

describe('StationBoard', () => {
  beforeEach(() => {
    vi.mocked(fetchStationBoardSearchMatches).mockResolvedValue({
      stations: [],
      singleRegionComplete: true,
    });
  });
  afterEach(() => {
    cleanup();
    vi.mocked(fetchStationBoardSearchMatches).mockReset();
    vi.mocked(triggerFileDownload).mockClear();
  });

  it('shows no controls for stations with few destinations and lines', () => {
    renderBoard(MILLBRAE);
    expect(screen.queryByRole('searchbox')).toBeNull();
    cleanup();
    renderBoard(VISUAL_STATIONS['ussjc-snv']);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('starts on the By line view when the station has service lines', () => {
    renderBoard();
    const view = screen.getByRole('group', {name: 'Destination view mode'});
    expect(
      within(view)
        .getByRole('button', {name: 'By line'})
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('shows the first 20 of more than 30 destinations, and all of them on request', async () => {
    const user = userEvent.setup();
    renderBoard();
    await showAllStops(user);
    expect(listNames()).toHaveLength(20);
    expect(liveStatus()).toBe('Showing 20 of 35 reachable destinations.');
    await user.click(
      screen.getByRole('button', {name: /^Show all 35 reachable destinations/}),
    );
    expect(listNames()).toHaveLength(35);
    await user.click(screen.getByRole('button', {name: 'Show top 20'}));
    expect(listNames()).toHaveLength(20);
  });

  it('shows every match while searching, filtering by name', async () => {
    const user = userEvent.setup();
    renderBoard();
    await showAllStops(user);
    const search = screen.getByRole('searchbox', {
      name: 'Filter destinations from Millbrae Transit Center',
    });
    // All 35 match "stop", so without the searching rule they'd collapse to 20.
    await user.type(search, 'stop');
    expect(listNames()).toHaveLength(35);
    await user.clear(search);
    await user.type(search, 'stop 1');
    expect(listNames()).toEqual([
      'Stop 19',
      'Stop 18',
      'Stop 17',
      'Stop 16',
      'Stop 15',
      'Stop 14',
      'Stop 13',
      'Stop 12',
      'Stop 11',
      'Stop 10',
    ]);
  });

  it('sorts by key hubs, shortest ride, name, and best grade', async () => {
    const user = userEvent.setup();
    renderBoard();
    await showAllStops(user);
    const sort = screen.getByRole('combobox', {name: 'Sort destinations'});
    expect(listNames().slice(0, 2)).toEqual(['Stop 34', 'Stop 33']);
    await user.selectOptions(sort, 'duration');
    expect(listNames().slice(0, 2)).toEqual(['Stop 00', 'Stop 27']);
    await user.selectOptions(sort, 'alpha');
    expect(listNames().slice(0, 2)).toEqual(['Stop 00', 'Stop 01']);
    await user.selectOptions(sort, 'grade');
    expect(listNames().slice(0, 2)).toEqual(['Stop 07', 'Stop 00']);
  });

  it('filters by service', async () => {
    const user = userEvent.setup();
    renderBoard();
    await showAllStops(user);
    await user.click(screen.getByRole('button', {name: 'Services'}));
    const options = screen.getByRole('group', {name: 'Services options'});
    await user.click(within(options).getByRole('checkbox', {name: /Caltrain/}));
    expect(listNames()).toHaveLength(17);
    expect(listNames().every((n) => Number(n.slice(5)) % 2 === 1)).toBe(true);
    expect(liveStatus()).toBe('Showing 17 of 17 reachable destinations.');
  });

  it('suggests connected stations from the network search, linking to their trips', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchStationBoardSearchMatches).mockResolvedValue({
      stations: [
        makeNetworkStation('oakland-12th', 'Oakland 12th St', ['bart']),
        makeNetworkStation('oakwood', 'Oakwood', ['mta-subway']),
      ],
      singleRegionComplete: true,
    });
    renderBoard();
    // The suggestions sit above both views; the empty message is the By line view's.
    await user.type(
      screen.getByRole('searchbox', {
        name: 'Filter destinations from Millbrae Transit Center',
      }),
      'oak',
    );
    const suggestion = await screen.findByRole('link', {
      name: /Oakland 12th St/,
    });
    expect(suggestion.getAttribute('href')).toBe(
      '/trip/ussfo-mlbr/oakland-12th',
    );
    expect(screen.queryByRole('link', {name: /Oakwood/})).toBeNull();
    expect(
      screen.getByText(
        'No direct line destination matches "oak" — select a reachable station above.',
      ),
    ).toBeTruthy();
  });

  it('shows an alert when the network search fails, and recovers on Retry', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchStationBoardSearchMatches)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        stations: [
          makeNetworkStation('oakland-12th', 'Oakland 12th St', ['bart']),
        ],
        singleRegionComplete: true,
      });
    renderBoard();
    await user.type(
      screen.getByRole('searchbox', {
        name: 'Filter destinations from Millbrae Transit Center',
      }),
      'oak',
    );
    const alert = await screen.findByRole('alert');
    await user.click(within(alert).getByRole('button', {name: 'Retry'}));
    await screen.findByRole('link', {name: /Oakland 12th St/});
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('exports every sorted destination in the All stops view as a CSV', async () => {
    const user = userEvent.setup();
    renderBoard();
    await showAllStops(user);
    await user.click(screen.getByRole('button', {name: 'CSV'}));
    const [csv, filename, mime] = vi.mocked(triggerFileDownload).mock.calls[0];
    expect(filename).toBe('waitgrade-ussfo-mlbr-destinations.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
    expect(csv).toContain('Stop 34');
    expect(csv).toContain('Stop 00');
  });

  it('shows "No scheduled service" for rows with no weekday or weekend runs', async () => {
    const zeroService: StationDestinationRow = {
      ...BASE_DEST,
      destSlug: 'zero-service',
      destName: 'Zero Service',
      wdGrade: '—',
      weGrade: '—',
      wdHEff: null,
      weHEff: null,
    };
    const weekendOnly: StationDestinationRow = {
      ...zeroService,
      destSlug: 'weekend-only',
      destName: 'Weekend Only',
      weHEff: 12,
    };
    const weekdayOnly: StationDestinationRow = {
      ...zeroService,
      destSlug: 'weekday-only',
      destName: 'Weekday Only',
      wdGrade: 'C',
      wdHEff: 8,
    };
    const user = userEvent.setup();
    renderBoard({
      ...MILLBRAE,
      destinations: [zeroService, weekendOnly, weekdayOnly],
    });
    await showAllStops(user);
    const subs = [...document.querySelectorAll('.sb-flat-sub')].map(
      (el) => el.textContent ?? '',
    );
    expect(subs[0]).toContain('No scheduled service');
    expect(subs[0]).not.toContain('Weekends only');
    expect(subs[0]).not.toContain('every ~0m eff.');
    expect(subs[1]).toContain('Weekends only (every ~12m eff.)');
    expect(subs[2]).toContain('Weekdays only');
  });
});
