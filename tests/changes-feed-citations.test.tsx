// @vitest-environment happy-dom
/**
 * @fileoverview Behavior tests for ChangesFeed citation clipboard feedback,
 * effective-spacing delta labels, highlight deduplication, and coverage links.
 */

import {cleanup, render, screen, within} from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {AgencyRegionSummary, ChangelogData} from '../src/core/types.js';
import {
  ChangesFeed,
  type ChangesFeedOption,
} from '../src/islands/ChangesFeed.tsx';

const REGIONS: AgencyRegionSummary[] = [
  {
    id: 'bay-area',
    entityId: 'bay-area',
    label: 'Bay Area',
    country: 'US',
    order: 1,
    feedCount: 2,
    curatedCount: 0,
    stationCount: 10,
  },
];

const FEEDS: ChangesFeedOption[] = [
  {id: 'bart', entityId: 'bart-entity', name: 'BART', region: 'bay-area'},
  {id: 'legacy-bus', name: 'Legacy Bus', region: 'bay-area'},
];

const EMPTY_SUMMARY = {
  upgrades: 0,
  downgrades: 0,
  headwayShifts: 0,
  coverageChanges: 0,
  feedRefreshes: 0,
  feedErrors: 0,
  activeFeedIds: [],
};

function makeChangelog(overrides: Partial<ChangelogData> = {}): ChangelogData {
  return {
    specVersion: SPEC_VERSION,
    schemaVersion: 1,
    lastCheckedAt: '2026-12-28T12:00:00Z',
    lastChangedAt: '2026-12-28T12:00:00Z',
    feedsCheckedCount: 2,
    quietUpdatesCount: 0,
    windowDays: 7,
    summary: {
      ...EMPTY_SUMMARY,
      upgrades: 1,
      downgrades: 1,
      coverageChanges: 3,
      activeFeedIds: ['bart', 'legacy-bus'],
    },
    days: [
      {
        date: '2026-12-28',
        updatedAt: '2026-12-28T12:00:00Z',
        triggers: ['gtfs-refresh'],
        totals: {
          upgrades: 1,
          downgrades: 1,
          headwayShifts: 0,
          corridorChanges: 1,
          stationChanges: 1,
          coverageChanges: 3,
          feedRefreshes: 0,
          feedErrors: 0,
          quietUpdates: 0,
        },
        corridorChanges: [
          {
            id: 'cor-1',
            tier: 1,
            kind: 'grade-up',
            tripKey: 'embarcadero-to-oakland',
            tripSlug: 'embarcadero-to-oakland',
            originName: 'Embarcadero',
            destName: '12th St Oakland',
            distanceTier: 'Urban',
            region: 'bay-area',
            feedIds: ['bart'],
            operators: ['BART'],
            modes: ['RAIL'],
            period: 'wd',
            driverDay: 'weekday',
            before: 'B',
            after: 'A',
            prevHEff: 10.4,
            nextHEff: 5.0,
            deltaHEff: -5.4,
            trigger: 'gtfs-refresh',
            date: '2026-12-28',
          },
        ],
        stationChanges: [
          {
            id: 'stn-1',
            tier: 2,
            kind: 'grade-down',
            code: 'OAK',
            slug: 'oakland-hub',
            name: 'Oakland Hub',
            city: 'Oakland',
            region: 'bay-area',
            feedIds: ['curated'],
            services: ['Curated Benchmark'],
            modes: ['RAIL'],
            period: 'we',
            driverDay: 'saturday',
            before: 'A',
            after: 'B',
            prevHEff: 18.0,
            nextHEff: 24.5,
            deltaHEff: 6.5,
            trigger: 'gtfs-refresh',
            date: '2026-12-28',
          },
        ],
        lineChanges: [
          {
            id: 'cov-line-entity',
            tier: 3,
            kind: 'line-removed',
            feedId: 'bart',
            feedName: 'BART',
            region: 'bay-area',
            routeId: 'red',
            routeShortName: 'Red',
            mode: 'RAIL',
            trigger: 'gtfs-refresh',
            date: '2026-12-28',
          },
          {
            id: 'cov-line-fallback',
            tier: 3,
            kind: 'line-removed',
            feedId: 'legacy-bus',
            feedName: 'Legacy Bus',
            region: 'bay-area',
            routeId: '99',
            routeShortName: '99',
            mode: 'BUS',
            trigger: 'gtfs-refresh',
            date: '2026-12-28',
          },
          {
            id: 'cov-agency-removed',
            tier: 3,
            kind: 'agency-removed',
            feedId: 'gone-feed',
            feedName: 'Gone Transit',
            region: 'bay-area',
            stationCount: 4,
            trigger: 'gtfs-refresh',
            date: '2026-12-28',
          },
        ],
        feedRefreshes: [],
      },
    ],
    recentHighlights: [],
    recentChangedSlugs: {stations: {}, trips: {}},
    ...overrides,
  };
}

function renderFeed(changelog = makeChangelog()) {
  render(<ChangesFeed changelog={changelog} regions={REGIONS} feeds={FEEDS} />);
  return screen.getByRole('table');
}

function setClipboard(value: Pick<Clipboard, 'writeText'> | undefined) {
  Object.defineProperty(navigator, 'clipboard', {value, configurable: true});
}

