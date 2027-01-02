// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the ExploreDirectory island.
 */

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {REGIONS} from '../core/constants.js';
import type {StationsSearchResponse} from '../core/stations-search.js';
import type {ClientSiteIndex, ClientSiteStation} from '../core/types.js';
import type * as clientIndexModule from './client-index.js';
import {loadClientSiteIndex, searchStationsApi} from './client-index.js';
import {ExploreDirectory} from './ExploreDirectory.js';
import {triggerFileDownload} from './file-download.js';
import {VISUAL_SITE_INDEX} from '../../tests/visual/fixtures.js';

vi.mock('./file-download.js', () => ({
  triggerFileDownload: vi.fn(),
}));
vi.mock('./client-index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof clientIndexModule>()),
  loadClientSiteIndex: vi.fn(),
  searchStationsApi: vi.fn(),
}));

const BUSIEST_TEN = [
  'NY Moynihan Train Hall',
  'SF Embarcadero',
  '12th St / Oakland City Center',
  '19th St / Oakland',
  'Daly City',
  'MacArthur',
  'Shin-Osaka',
  'Tokyo',
  'Philadelphia 30th St',
  'SFO International Terminal',
];

/** A valid client-index payload built from the same fixture. */
function makeClientIndex(
  stations: ClientSiteStation[] = VISUAL_SITE_INDEX.stations,
): ClientSiteIndex {
  return {
    generatedAt: VISUAL_SITE_INDEX.generatedAt,
    specVersion: VISUAL_SITE_INDEX.specVersion,
    totalStationCount: stations.length,
    feedMeta: VISUAL_SITE_INDEX.feedMeta,
    regions: {},
    stations,
    featuredTrips: VISUAL_SITE_INDEX.featuredTrips,
  };
}

/** A station only the remote API returns, copied from a real one. */
const REMOTE_ONLY: ClientSiteStation = {
  ...VISUAL_SITE_INDEX.stations[1],
  slug: 'remote-only',
  name: 'Remote Only Station',
};

function makeRemoteResult(
  stations: ClientSiteStation[],
  overrides: Partial<StationsSearchResponse> = {},
): StationsSearchResponse {
  return {
    specVersion: VISUAL_SITE_INDEX.specVersion,
    generatedAt: VISUAL_SITE_INDEX.generatedAt,
    region: null,
    query: '',
    mode: null,
    agency: null,
    total: stations.length,
    limit: stations.length,
    offset: 0,
    hasMore: false,
    nextCursor: null,
    feedMeta: VISUAL_SITE_INDEX.feedMeta ?? {},
    curatedMeta: [],
    stations,
    ...overrides,
  };
}

function renderDirectory() {
  return render(
    <ExploreDirectory index={VISUAL_SITE_INDEX} totalStationCount={18} />,
  );
}

/** Station names in table order (the mobile cards repeat the rows). */
function tableNames(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('link')
    .filter((a) => a.getAttribute('href')?.startsWith('/station/'))
    .map((a) => (a.textContent ?? '').trim());
}

function heading(): string {
  return (
    screen.getByRole('heading', {level: 2, name: /STATIONS/}).textContent ?? ''
  );
}

function groupButton(groupName: string, buttonName: string): HTMLElement {
  return within(screen.getByRole('group', {name: groupName})).getByRole(
    'button',
    {name: buttonName},
  );
}

async function selectRegion(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
): Promise<void> {
  await user.selectOptions(
    screen.getByRole('combobox', {name: 'Filter by region'}),
    value,
  );
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', {
    name: 'Search station name, city, or agency',
  });
}

