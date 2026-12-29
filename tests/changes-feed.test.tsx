// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for the ChangesFeed island.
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
import type {ChangelogData, StationChangeEvent} from '../src/core/types.js';
import {
  ChangesFeed,
  type ChangesFeedOption,
} from '../src/islands/ChangesFeed.js';
import {VISUAL_AGENCIES, VISUAL_CHANGELOG} from './visual/fixtures.js';

const FEEDS: ChangesFeedOption[] = VISUAL_AGENCIES.feeds.map((f) => ({
  id: f.id,
  entityId: f.entityId,
  name: f.name,
  region: f.region,
}));

const ALL_ROWS = [
  'BART Red Express',
  'Millbrae Transit Center',
  'SF Embarcadero → Daly City',
  'Millbrae Transit Center → SF Embarcadero',
];

/** A station change derived from the fixture's real one. */
function stationChange(
  overrides: Partial<StationChangeEvent>,
): StationChangeEvent {
  return {...VISUAL_CHANGELOG.days[0].stationChanges[0], ...overrides};
}

/** The fixture with extra station changes on its newest day. */
function withStationChanges(extra: StationChangeEvent[]): ChangelogData {
  const [newest, ...rest] = VISUAL_CHANGELOG.days;
  return {
    ...VISUAL_CHANGELOG,
    days: [
      {...newest, stationChanges: [...newest.stationChanges, ...extra]},
      ...rest,
    ],
  };
}

function renderFeed(changelog: ChangelogData = VISUAL_CHANGELOG) {
  return render(
    <ChangesFeed
      changelog={changelog}
      regions={VISUAL_AGENCIES.regions}
      feeds={FEEDS}
    />,
  );
}

function rows(): string[] {
  return [...document.querySelectorAll('a.chg-entity-link')].map(
    (a) => a.textContent ?? '',
  );
}

