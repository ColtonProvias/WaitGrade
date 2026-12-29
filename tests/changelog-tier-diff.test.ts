import {describe, expect, it} from 'vitest';
import {computeChangelogDiff} from '../scripts/changelog-diff.js';
import type {
  DisplayGrade,
  DistanceTier,
  SiteIndex,
  StationHubSnapshot,
  TierWinner,
} from '../src/core/types.js';

function winner(
  destination: string,
  wdGrade: DisplayGrade,
  wdHEff: number,
  weGrade: DisplayGrade,
  weHEff: number,
): TierWinner {
  return {
    destination,
    route: 'Test Line',
    mode: 'RAIL',
    wdGrade,
    wdHEff,
    weGrade,
    weHEff,
  };
}

function makeHub(opts: {
  urban?: TierWinner | null;
  regional?: TierWinner | null;
}): StationHubSnapshot {
  const destinations: StationHubSnapshot['destinations'] = [];
  const pushDest = (tier: DistanceTier, w: TierWinner | null | undefined) => {
    if (!w) {
      return;
    }
    destinations.push({
      destSlug: `${tier.toLowerCase()}-dest`,
      destName: w.destination,
      distanceKm: tier === 'Urban' ? 5 : 25,
      tier,
      durMin: 20,
      operator: 'Metro',
      operatorSlug: 'metro',
      mode: 'RAIL',
      wdGrade: w.wdGrade,
      wdHEff: w.wdHEff,
      weGrade: w.weGrade,
      weHEff: w.weHEff,
      satHEff: w.weHEff,
      sunHEff: w.weHEff,
      wdCount: 60,
      weCount: 40,
      isPartWeek: false,
    });
  };
  pushDest('Urban', opts.urban);
  pushDest('Regional', opts.regional);

  return {
    code: 'LAX',
    slug: 'uslax-union',
    name: 'Union Station',
    city: 'Los Angeles',
    citySlug: 'los-angeles-ca',
    location: 'Los Angeles, CA',
    services: [{slug: 'metro', name: 'Metro', mode: 'RAIL'}],
    sampleDates: {Metro: '2026-12-09'},
    bestByTier: {
      Urban: opts.urban ?? null,
      Regional: opts.regional ?? null,
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations,
  };
}

function makeIndex(): SiteIndex {
  return {
    specVersion: '0.4',
    generatedAt: '2026-12-09T09:00:00.000Z',
    stations: [
      {
        code: 'LAX',
        slug: 'uslax-union',
        name: 'Union Station',
        city: 'Los Angeles',
        citySlug: 'los-angeles-ca',
        location: 'Los Angeles, CA',
        region: 'los-angeles',
        services: ['Metro'],
        modes: ['RAIL'],
        destinationCount: 2,
        weekdayTrips: 100,
        feeds: ['metro'],
        isFeatured: true,
      },
    ],
    featuredTrips: [],
    feedMeta: {
      metro: {
        name: 'Metro',
        dates: {
          weekday: '2026-12-09',
          saturday: '2026-12-12',
          sunday: '2026-12-13',
        },
        stopCount: 30,
        tripCount: 400,
        region: 'los-angeles',
        mode: 'RAIL',
        agencyName: 'LA Metro',
      },
    },
  };
}

describe('same-tier station diffing (#189)', () => {
  it('diffs the changed Regional tier instead of crossing Urban -> Regional (LAX scenario)', () => {
    const idx = makeIndex();
    const prevHub = makeHub({
      urban: winner('Downtown', 'B', 6, 'C', 9),
      regional: winner('Pasadena', 'B', 12, 'C', 16),
    });
    const nextHub = makeHub({
      urban: winner('Downtown', 'B', 6, 'C', 9),
      regional: winner('Pasadena', 'B', 12, 'B', 13.5),
    });

    const res = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([['uslax-union', prevHub]]),
      nextStations: new Map([['uslax-union', nextHub]]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    expect(res.changelog.days[0].stationChanges).toHaveLength(1);
    expect(res.changelog.days[0].stationChanges[0]).toMatchObject({
      distanceTier: 'Regional',
      period: 'we',
      kind: 'grade-up',
      before: 'C',
      after: 'B',
      prevHEff: 16,
      nextHEff: 13.5,
      deltaHEff: -2.5,
    });
  });

  it('emits only Urban Weekday downgrade when Regional is unchanged', () => {
    const idx = makeIndex();
    const prevHub = makeHub({
      urban: winner('Downtown', 'A', 4, 'C', 9),
      regional: winner('Pasadena', 'B', 12, 'B', 13.5),
    });
    const nextHub = makeHub({
      urban: winner('Downtown', 'C', 9, 'C', 9),
      regional: winner('Pasadena', 'B', 12, 'B', 13.5),
    });

    const res = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([['uslax-union', prevHub]]),
      nextStations: new Map([['uslax-union', nextHub]]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    const changes = res.changelog.days[0].stationChanges;
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      distanceTier: 'Urban',
      period: 'wd',
      kind: 'grade-down',
      before: 'A',
      after: 'C',
      prevHEff: 4,
      nextHEff: 9,
      deltaHEff: 5,
    });
  });

  it('emits zero stationChanges on pure cross-tier replacement with no shared tier', () => {
    const idx = makeIndex();
    const prevHub = makeHub({
      urban: winner('Downtown', 'B', 6, 'C', 9),
    });
    const nextHub = makeHub({
      regional: winner('Pasadena', 'B', 12, 'B', 13.5),
    });

    const res = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([['uslax-union', prevHub]]),
      nextStations: new Map([['uslax-union', nextHub]]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    expect(res.hasNewMaterialEntries).toBe(false);
    expect(res.changelog.days).toHaveLength(0);
  });

  it('preserves incoming event when same-day mergeStationChange crosses distance tiers', () => {
    const idx = makeIndex();
    const run1 = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([
        ['uslax-union', makeHub({urban: winner('Downtown', 'A', 4, 'C', 9)})],
      ]),
      nextStations: new Map([
        ['uslax-union', makeHub({urban: winner('Downtown', 'C', 9, 'C', 9)})],
      ]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T06:00:00.000Z',
    });

    const run2 = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([
        [
          'uslax-union',
          makeHub({regional: winner('Pasadena', 'B', 12, 'C', 16)}),
        ],
      ]),
      nextStations: new Map([
        [
          'uslax-union',
          makeHub({regional: winner('Pasadena', 'C', 18, 'C', 16)}),
        ],
      ]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: run1.changelog,
      nowIso: '2026-12-10T12:00:00.000Z',
    });

    const wdEvent = run2.changelog.days[0].stationChanges.find(
      (s) => s.period === 'wd',
    );
    expect(wdEvent).toMatchObject({
      distanceTier: 'Regional',
      kind: 'grade-down',
      before: 'B',
      after: 'C',
      prevHEff: 12,
      nextHEff: 18,
      deltaHEff: 6,
    });
  });

  it('builds /agency/ and /agencies highlight hrefs for coverage removals (#272)', () => {
    const prevIndex = makeIndex();
    const nextIndex = makeIndex();
    delete nextIndex.feedMeta?.metro;

    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    const agencyHighlight = res.changelog.recentHighlights.find(
      (h) => h.kind === 'agency-removed',
    );
    expect(agencyHighlight?.href).toBe('/agencies');
  });
});