describe('ExploreDirectory', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/explore');
    vi.mocked(loadClientSiteIndex).mockResolvedValue(makeClientIndex());
    vi.mocked(searchStationsApi).mockResolvedValue(
      makeRemoteResult([REMOTE_ONLY]),
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.mocked(loadClientSiteIndex).mockReset();
    vi.mocked(searchStationsApi).mockReset();
    vi.mocked(triggerFileDownload).mockClear();
  });

  it('shows the ten busiest stations without asking the API', async () => {
    // The hook schedules its requests on timers, so run them all before
    // checking that no request was made.
    vi.useFakeTimers();
    renderDirectory();

    await act(async () => {
      await vi.runAllTimersAsync();
    });

    expect(tableNames()).toEqual(BUSIEST_TEN);
    expect(heading()).toContain('BUSIEST STATIONS (TOP 10 OF 18)');
    expect(searchStationsApi).not.toHaveBeenCalled();
  });

  it('asks the API for the chosen region and shows its stations', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await selectRegion(user, 'bay-area');

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(vi.mocked(searchStationsApi).mock.calls[0][0]).toEqual({
      region: 'bay-area',
      sort: 'trips',
      dir: 'desc',
      limit: 10,
    });
    // A region alone still shows the busiest stations, counted from the API.
    expect(heading()).toContain('BUSIEST STATIONS (TOP 1 OF 1)');
  });

  it('shows the API results for a search', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await user.type(searchBox(), 'mill');

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(heading()).toBe('MATCHING STATIONS (1)');
    expect(searchStationsApi).toHaveBeenLastCalledWith(
      expect.objectContaining({q: 'mill'}),
      expect.anything(),
    );
  });

  it('shows the API results for the A–Z sort, sent as ascending', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Sort stations'}),
      'alpha',
    );

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(searchStationsApi).toHaveBeenLastCalledWith(
      expect.objectContaining({sort: 'alpha', dir: 'asc'}),
      expect.anything(),
    );
  });

  it('shows the API results for the chosen mode', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await user.click(groupButton('Filter by mode', 'Commuter & Rail'));

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(searchStationsApi).toHaveBeenLastCalledWith(
      expect.objectContaining({mode: 'RAIL'}),
      expect.anything(),
    );
  });

  it('loads the next page with its cursor, without repeating stations', async () => {
    const second: ClientSiteStation = {
      ...VISUAL_SITE_INDEX.stations[2],
      slug: 'remote-second',
      name: 'Remote Second Station',
    };
    vi.mocked(searchStationsApi)
      .mockResolvedValueOnce(
        makeRemoteResult([REMOTE_ONLY], {
          total: 3,
          hasMore: true,
          nextCursor: 'cursor-2',
        }),
      )
      .mockResolvedValueOnce(
        // The second page repeats the first station, which must not repeat.
        makeRemoteResult([REMOTE_ONLY, second], {total: 3}),
      );
    const user = userEvent.setup();
    renderDirectory();
    await selectRegion(user, 'bay-area');
    const loadMore = await screen.findByRole('button', {
      name: 'Load +2 more (2 remaining)',
    });

    await user.click(loadMore);

    await waitFor(() =>
      expect(tableNames()).toEqual([
        'Remote Only Station',
        'Remote Second Station',
      ]),
    );
    expect(searchStationsApi).toHaveBeenLastCalledWith(
      expect.objectContaining({cursor: 'cursor-2', limit: 24}),
      expect.anything(),
    );
  });

  it('shows an alert and falls back to local filtering when the API fails', async () => {
    vi.mocked(searchStationsApi).mockResolvedValue(null);
    const user = userEvent.setup();
    renderDirectory();

    await selectRegion(user, 'bay-area');

    expect(await screen.findByRole('alert')).toBeTruthy();
    const names = tableNames();
    expect(names.slice(0, 3)).toEqual([
      'SF Embarcadero',
      '12th St / Oakland City Center',
      '19th St / Oakland',
    ]);
    expect(names).not.toContain('NY Moynihan Train Hall');
  });

  it('recovers with Retry after the API fails', async () => {
    vi.mocked(searchStationsApi)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(makeRemoteResult([REMOTE_ONLY]));
    const user = userEvent.setup();
    renderDirectory();
    await selectRegion(user, 'bay-area');
    const alert = await screen.findByRole('alert');

    await user.click(within(alert).getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows an alert when the client index fails to load', async () => {
    vi.mocked(loadClientSiteIndex).mockResolvedValue(null);

    renderDirectory();

    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('adds stations from the client index to the directory', async () => {
    const busiest: ClientSiteStation = {
      ...VISUAL_SITE_INDEX.stations[0],
      slug: 'busiest-new',
      name: 'Busiest New Station',
      weekdayTrips: 5000,
    };
    vi.mocked(loadClientSiteIndex).mockResolvedValue(
      makeClientIndex([...VISUAL_SITE_INDEX.stations, busiest]),
    );

    renderDirectory();

    await waitFor(() => expect(tableNames()[0]).toBe('Busiest New Station'));
    expect(heading()).toContain('OF 19');
  });

  it('reads region, mode, query, and sort from the URL', async () => {
    window.history.replaceState(
      null,
      '',
      '/explore?region=bay-area&mode=rail&q=mill&sort=alpha',
    );

    renderDirectory();

    // Each parameter has its own visible effect, and all four reach the API.
    expect(
      screen.getByRole('combobox', {name: 'Filter by region'}),
    ).toHaveProperty('value', 'bay-area');
    expect(
      groupButton('Filter by mode', 'Commuter & Rail').getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    expect(searchBox()).toHaveProperty('value', 'mill');
    expect(
      screen.getByRole('combobox', {name: 'Sort stations'}),
    ).toHaveProperty('value', 'alpha');
    await waitFor(() =>
      expect(searchStationsApi).toHaveBeenLastCalledWith(
        expect.objectContaining({
          region: 'bay-area',
          mode: 'RAIL',
          q: 'mill',
          sort: 'alpha',
          dir: 'asc',
        }),
        expect.anything(),
      ),
    );
  });

  it('writes the chosen region to the URL', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await selectRegion(user, 'bay-area');

    expect(window.location.search).toBe('?region=bay-area');
  });

  it('switches single-select region and clears ?region= via All regions', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await selectRegion(user, 'bay-area');
    expect(window.location.search).toBe('?region=bay-area');

    await selectRegion(user, 'japan');
    expect(window.location.search).toBe('?region=japan');

    await selectRegion(user, 'ALL');
    expect(window.location.search).toBe('');
  });

  it('filters by agency, replaces the selection, and clears via All agencies', async () => {
    const user = userEvent.setup();
    renderDirectory();

    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
      'caltrain',
    );

    await waitFor(() => expect(tableNames()).toEqual(['Remote Only Station']));
    expect(searchStationsApi).toHaveBeenLastCalledWith(
      expect.objectContaining({agency: 'caltrain'}),
      expect.anything(),
    );
    expect(window.location.search).toBe('?agency=caltrain');

    // Single-select: picking another agency replaces the first.
    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
      'bart',
    );
    await waitFor(() => expect(window.location.search).toBe('?agency=bart'));

    await user.selectOptions(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
      'ALL',
    );
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('lists all canonical regions inside the Region select', async () => {
    const allRegions = Object.fromEntries(
      REGIONS.map((reg) => [
        reg.id,
        {stationCount: 1, searchFile: `regions/${reg.id}.search.json`},
      ]),
    );
    vi.mocked(loadClientSiteIndex).mockResolvedValue({
      ...makeClientIndex(),
      regions: allRegions,
    });
    renderDirectory();
    await waitFor(() => expect(loadClientSiteIndex).toHaveBeenCalled());

    const regionSelect = screen.getByRole('combobox', {
      name: 'Filter by region',
    });
    for (const reg of REGIONS) {
      expect(
        within(regionSelect).getByRole('option', {name: reg.label}),
      ).toBeTruthy();
    }
  });

  it('removes the sort from the URL when going back to Busiest', async () => {
    const user = userEvent.setup();
    renderDirectory();
    const sort = screen.getByRole('combobox', {name: 'Sort stations'});
    await user.selectOptions(sort, 'alpha');

    await user.selectOptions(sort, 'trips');

    expect(window.location.search).toBe('');
  });

  it('shows the empty state when the API finds nothing', async () => {
    vi.mocked(searchStationsApi).mockResolvedValue(makeRemoteResult([]));
    const user = userEvent.setup();
    renderDirectory();

    await user.type(searchBox(), 'zzz');

    expect(await screen.findByText('No stations match "zzz".')).toBeTruthy();
  });

  it('exports the shown stations as waitgrade-stations.csv', async () => {
    const user = userEvent.setup();
    renderDirectory();
    await waitFor(() => expect(loadClientSiteIndex).toHaveBeenCalled());

    await user.click(screen.getByRole('button', {name: 'CSV'}));

    const [csv, filename, mime] = vi.mocked(triggerFileDownload).mock.calls[0];
    expect(filename).toBe('waitgrade-stations.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
    expect(csv).toContain('NY Moynihan Train Hall');
  });
});