function statusText(): string {
  const status = document.querySelector('.changes-status-text');
  return (status?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function pressed(group: string, name: string): string | null {
  return within(screen.getByRole('group', {name}))
    .getByRole('button', {name: group})
    .getAttribute('aria-pressed');
}

describe('ChangesFeed', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.history.replaceState(null, '', '/changes');
    // By default the live changelog is unavailable, keeping the build-time one.
    fetchMock = vi.fn(() => Promise.resolve(new Response('', {status: 503})));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists every change, newest first, with a count', () => {
    renderFeed();
    expect(rows()).toEqual(ALL_ROWS);
    expect(statusText()).toBe('Showing 4 events across 2 days');
  });

  it('replaces the build-time changelog with a valid live one', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({...VISUAL_CHANGELOG, days: [VISUAL_CHANGELOG.days[1]]}),
    );
    renderFeed();
    await waitFor(() =>
      expect(statusText()).toBe('Showing 1 event across 1 day'),
    );
    expect(rows()).toEqual(['Millbrae Transit Center → SF Embarcadero']);
  });

  it('keeps the build-time changelog when the live one is invalid or fails', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({...VISUAL_CHANGELOG, schemaVersion: 2, days: []}),
    );
    renderFeed();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/changes', {
      cache: 'no-store',
    });
    expect(rows()).toEqual(ALL_ROWS);
    cleanup();

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    renderFeed();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('filters by direction', async () => {
    const user = userEvent.setup();
    renderFeed();
    const direction = screen.getByRole('group', {name: 'Direction'});
    await user.click(
      within(direction).getByRole('button', {name: 'Upgrades ↑'}),
    );
    expect(rows()).toEqual([
      'SF Embarcadero → Daly City',
      'Millbrae Transit Center → SF Embarcadero',
    ]);
    await user.click(
      within(direction).getByRole('button', {name: 'Downgrades ↓'}),
    );
    expect(rows()).toEqual(['Millbrae Transit Center']);
    await user.click(
      within(direction).getByRole('button', {name: 'Service removals'}),
    );
    expect(rows()).toEqual(['BART Red Express']);
  });

  it('filters by event type', async () => {
    const user = userEvent.setup();
    renderFeed();
    const type = screen.getByRole('group', {name: 'Event type'});
    await user.click(within(type).getByRole('button', {name: 'Grade changes'}));
    expect(rows()).toEqual(ALL_ROWS.slice(1));
    await user.click(
      within(type).getByRole('button', {name: 'Service removals'}),
    );
    expect(rows()).toEqual(['BART Red Express']);
  });

  it('filters by agency, matching any of an event’s feeds', async () => {
    const user = userEvent.setup();
    renderFeed();
    const agency = screen.getByRole('combobox', {name: 'Filter by agency'});
    await user.selectOptions(agency, 'caltrain');
    expect(rows()).toEqual(['Millbrae Transit Center']);
    expect(statusText()).toBe('Showing 1 event across 1 day');
  });

  it('filters by region, scoping the agency list and resetting an agency from another region', async () => {
    const user = userEvent.setup();
    renderFeed(
      withStationChanges([
        stationChange({
          id: 'station:uschi-union:we',
          slug: 'uschi-union',
          name: 'Chicago Union Station',
          city: 'Chicago',
          region: 'national',
          feedIds: ['amtrak'],
          services: ['Amtrak'],
        }),
      ]),
    );
    const regions = screen.getByRole('group', {name: 'Metro or network'});
    await user.click(
      within(regions).getByRole('button', {name: 'US National'}),
    );
    expect(rows()).toEqual(['Chicago Union Station']);
    const agency = screen.getByRole('combobox', {name: 'Filter by agency'});
    expect(
      within(agency)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All agencies (1)', 'Amtrak', 'Curated Benchmarks']);

    await user.selectOptions(agency, 'amtrak');
    await user.click(within(regions).getByRole('button', {name: 'Bay Area'}));
    expect(agency).toHaveProperty('value', 'ALL');
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('searches routes and stations, and clears the search', async () => {
    const user = userEvent.setup();
    renderFeed();
    const search = screen.getByRole('searchbox', {
      name: 'Search route, station, or line',
    });
    await user.type(search, 'daly');
    expect(rows()).toEqual(['SF Embarcadero → Daly City']);
    await user.clear(search);
    await user.type(search, 'caltrain');
    expect(rows()).toEqual(['Millbrae Transit Center']);
    await user.click(
      screen.getByRole('button', {name: 'Clear changelog search'}),
    );
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('reads filters from the URL, accepting the coverage aliases and ignoring unknown values', () => {
    window.history.replaceState(
      null,
      '',
      '/changes?dir=coverage&type=coverage&region=atlantis&agency=unknown',
    );
    renderFeed();
    expect(pressed('Service removals', 'Direction')).toBe('true');
    expect(pressed('Service removals', 'Event type')).toBe('true');
    expect(pressed('All metros', 'Metro or network')).toBe('true');
    expect(
      screen.getByRole('combobox', {name: 'Filter by agency'}),
    ).toHaveProperty('value', 'ALL');
    expect(rows()).toEqual(['BART Red Express']);
  });

  it('writes filters to the URL, dropping defaults', async () => {
    const user = userEvent.setup();
    renderFeed();
    const direction = screen.getByRole('group', {name: 'Direction'});
    await user.click(
      within(direction).getByRole('button', {name: 'Upgrades ↑'}),
    );
    await user.type(
      screen.getByRole('searchbox', {name: 'Search route, station, or line'}),
      'daly',
    );
    expect(window.location.search).toBe('?dir=up&q=daly');
    await user.click(screen.getByRole('button', {name: 'Reset filters'}));
    expect(window.location.search).toBe('');
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('drops legacy change kinds, including a day with nothing else', () => {
    const legacy = stationChange({
      id: 'station:legacy:we',
      name: 'Legacy Headway Stop',
      kind: 'headway-up' as StationChangeEvent['kind'],
    });
    const changelog = withStationChanges([legacy]);
    renderFeed({
      ...changelog,
      days: [
        ...changelog.days,
        {
          ...VISUAL_CHANGELOG.days[1],
          date: '2026-06-11',
          corridorChanges: [],
          stationChanges: [{...legacy, id: 'station:legacy-only:we'}],
          lineChanges: [],
        },
      ],
    });
    expect(rows()).toEqual(ALL_ROWS);
    expect(statusText()).toBe('Showing 4 events across 2 days');
  });

  it('shows the empty state when nothing matches, with its own reset', async () => {
    const user = userEvent.setup();
    renderFeed();
    await user.type(
      screen.getByRole('searchbox', {name: 'Search route, station, or line'}),
      'zzz',
    );
    expect(rows()).toEqual([]);
    expect(statusText()).toBe('Showing 0 events across 0 days');
    const empty = screen
      .getByText('No changes matched these filters.')
      .closest('.changes-empty') as HTMLElement;
    await user.click(
      within(empty).getByRole('button', {name: 'Reset filters'}),
    );
    expect(rows()).toEqual(ALL_ROWS);
  });
});
