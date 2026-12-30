// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the AgenciesDirectory island.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {AgenciesDirectory} from '../src/islands/AgenciesDirectory.js';
import {VISUAL_AGENCIES} from './visual/fixtures.js';

/** Agency names in table order (the mobile list repeats the rows). */
function tableNames(): string[] {
  return within(screen.getByRole('table'))
    .getAllByRole('link')
    .filter((a) => a.getAttribute('href')?.startsWith('/agency/'))
    .map((a) => a.textContent ?? '');
}

function statusText(): string {
  return screen.getByRole('status').textContent ?? '';
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', {name: 'Search agency or region'});
}

function modeButton(name: string): HTMLElement {
  return within(screen.getByRole('group', {name: 'Service mode'})).getByRole(
    'button',
    {name},
  );
}

function stationsSortButton(): HTMLElement {
  return within(screen.getByRole('columnheader', {name: /Stations/})).getByRole(
    'button',
  );
}

describe('AgenciesDirectory', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/agencies');
  });
  afterEach(() => {
    cleanup();
  });

  it('lists agencies by name, with links, and Updated only for active feeds', () => {
    render(
      <AgenciesDirectory data={VISUAL_AGENCIES} activeFeedIds={['caltrain']} />,
    );

    expect(tableNames()).toEqual([
      'Amtrak',
      'BART',
      'Caltrain',
      'NYC Subway',
      'San Francisco Bay Ferry',
    ]);
    expect(statusText()).toBe('5 of 5 agencies');
    const table = screen.getByRole('table');
    expect(
      within(table).getByRole('link', {name: 'BART'}).getAttribute('href'),
    ).toBe('/agency/0000000001001000000000000r');
    const updated = within(table).getAllByRole('link', {name: 'Updated'});
    expect(updated.map((a) => a.getAttribute('href'))).toEqual([
      '/changes?agency=caltrain',
    ]);
  });

  it('search matches a region label', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'nyc metro');

    expect(tableNames()).toEqual(['NYC Subway']);
    expect(statusText()).toBe('1 of 5 agencies');
  });

  it('search matches an agency name', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'peninsula');

    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('filters by service mode', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Rail'));

    expect(tableNames()).toEqual(['Amtrak', 'Caltrain']);
  });

  it('offers only regions that have agencies', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(screen.getByRole('button', {name: 'Region'}));

    const labels = within(screen.getByRole('group', {name: 'Region options'}))
      .getAllByRole('checkbox')
      .map((c) => (c.closest('label')?.textContent ?? '').replace(/\d+$/, ''));
    expect(labels).toEqual(['Bay Area', 'NYC Metro', 'US National']);
  });

  it('filters by the chosen regions', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(screen.getByRole('button', {name: 'Region'}));
    const options = screen.getByRole('group', {name: 'Region options'});

    await user.click(
      within(options).getByRole('checkbox', {name: /NYC Metro/}),
    );
    await user.click(
      within(options).getByRole('checkbox', {name: /US National/}),
    );

    expect(tableNames()).toEqual(['Amtrak', 'NYC Subway']);
    expect(screen.getByRole('button', {name: 'Region (2)'})).toBeTruthy();
  });

  it('shows no Reset button without an active filter', () => {
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
  });

  it('shows the Reset button once a filter is active', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Ferry'));

    expect(screen.getByRole('button', {name: 'Reset'})).toBeTruthy();
  });

  it('restores every agency with Reset', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(modeButton('Ferry'));

    await user.click(screen.getByRole('button', {name: 'Reset'}));

    expect(tableNames()).toHaveLength(5);
    expect(screen.queryByRole('button', {name: 'Reset'})).toBeNull();
  });

  it('shows the empty state when nothing matches', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.type(searchBox(), 'zzz');

    expect(
      screen.getByText('No transit agencies matched these filters.'),
    ).toBeTruthy();
  });

  it("restores the list with the empty state's Reset filters", async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.type(searchBox(), 'zzz');

    await user.click(screen.getByRole('button', {name: 'Reset filters'}));

    expect(tableNames()).toHaveLength(5);
  });

  it('reads its filters from the URL, ignoring regions without agencies or unknown ones', () => {
    window.history.replaceState(
      null,
      '',
      '/agencies?region=bay-area,philadelphia,atlantis&mode=rail&q=cal',
    );

    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    // Each parameter has its own visible effect, so each one is checked.
    expect(searchBox()).toHaveProperty('value', 'cal');
    expect(screen.getByRole('button', {name: 'Region (1)'})).toBeTruthy();
    expect(modeButton('Rail').getAttribute('aria-pressed')).toBe('true');
    expect(tableNames()).toEqual(['Caltrain']);
  });

  it('writes its filters to the URL, dropping defaults', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(modeButton('Rail'));
    await user.type(searchBox(), 'am');

    expect(window.location.search).toBe('?mode=RAIL&q=am');
  });

  it('removes its filters from the URL with Reset', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(modeButton('Rail'));
    await user.type(searchBox(), 'am');

    await user.click(screen.getByRole('button', {name: 'Reset'}));

    expect(window.location.search).toBe('');
  });

  it('sorts by station count, descending on the first click', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);

    await user.click(stationsSortButton());

    expect(tableNames()).toEqual([
      'Amtrak',
      'NYC Subway',
      'BART',
      'Caltrain',
      'San Francisco Bay Ferry',
    ]);
  });

  it('sorts by station count, ascending on the second click', async () => {
    const user = userEvent.setup();
    render(<AgenciesDirectory data={VISUAL_AGENCIES} />);
    await user.click(stationsSortButton());

    await user.click(stationsSortButton());

    expect(tableNames()).toEqual([
      'San Francisco Bay Ferry',
      'Caltrain',
      'BART',
      'NYC Subway',
      'Amtrak',
    ]);
  });

  function makeFreshnessData() {
    const baseFeed = VISUAL_AGENCIES.feeds[0];
    return {
      ...VISUAL_AGENCIES,
      feeds: [
        {
          ...baseFeed,
          id: 'alpha-stale',
          entityId: '00000000010010000000000011',
          name: 'Alpha Stale',
          repDates: {
            weekday: '2026-10-01',
            saturday: '2026-10-03',
            sunday: '2026-10-04',
          },
          calendarEndDate: '2026-12-01',
          health: {checkedAt: '2026-12-10T06:00:00Z', status: 'error' as const},
        },
        {
          ...baseFeed,
          id: 'beta-aging',
          entityId: '00000000010010000000000012',
          name: 'Beta Aging',
          repDates: {
            weekday: '2026-11-15',
            saturday: '2026-11-14',
            sunday: '2026-11-15',
          },
          calendarEndDate: '2027-03-01',
          health: {checkedAt: '2026-11-20T06:00:00Z', status: 'ok' as const},
        },
        {
          ...baseFeed,
          id: 'gamma-fresh',
          entityId: '00000000010010000000000013',
          name: 'Gamma Fresh',
          repDates: {
            weekday: '2026-12-09',
            saturday: '2026-12-12',
            sunday: '2026-12-13',
          },
          calendarEndDate: '2027-03-01',
          health: {checkedAt: '2026-12-10T06:00:00Z', status: 'ok' as const},
        },
      ],
    };
  }

  it('sorts by freshness with Fresh > Aging > Stale on first click', async () => {
    const user = userEvent.setup();
    const nowMs = Date.parse('2026-12-10T12:00:00Z');
    render(
      <AgenciesDirectory data={makeFreshnessData()} initialNowMs={nowMs} />,
    );
    const freshnessSort = within(
      screen.getByRole('columnheader', {name: /Freshness/}),
    ).getByRole('button');

    await user.click(freshnessSort);

    expect(tableNames()).toEqual(['Gamma Fresh', 'Beta Aging', 'Alpha Stale']);
  });

  it('sorts by freshness with Stale < Aging < Fresh on second click', async () => {
    const user = userEvent.setup();
    const nowMs = Date.parse('2026-12-10T12:00:00Z');
    render(
      <AgenciesDirectory data={makeFreshnessData()} initialNowMs={nowMs} />,
    );
    const freshnessSort = within(
      screen.getByRole('columnheader', {name: /Freshness/}),
    ).getByRole('button');
    await user.click(freshnessSort);

    await user.click(freshnessSort);

    expect(tableNames()).toEqual(['Alpha Stale', 'Beta Aging', 'Gamma Fresh']);
  });

  it('includes HSR-only agencies when filtering by Rail', async () => {
    const user = userEvent.setup();
    const baseFeed = VISUAL_AGENCIES.feeds[0];
    const hsrData = {
      ...VISUAL_AGENCIES,
      feeds: [
        ...VISUAL_AGENCIES.feeds,
        {
          ...baseFeed,
          id: 'db-fernverkehr',
          entityId: '00000000010010000000000014',
          name: 'DB Fernverkehr',
          agencyName: 'DB Fernverkehr AG',
          modes: ['HSR' as const],
        },
      ],
    };

    render(<AgenciesDirectory data={hsrData} />);
    await user.click(modeButton('Rail'));

    expect(tableNames()).toContain('DB Fernverkehr');
  });

  it('preserves explicit initialNowMs across mount without overwriting with Date.now()', () => {
    const baseFeed = VISUAL_AGENCIES.feeds[0];
    const pinnedNowMs = Date.parse('2026-12-10T12:00:00Z');
    const pinnedData = {
      ...VISUAL_AGENCIES,
      feeds: [
        {
          ...baseFeed,
          id: 'pinned-feed',
          entityId: '00000000010010000000000015',
          name: 'Pinned Agency',
          calendarEndDate: '2026-12-20',
          health: {checkedAt: '2026-12-10T06:00:00Z', status: 'ok' as const},
        },
      ],
    };

    render(<AgenciesDirectory data={pinnedData} initialNowMs={pinnedNowMs} />);

    const table = screen.getByRole('table');
    expect(within(table).getByText('Aging')).toBeTruthy();
    expect(
      within(table).getByText(/Schedule expires in 10d \(2026-12-20\)/),
    ).toBeTruthy();
  });

  it('renders freshness legend and mobile card metadata, mode pills, and Updated link', () => {
    const pinnedNowMs = Date.parse('2026-12-10T12:00:00Z');
    render(
      <AgenciesDirectory
        data={VISUAL_AGENCIES}
        initialNowMs={pinnedNowMs}
        activeFeedIds={['caltrain']}
      />,
    );

    const legend = screen.getByRole('region', {name: 'Schedule freshness'});
    expect(within(legend).getByText('Fresh')).toBeTruthy();
    expect(within(legend).getByText('Aging')).toBeTruthy();
    expect(within(legend).getByText('Stale')).toBeTruthy();

    const mobileList = document.querySelector('.agd-mobile-only');
    expect(mobileList).toBeTruthy();
    const mobileCards = within(mobileList as HTMLElement);
    expect(
      mobileCards.getByRole('link', {name: 'Updated'}).getAttribute('href'),
    ).toBe('/changes?agency=caltrain');
    expect(
      (mobileList as HTMLElement).querySelectorAll('.agd-mode-list').length,
    ).toBe(5);
    expect(
      (mobileList as HTMLElement).querySelectorAll('.agd-freshness-detail')
        .length,
    ).toBe(5);
  });

  it('reorders mobile cards when changing the mobile sort select', async () => {
    const user = userEvent.setup();
    render(
      <AgenciesDirectory
        data={VISUAL_AGENCIES}
        initialNowMs={Date.parse('2026-12-10T12:00:00Z')}
      />,
    );

    await user.selectOptions(screen.getByLabelText('Sort'), 'stations:desc');

    const mobileList = document.querySelector(
      '.agd-mobile-only',
    ) as HTMLElement;
    const mobileNames = Array.from(
      mobileList.querySelectorAll('.wg-mcard-title > a'),
    ).map((a) => a.textContent ?? '');
    expect(mobileNames).toEqual([
      'Amtrak',
      'NYC Subway',
      'BART',
      'Caltrain',
      'San Francisco Bay Ferry',
    ]);
  });
});