describe('ChangesFeed citations, labels, and coverage links', () => {
  const protoDesc = Object.getOwnPropertyDescriptor(
    Navigator.prototype,
    'clipboard',
  );
  const ownDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, {status: 404}))),
    );
    window.history.replaceState(null, '', '/changes');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (ownDesc) {
      Object.defineProperty(navigator, 'clipboard', ownDesc);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    if (protoDesc) {
      Object.defineProperty(Navigator.prototype, 'clipboard', protoDesc);
    }
  });

  it('shows Copied ✓ and announces success when writeText resolves', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({writeText});
    const table = renderFeed();

    await user.click(within(table).getAllByRole('button', {name: 'Copy'})[0]);

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(within(table).getByRole('button', {name: 'Copied ✓'})).toBeTruthy();
    expect(
      screen.getByText('Copied changelog citation to clipboard.'),
    ).toBeTruthy();
  });

  it('shows visible error and no Copied ✓ when writeText rejects', async () => {
    const user = userEvent.setup();
    setClipboard({
      writeText: vi.fn().mockRejectedValue(new Error('denied')),
    });
    const table = renderFeed();

    await user.click(within(table).getAllByRole('button', {name: 'Copy'})[0]);

    expect(screen.queryByRole('button', {name: 'Copied ✓'})).toBeNull();
    expect(
      screen.getByText('Copy failed — copy the citation manually.').className,
    ).toBe('changes-copy-error');
  });

  it('shows visible error and no Copied ✓ when clipboard is unavailable', async () => {
    const user = userEvent.setup();
    setClipboard(undefined);
    const table = renderFeed();

    await user.click(within(table).getAllByRole('button', {name: 'Copy'})[0]);

    expect(screen.queryByRole('button', {name: 'Copied ✓'})).toBeNull();
    expect(
      screen.getByText('Copy failed — copy the citation manually.').className,
    ).toBe('changes-copy-error');
  });

  it('formats transitions and deltas as effective spacing with 0 min guard', () => {
    const text = renderFeed().textContent ?? '';
    expect(text).toContain('10 min → 5.0 min (-5.4 min effective)');
    expect(text).toContain('Oakland · 18 min → 25 min (+6.5 min effective)');
    expect(text).not.toContain('avg wait');
    expect(text).not.toContain('-0 min effective');
    cleanup();
    const zeroDelta = makeChangelog();
    zeroDelta.days[0].corridorChanges[0].deltaHEff = -0.04;
    const zeroText = renderFeed(zeroDelta).textContent ?? '';
    expect(zeroText).toContain('10 min → 5.0 min (0 min effective)');
    expect(zeroText).not.toContain('-0 min effective');
  });

  it('does not duplicate delta text on highlights with inline effective delta', () => {
    const quiet = makeChangelog({
      days: [],
      summary: EMPTY_SUMMARY,
      recentHighlights: [
        {
          id: 'hl-cor',
          date: '2026-12-20',
          tier: 1,
          category: 'corridor',
          kind: 'grade-up',
          title: 'Embarcadero → 12th St Oakland',
          subtitle: 'Weekday B → A (10 min → 5.0 min, -5.4 min effective)',
          href: '/trip/embarcadero-to-oakland',
          region: 'bay-area',
          feedIds: ['bart'],
          before: 'B',
          after: 'A',
          deltaHEff: -5.4,
          period: 'wd',
          trigger: 'gtfs-refresh',
        },
        {
          id: 'hl-stn',
          date: '2026-12-19',
          tier: 2,
          category: 'station',
          kind: 'grade-down',
          title: 'Oakland Hub',
          subtitle: 'Oakland · Weekend A → B',
          href: '/station/oakland-hub',
          region: 'bay-area',
          feedIds: ['bart'],
          before: 'A',
          after: 'B',
          deltaHEff: 6.5,
          period: 'we',
          trigger: 'gtfs-refresh',
        },
        {
          id: 'hl-agency-removed',
          date: '2026-12-18',
          tier: 3,
          category: 'coverage',
          kind: 'agency-removed',
          title: 'Gone Transit',
          subtitle: 'Agency feed removed (4 prior stations)',
          href: '/agencies',
          region: 'bay-area',
          feedIds: ['gone-feed'],
          trigger: 'gtfs-refresh',
        },
      ],
    });
    const table = renderFeed(quiet);
    const text = table.textContent ?? '';
    expect(text).toContain(
      'Weekday B → A (10 min → 5.0 min, -5.4 min effective)',
    );
    expect(text).not.toContain('(-5.4 min effective) (-5.4 min effective)');
    expect(text).toContain('Oakland · Weekend A → B (+6.5 min effective)');
    expect(text).not.toContain('avg wait');
    expect(
      within(table).getByRole('link', {name: 'gone-feed'}).getAttribute('href'),
    ).toBe('/agencies');
  });

  it('links coverage removals and curated agencies without dead anchors', () => {
    const table = renderFeed();
    const link = (name: string) =>
      within(table).getByRole('link', {name}).getAttribute('href');

    expect(link('BART Red')).toBe('/agency/bart-entity');
    expect(link('Legacy Bus 99')).toBe('/agency/legacy-bus');
    expect(link('Gone Transit')).toBe('/agencies');
    expect(link('Curated Benchmark')).toBe('/agencies#curated-benchmarks');

    const hrefs = within(table)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href') ?? '');
    expect(hrefs).not.toContain('/agencies#bart');
    expect(hrefs).not.toContain('/agencies#legacy-bus');
    expect(hrefs).not.toContain('/agencies#gone-feed');
  });
});
