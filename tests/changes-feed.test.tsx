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

const NATIONAL_CHANGELOG = withStationChanges([
  stationChange({
    id: 'station:uschi-union:we',
    slug: 'uschi-union',
    name: 'Chicago Union Station',
    city: 'Chicago',
    region: 'national',
    feedIds: ['amtrak'],
    services: ['Amtrak'],
  }),
]);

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

function pressed(buttonName: string, groupName: string): string | null {
  return within(screen.getByRole('group', {name: groupName}))
    .getByRole('button', {name: buttonName})
    .getAttribute('aria-pressed');
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', {
    name: 'Search route, station, or line',
  });
}

function groupButton(groupName: string, buttonName: string): HTMLElement {
  return within(screen.getByRole('group', {name: groupName})).getByRole(
    'button',
    {name: buttonName},
  );
}

function agencySelect(): HTMLElement {
  return screen.getByRole('combobox', {name: 'Filter by agency'});
}

function noop(): void {}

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

  it('keeps the build-time changelog when the live one has the wrong schema version', async () => {
    // The component reads schemaVersion to decide, and the rest of that check
    // runs synchronously, so this resolves once the decision is made.
    let markChecked = noop;
    const schemaChecked = new Promise<void>((resolve) => {
      markChecked = resolve;
    });
    const payload: Record<string, unknown> = {...VISUAL_CHANGELOG, days: []};
    Object.defineProperty(payload, 'schemaVersion', {
      get: () => {
        markChecked();
        return 2;
      },
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(payload),
    });

    renderFeed();
    await act(async () => {
      await schemaChecked;
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/changes', {
      cache: 'no-store',
    });
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('keeps the build-time changelog when the live request fails', async () => {
    const request = Promise.reject(new Error('offline'));
    fetchMock.mockReturnValueOnce(request);

    renderFeed();
    // The component chains then, then, catch onto the request. The same three
    // steps on the same promise settle right after its catch, with no timers.
    await act(async () => {
      await request.then(noop, noop).then(noop).then(noop);
    });

    expect(rows()).toEqual(ALL_ROWS);
  });

  it.each([
    [
      'Upgrades ↑',
      [
        'SF Embarcadero → Daly City',
        'Millbrae Transit Center → SF Embarcadero',
      ],
    ],
    ['Downgrades ↓', ['Millbrae Transit Center']],
    ['Service removals', ['BART Red Express']],
  ])('filters by direction: %s', async (direction, expected) => {
    const user = userEvent.setup();
    renderFeed();

    await user.click(groupButton('Direction', direction));

    expect(rows()).toEqual(expected);
  });

  it.each([
    ['Grade changes', ALL_ROWS.slice(1)],
    ['Service removals', ['BART Red Express']],
  ])('filters by event type: %s', async (type, expected) => {
    const user = userEvent.setup();
    renderFeed();

    await user.click(groupButton('Event type', type));

    expect(rows()).toEqual(expected);
  });

  it('filters by agency, matching any of an event’s feeds', async () => {
    const user = userEvent.setup();
    renderFeed();

    await user.selectOptions(agencySelect(), 'caltrain');

    expect(rows()).toEqual(['Millbrae Transit Center']);
    expect(statusText()).toBe('Showing 1 event across 1 day');
  });

  it('filters by region', async () => {
    const user = userEvent.setup();
    renderFeed(NATIONAL_CHANGELOG);

    await user.click(groupButton('Metro or network', 'US National'));

    expect(rows()).toEqual(['Chicago Union Station']);
  });

  it('scopes the agency list to the chosen region', async () => {
    const user = userEvent.setup();
    renderFeed(NATIONAL_CHANGELOG);

    await user.click(groupButton('Metro or network', 'US National'));

    expect(
      within(agencySelect())
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All agencies (1)', 'Amtrak', 'Curated Benchmarks']);
  });

  it('resets an agency from another region when switching region', async () => {
    const user = userEvent.setup();
    renderFeed(NATIONAL_CHANGELOG);
    await user.click(groupButton('Metro or network', 'US National'));
    await user.selectOptions(agencySelect(), 'amtrak');

    await user.click(groupButton('Metro or network', 'Bay Area'));

    expect(agencySelect()).toHaveProperty('value', 'ALL');
    expect(rows()).toEqual(ALL_ROWS);
  });

  it('search finds a route', async () => {
    const user = userEvent.setup();
    renderFeed();

    await user.type(searchBox(), 'daly');

    expect(rows()).toEqual(['SF Embarcadero → Daly City']);
  });

  it('search finds a station', async () => {
    const user = userEvent.setup();
    renderFeed();

    await user.type(searchBox(), 'caltrain');

    expect(rows()).toEqual(['Millbrae Transit Center']);
  });

  it('restores every change with the clear button', async () => {
    const user = userEvent.setup();
    renderFeed();
    await user.type(searchBox(), 'daly');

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
    expect(agencySelect()).toHaveProperty('value', 'ALL');
    expect(rows()).toEqual(['BART Red Express']);
  });

  it('writes filters to the URL, dropping defaults', async () => {
    const user = userEvent.setup();
    renderFeed();

    await user.click(groupButton('Direction', 'Upgrades ↑'));
    await user.type(searchBox(), 'daly');

    expect(window.location.search).toBe('?dir=up&q=daly');
  });

  it('removes the filters from the URL with Reset filters', async () => {
    const user = userEvent.setup();
    renderFeed();
    await user.click(groupButton('Direction', 'Upgrades ↑'));
    await user.type(searchBox(), 'daly');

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

  it('shows the empty state when nothing matches', async () => {
    const user = userEvent.setup();
    renderFeed();

    await user.type(searchBox(), 'zzz');

    expect(rows()).toEqual([]);
    expect(statusText()).toBe('Showing 0 events across 0 days');
    expect(screen.getByText('No changes matched these filters.')).toBeTruthy();
  });

  it("restores every change with the empty state's Reset filters", async () => {
    const user = userEvent.setup();
    renderFeed();
    await user.type(searchBox(), 'zzz');
    const empty = screen
      .getByText('No changes matched these filters.')
      .closest('.changes-empty');
    if (!(empty instanceof HTMLElement)) {
      throw new Error('no empty state');
    }

    await user.click(
      within(empty).getByRole('button', {name: 'Reset filters'}),
    );

    expect(rows()).toEqual(ALL_ROWS);
  });
});
