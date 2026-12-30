import {SPEC_VERSION} from '../src/core/constants.js';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {buildChangesCsv} from '../src/core/export.js';
import type {
  ChangelogData,
  DisplayGrade,
  DistanceTier,
  FeedRoutesMap,
  GradeLetter,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {
  CHANGELOG_MAX_BYTES,
  computeChangelogDiff,
  createEmptyChangelog,
  detectChangelogTrigger,
  diffSnapshotDirs,
  ensureBaselineChangelog,
  MAX_CORRIDOR_CHANGES_PER_DAY,
  MAX_LINE_CHANGES_PER_DAY,
  MAX_RECENT_HIGHLIGHTS,
  MAX_STATION_CHANGES_PER_DAY,
} from './changelog-diff.js';
import {
  CHANGES_XML_MAX_BYTES,
  escapeXml,
  renderChangelogAtomXml,
  writeChangelogAtomXml,
} from './changelog-rss.js';
import type {FeedStateEntry, FeedStateFile} from './feed-state.js';

function makeFeedStateEntry(
  overrides: Partial<FeedStateEntry> & {zipSha256: string},
): FeedStateEntry {
  return {
    bytes: 1000,
    checkedAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    status: 'ok',
    consecutiveFailures: 0,
    ...overrides,
  };
}

function makeDayMetrics(opts: {
  hEff: number | null;
  grade: DisplayGrade;
  is247?: boolean;
  departures?: number[];
  maxGap?: number | null;
}) {
  const letter: GradeLetter =
    opts.grade === '—' ? 'F' : (opts.grade as GradeLetter);
  return {
    countRaw: opts.hEff === null ? 0 : 40,
    countActive: opts.hEff === null ? 0 : 40,
    tFastMin: opts.hEff === null ? 0 : 25,
    wMin: opts.hEff === null ? 0 : 1050,
    mMin: opts.hEff === null ? 0 : 390,
    hEff: opts.hEff,
    sumSqMin2: null,
    grade: letter,
    displayGrade: opts.grade,
    is247: Boolean(opts.is247),
    maxRawGapMin: opts.maxGap ?? (opts.hEff === null ? 0 : 45),
    excisedWindow: opts.hEff === null ? null : ([0, 300] as [number, number]),
    minDurMin: opts.hEff === null ? null : 25,
    medianDurMin: opts.hEff === null ? null : 28,
    directKept: opts.hEff === null ? 0 : 40,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440:
      opts.departures ??
      (opts.hEff === null ? [] : [420, 480, 600, 720, 1020, 1180, 1260]),
  };
}

function makeTrip(opts: {
  originSlug?: string;
  originCode?: string;
  originName?: string;
  destSlug?: string;
  destCode?: string;
  destName?: string;
  tier?: DistanceTier;
  wdGrade?: DisplayGrade;
  wdHEff?: number | null;
  weGrade?: DisplayGrade;
  is247Weekday?: boolean;
  is247Weekend?: boolean;
  satHEff?: number | null;
  sunHEff?: number | null;
  weHEff?: number | null;
  feedIds?: string[];
  operators?: string[];
  wdDate?: string;
  satDate?: string;
  sunDate?: string;
}): TripSnapshot {
  const wdGrade = opts.wdGrade ?? 'B';
  const wdHEff = opts.wdHEff !== undefined ? opts.wdHEff : 12.0;
  const weGrade = opts.weGrade ?? 'C';
  const satHEff = opts.satHEff !== undefined ? opts.satHEff : 20.0;
  const sunHEff = opts.sunHEff !== undefined ? opts.sunHEff : 24.0;
  const weHEff =
    opts.weHEff !== undefined
      ? opts.weHEff
      : satHEff === null && sunHEff === null
        ? null
        : Math.max(satHEff ?? 0, sunHEff ?? 0);

  const summary = {
    weekdayGrade: wdGrade,
    weekdayHEff: wdHEff,
    weekendGrade: weGrade,
    weekendHEff: weHEff,
    directWeekdayGrade: wdGrade,
    directWeekdayHEff: wdHEff,
    directWeekendGrade: weGrade,
    directWeekendHEff: weHEff,
    is247Weekday: Boolean(opts.is247Weekday),
    is247Weekend: Boolean(opts.is247Weekend),
    condenseDaily: true,
  };

  return {
    originCode: opts.originCode ?? 'EMBR',
    originSlug: opts.originSlug ?? 'ussfo-embr',
    originName: opts.originName ?? 'Embarcadero',
    destCode: opts.destCode ?? '12TH',
    destSlug: opts.destSlug ?? 'usoak-12th',
    destName: opts.destName ?? '12th St Oakland',
    distanceKm: 13.5,
    distanceSource: '1.2x_haversine',
    tier: opts.tier ?? 'Urban',
    operators: opts.operators ?? ['BART'],
    modes: ['METRO'],
    feedIds: opts.feedIds ?? ['bart'],
    fastestDurMin: 12,
    medianDurMin: 13,
    combined: {
      slug: 'combined',
      name: (opts.operators ?? ['BART']).join(' & '),
      tagline: 'Rail corridor',
      summary,
      weekday: makeDayMetrics({hEff: wdHEff, grade: wdGrade}),
      saturday: makeDayMetrics({hEff: satHEff, grade: weGrade}),
      sunday: makeDayMetrics({hEff: sunHEff, grade: weGrade}),
    },
    tiers: [],
    directOnlySummary: summary,
    dates: {
      weekday: opts.wdDate ?? '2026-12-09',
      saturday: opts.satDate ?? '2026-12-12',
      sunday: opts.sunDate ?? '2026-12-13',
    },
    source: 'GTFS',
  };
}

function makeStationHub(opts: {
  code?: string;
  slug?: string;
  name?: string;
  wdGrade?: DisplayGrade;
  wdHEff?: number | null;
  weGrade?: DisplayGrade;
  weHEff?: number | null;
  satHEff?: number | null;
  sunHEff?: number | null;
}): StationHubSnapshot {
  const wdGrade = opts.wdGrade ?? 'B';
  const wdHEff = opts.wdHEff !== undefined ? opts.wdHEff : 14.0;
  const weGrade = opts.weGrade ?? 'C';
  const weHEff = opts.weHEff !== undefined ? opts.weHEff : 24.0;
  return {
    code: opts.code ?? 'CTB',
    slug: opts.slug ?? 'usbrl-ctburlingame',
    name: opts.name ?? 'Burlingame',
    city: 'Burlingame',
    citySlug: 'burlingame-ca',
    location: 'Burlingame, CA',
    services: [{slug: 'caltrain', name: 'Caltrain', mode: 'RAIL'}],
    sampleDates: {Caltrain: '2026-12-09'},
    bestByTier: {
      Urban: null,
      Regional: {
        destination: 'San Francisco',
        route: 'Caltrain Local',
        mode: 'RAIL',
        wdGrade,
        wdHEff,
        weGrade,
        weHEff,
      },
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations: [
      {
        destSlug: 'ussfo-sf',
        destName: 'San Francisco',
        distanceKm: 25,
        tier: 'Regional',
        durMin: 30,
        operator: 'Caltrain',
        operatorSlug: 'caltrain',
        mode: 'RAIL',
        wdGrade,
        wdHEff,
        weGrade,
        weHEff,
        satHEff: opts.satHEff ?? 22,
        sunHEff: opts.sunHEff ?? weHEff,
        wdCount: 60,
        weCount: 30,
        isPartWeek: false,
      },
    ],
  };
}

function makeBaseIndex(opts?: {
  wdDate?: string;
  satDate?: string;
  sunDate?: string;
  tripCount?: number;
}): SiteIndex {
  const wdDate = opts?.wdDate ?? '2026-12-09';
  const satDate = opts?.satDate ?? '2026-12-12';
  const sunDate = opts?.sunDate ?? '2026-12-13';
  return {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-09T09:00:00.000Z',
    stations: [
      {
        code: 'EMBR',
        slug: 'ussfo-embr',
        name: 'Embarcadero',
        city: 'San Francisco',
        citySlug: 'ussfo',
        location: 'San Francisco, CA',
        region: 'bay-area',
        services: ['BART'],
        modes: ['METRO'],
        destinationCount: 2,
        weekdayTrips: 120,
        feeds: ['bart'],
        isFeatured: true,
      },
      {
        code: '12TH',
        slug: 'usoak-12th',
        name: '12th St Oakland',
        city: 'Oakland',
        citySlug: 'usoak',
        location: 'Oakland, CA',
        region: 'bay-area',
        services: ['BART'],
        modes: ['METRO'],
        destinationCount: 2,
        weekdayTrips: 120,
        feeds: ['bart'],
        isFeatured: true,
      },
      {
        code: 'CTB',
        slug: 'usbrl-ctburlingame',
        name: 'Burlingame',
        city: 'Burlingame',
        citySlug: 'burlingame-ca',
        location: 'Burlingame, CA',
        region: 'bay-area',
        services: ['Caltrain'],
        modes: ['RAIL'],
        destinationCount: 1,
        weekdayTrips: 60,
        feeds: ['caltrain'],
        isFeatured: true,
      },
    ],
    featuredTrips: [
      {
        tripSlug: 'ussfo-embr/usoak-12th',
        originCode: 'EMBR',
        originSlug: 'ussfo-embr',
        originName: 'Embarcadero',
        destCode: '12TH',
        destSlug: 'usoak-12th',
        destName: '12th St Oakland',
        distanceKm: 13.5,
        fastestDurMin: 12,
        tier: 'Urban',
        region: 'bay-area',
        wdGrade: 'B',
        weGrade: 'C',
        operators: ['BART'],
        hasTiers: false,
      },
    ],
    feedMeta: {
      bart: {
        name: 'BART',
        dates: {weekday: wdDate, saturday: satDate, sunday: sunDate},
        stopCount: 50,
        tripCount: opts?.tripCount ?? 1000,
        region: 'bay-area',
        mode: 'METRO',
        agencyName: 'Bay Area Rapid Transit',
      },
      caltrain: {
        name: 'Caltrain',
        dates: {weekday: wdDate, saturday: satDate, sunday: sunDate},
        stopCount: 30,
        tripCount: 244,
        region: 'bay-area',
        mode: 'RAIL',
        agencyName: 'Caltrain',
      },
    },
    curatedMeta: [
      {
        id: 'tokaido-shinkansen',
        datasetName: 'Tokaido Shinkansen',
        region: 'japan',
        stationCount: 17,
        tripCount: 30,
        timetableEdition: '2026-03',
      },
    ],
  };
}

describe('changelog diff engine, XML feed, and CSV export', () => {
  it('classifies Tier 1 grade upgrades and downgrades across A–F, 24/7, and —', () => {
    const prevIndex = makeBaseIndex({
      wdDate: '2026-12-02',
      satDate: '2026-12-05',
      sunDate: '2026-12-06',
    });
    const nextIndex = makeBaseIndex({
      wdDate: '2026-12-09',
      satDate: '2026-12-12',
      sunDate: '2026-12-13',
    });

    const tripKey = 'ussfo-embr__usoak-12th';
    const prevTrips = new Map<string, TripSnapshot>([
      [
        tripKey,
        makeTrip({
          wdGrade: 'A',
          wdHEff: 7.5,
          weGrade: '—',
          satHEff: null,
          sunHEff: null,
          wdDate: '2026-12-02',
          satDate: '2026-12-05',
          sunDate: '2026-12-06',
        }),
      ],
    ]);
    const nextTrips = new Map<string, TripSnapshot>([
      [
        tripKey,
        makeTrip({
          wdGrade: 'A',
          is247Weekday: true,
          wdHEff: 6.5,
          weGrade: 'D',
          satHEff: 22.0,
          sunHEff: 34.0,
          wdDate: '2026-12-09',
          satDate: '2026-12-12',
          sunDate: '2026-12-13',
        }),
      ],
    ]);

    const prevStations = new Map<string, StationHubSnapshot>([
      [
        'usbrl-ctburlingame',
        makeStationHub({wdGrade: 'B', wdHEff: 14, weGrade: 'C', weHEff: 24}),
      ],
    ]);
    const nextStations = new Map<string, StationHubSnapshot>([
      [
        'usbrl-ctburlingame',
        makeStationHub({wdGrade: 'C', wdHEff: 19, weGrade: '—', weHEff: null}),
      ],
    ]);

    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips,
      nextTrips,
      prevStations,
      nextStations,
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    expect(res.hasNewMaterialEntries).toBe(true);
    expect(res.changelog.days).toHaveLength(1);
    const day = res.changelog.days[0];
    expect(day.date).toBe('2026-12-10');
    expect(day.corridorChanges).toHaveLength(2);

    const wdCorridor = day.corridorChanges.find((c) => c.period === 'wd');
    expect(wdCorridor).toMatchObject({
      tier: 1,
      kind: 'grade-up',
      before: 'A',
      after: 'A',
      prevHEff: 7.5,
      nextHEff: 6.5,
      deltaHEff: -1,
      driverDay: 'weekday',
      prevDate: '2026-12-02',
      nextDate: '2026-12-09',
    });

    const weCorridor = day.corridorChanges.find((c) => c.period === 'we');
    expect(weCorridor).toMatchObject({
      tier: 1,
      kind: 'grade-up',
      before: '—',
      after: 'D',
      driverDay: 'sunday',
      prevDate: '2026-12-06',
      nextDate: '2026-12-13',
    });

    expect(day.stationChanges).toHaveLength(2);
    const wdStation = day.stationChanges.find((s) => s.period === 'wd');
    const weStation = day.stationChanges.find((s) => s.period === 'we');
    expect(wdStation).toMatchObject({
      tier: 1,
      kind: 'grade-down',
      before: 'B',
      after: 'C',
      prevDate: '2026-12-02',
      nextDate: '2026-12-09',
    });
    expect(weStation).toMatchObject({
      tier: 1,
      kind: 'grade-down',
      before: 'C',
      after: '—',
      driverDay: 'sunday',
    });
    expect(
      res.changelog.recentChangedSlugs.stations['usbrl-ctburlingame'],
    ).toEqual({
      dir: 'down',
      date: '2026-12-10',
    });
    expect(res.changelog.recentChangedSlugs.trips[tripKey]).toEqual({
      dir: 'up',
      date: '2026-12-10',
    });
  });

  it('suppresses same-grade headway shifts and emits grade changes including F <-> —', () => {
    const prevIndex = makeBaseIndex();
    const nextIndex = makeBaseIndex();

    const sameGradeKey = 'usoak-12th__ussfo-embr';
    const dropToDashKey = 'usbrl-ctburlingame__ussfo-embr';

    const prevTrips = new Map<string, TripSnapshot>([
      [
        sameGradeKey,
        makeTrip({
          originSlug: 'usoak-12th',
          destSlug: 'ussfo-embr',
          tier: 'Urban',
          wdGrade: 'B',
          wdHEff: 12.0,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      ],
      [
        dropToDashKey,
        makeTrip({
          originSlug: 'usbrl-ctburlingame',
          destSlug: 'ussfo-embr',
          tier: 'Regional',
          wdGrade: 'F',
          wdHEff: 45.0,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      ],
    ]);

    const nextTrips = new Map<string, TripSnapshot>([
      // -4.5m shift without crossing letter boundary: must NOT emit event
      [
        sameGradeKey,
        makeTrip({
          originSlug: 'usoak-12th',
          destSlug: 'ussfo-embr',
          tier: 'Urban',
          wdGrade: 'B',
          wdHEff: 7.5,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      ],
      // F -> — grade drop: must emit grade-down
      [
        dropToDashKey,
        makeTrip({
          originSlug: 'usbrl-ctburlingame',
          destSlug: 'ussfo-embr',
          tier: 'Regional',
          wdGrade: '—',
          wdHEff: null,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      ],
    ]);

    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips,
      nextTrips,
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    const corridors = res.changelog.days[0].corridorChanges;
    expect(corridors).toHaveLength(1);
    expect(corridors[0]).toMatchObject({
      tripKey: dropToDashKey,
      kind: 'grade-down',
      before: 'F',
      after: '—',
    });
    expect(res.changelog.summary.headwayShifts).toBe(0);
  });

  it('tracks agency and line removals via feed-routes.json while suppressing additions and ignoring route_id churn', () => {
    const prevIndex = makeBaseIndex();
    const nextIndex = makeBaseIndex();

    // Rename slug for existing code EMBR and add/remove station: no station-added/removed emitted
    nextIndex.stations[0] = {
      ...nextIndex.stations[0],
      slug: 'ussfo-embarcadero-new',
    };
    nextIndex.stations.push({
      code: 'MLBR',
      slug: 'ussfo-mlbr',
      name: 'Millbrae',
      city: 'Millbrae',
      citySlug: 'millbrae-ca',
      location: 'Millbrae, CA',
      region: 'bay-area',
      services: ['BART', 'Caltrain'],
      modes: ['METRO', 'RAIL'],
      destinationCount: 5,
      weekdayTrips: 200,
      feeds: ['bart', 'caltrain'],
      isFeatured: true,
    });
    if (nextIndex.feedMeta) {
      delete nextIndex.feedMeta.caltrain;
      nextIndex.feedMeta.muni = {
        name: 'SF Muni',
        dates: {
          weekday: '2026-12-09',
          saturday: '2026-12-12',
          sunday: '2026-12-13',
        },
        stopCount: 120,
        tripCount: 4000,
        region: 'bay-area',
        mode: 'LRT',
        agencyName: 'SFMTA',
      };
    }

    const prevFeedRoutes: FeedRoutesMap = {
      bart: [
        {id: 'RED-OLD-PICK', shortName: 'Red', mode: 'METRO', wdTrips: 120},
        {id: 'BLUE-1', shortName: 'Blue', mode: 'METRO', wdTrips: 100},
        {id: 'LEGACY-ONLY', shortName: 'Purple', mode: 'METRO', wdTrips: 40},
      ],
    };
    const nextFeedRoutes: FeedRoutesMap = {
      bart: [
        // Schedule-pick ID rename only: must NOT emit removal
        {id: 'RED-NEW-PICK', shortName: 'Red', mode: 'METRO', wdTrips: 120},
        {id: 'BLUE-1', shortName: 'Blue', mode: 'METRO', wdTrips: 100},
        {id: 'OAK-AIR', shortName: 'Beige', mode: 'RAIL', wdTrips: 90},
      ],
    };

    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes,
      nextFeedRoutes,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    const day = res.changelog.days[0];
    expect(day.stationChanges).toHaveLength(0);
    expect(
      day.lineChanges.map((l) => `${l.kind}:${l.routeShortName ?? l.feedId}`),
    ).toEqual(['agency-removed:caltrain', 'line-removed:Purple']);

    // Missing prevFeedRoutes (migration safety): no line-removed rows emitted
    const missingBaselineRes = computeChangelogDiff({
      prevIndex: makeBaseIndex(),
      nextIndex: makeBaseIndex(),
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    expect(missingBaselineRes.hasNewMaterialEntries).toBe(false);
    expect(missingBaselineRes.changelog.days).toHaveLength(0);
  });

  it('omits Tier 4 feed refreshes, errors, curated edition bumps, and quiet archive logs', () => {
    const prevIndex = makeBaseIndex({tripCount: 1000});
    const prevState: FeedStateFile = {
      specVersion: SPEC_VERSION,
      feeds: {
        bart: makeFeedStateEntry({
          zipSha256: 'sha-old',
          consecutiveFailures: 0,
        }),
        caltrain: makeFeedStateEntry({
          zipSha256: 'ct-1',
          consecutiveFailures: 1,
        }),
      },
    };

    const nextIndexTier4 = makeBaseIndex({
      wdDate: '2026-12-11',
      satDate: '2026-12-12',
      sunDate: '2026-12-13',
      tripCount: 1030,
    });
    if (nextIndexTier4.curatedMeta?.[0]) {
      nextIndexTier4.curatedMeta[0].timetableEdition = '2026-04';
    }
    const res = computeChangelogDiff({
      prevIndex,
      nextIndex: nextIndexTier4,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: createEmptyChangelog({
        nowIso: '2026-12-09T09:00:00.000Z',
        feedsCheckedCount: 2,
      }),
      prevFeedState: prevState,
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {
          bart: makeFeedStateEntry({zipSha256: 'sha-new'}),
          caltrain: makeFeedStateEntry({
            zipSha256: 'ct-1',
            status: 'error',
            consecutiveFailures: 2,
          }),
        },
      },
      nowIso: '2026-12-10T10:00:00.000Z',
    });
    expect(res.hasNewMaterialEntries).toBe(false);
    expect(res.newMaterialCount).toBe(0);
    expect(res.quietUpdatesThisRun).toBe(0);
    expect(res.changelog.quietUpdatesCount).toBe(0);
    expect(res.changelog.quietArchiveDays).toBeUndefined();
    expect(res.changelog.days).toHaveLength(0);
    expect(res.changelog.summary.feedRefreshes).toBe(0);
    expect(res.changelog.summary.feedErrors).toBe(0);
  });

  it('attributes spec version bump over upstream zip edits', () => {
    const [major, minor] = SPEC_VERSION.split('.').map(Number);
    const prevSpec = (
      minor > 0 ? `${major}.${minor - 1}` : `${Math.max(0, major - 1)}.0`
    ) as FeedStateFile['specVersion'];
    const trigger = detectChangelogTrigger({
      prevFeedState: {
        specVersion: prevSpec,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z2'})},
      },
    });

    expect(trigger).toBe('spec-update');
  });

  it('attributes upstream GTFS change over simultaneous feed config edit', () => {
    const trigger = detectChangelogTrigger({
      feedIds: ['bart'],
      region: 'bay-area',
      prevFeedState: {
        specVersion: SPEC_VERSION,
        regionConfigSha256: {'bay-area': 'r1'},
        feeds: {
          bart: makeFeedStateEntry({zipSha256: 'z1', configSha256: 'fc1'}),
        },
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        regionConfigSha256: {'bay-area': 'r2'},
        feeds: {
          bart: makeFeedStateEntry({zipSha256: 'z2', configSha256: 'fc2'}),
        },
      },
    });

    expect(trigger).toBe('gtfs-refresh');
  });

  it('attributes per-feed config edit alone as config-update', () => {
    const trigger = detectChangelogTrigger({
      feedIds: ['bart'],
      region: 'bay-area',
      prevFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {
          bart: makeFeedStateEntry({zipSha256: 'z1', configSha256: 'fc1'}),
        },
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {
          bart: makeFeedStateEntry({zipSha256: 'z1', configSha256: 'fc2'}),
        },
      },
    });

    expect(trigger).toBe('config-update');
  });

  it('scopes regional config attribution to the modified region', () => {
    const sharedDigests = {
      prevRegionConfigSha256: {'bay-area': 'r1', nyc: 'n1'},
      nextRegionConfigSha256: {'bay-area': 'r2', nyc: 'n1'},
    };

    const bayTrigger = detectChangelogTrigger({
      ...sharedDigests,
      feedIds: ['bart'],
      region: 'bay-area',
      prevFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
    });
    const nycTrigger = detectChangelogTrigger({
      ...sharedDigests,
      feedIds: ['mta-subway'],
      region: 'nyc',
      prevFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {'mta-subway': makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {'mta-subway': makeFeedStateEntry({zipSha256: 'z1'})},
      },
    });

    expect(bayTrigger).toBe('config-update');
    expect(nycTrigger).toBe('gtfs-refresh');
  });

  it('does not attribute arbitrary git SHA changes as compiler-update', () => {
    const trigger = detectChangelogTrigger({
      prevGitSha: 'git1',
      gitSha: 'git2',
      prevConfigSha256: 'cfg1',
      nextConfigSha256: 'cfg2',
    });

    expect(trigger).toBe('gtfs-refresh');
  });

  it('attributes compiler source digest changes as compiler-update', () => {
    const trigger = detectChangelogTrigger({
      prevCompilerSha256: 'comp1',
      nextCompilerSha256: 'comp2',
      prevRegionConfigSha256: {'bay-area': 'r1'},
      nextRegionConfigSha256: {'bay-area': 'r1'},
    });

    expect(trigger).toBe('compiler-update');
  });

  it('attributes curated-only edit as config-update when its region config changed', () => {
    const trigger = detectChangelogTrigger({
      feedIds: ['curated'],
      region: 'bay-area',
      prevRegionConfigSha256: {'bay-area': 'r1'},
      nextRegionConfigSha256: {'bay-area': 'r2'},
      prevFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z2'})},
      },
    });

    expect(trigger).toBe('config-update');
  });

  it('attributes corridor diff as config-update when only region config digest changed', () => {
    const baseIdx = makeBaseIndex();
    const tripKey = 'ussfo-embr__usoak-12th';

    const result = computeChangelogDiff({
      prevIndex: baseIdx,
      nextIndex: baseIdx,
      prevTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'C',
            wdHEff: 18,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      nextTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'B',
            wdHEff: 12,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      prevFeedState: {
        specVersion: SPEC_VERSION,
        regionConfigSha256: {'bay-area': 'r-a'},
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nextFeedState: {
        specVersion: SPEC_VERSION,
        regionConfigSha256: {'bay-area': 'r-b'},
        feeds: {bart: makeFeedStateEntry({zipSha256: 'z1'})},
      },
      nowIso: '2026-12-10T06:00:00.000Z',
    });

    expect(result.changelog.days).toHaveLength(1);
    expect(result.changelog.days[0].corridorChanges[0].trigger).toBe(
      'config-update',
    );
  });

  it('coalesces sequential same-day UTC upgrades (C->B then B->A) into C->A', () => {
    const baseIdx = makeBaseIndex();
    const tripKey = 'ussfo-embr__usoak-12th';
    const initialRun = computeChangelogDiff({
      prevIndex: baseIdx,
      nextIndex: baseIdx,
      prevTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'C',
            wdHEff: 18,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      nextTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'B',
            wdHEff: 12,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T06:00:00.000Z',
    });

    const coalescedRun = computeChangelogDiff({
      prevIndex: baseIdx,
      nextIndex: baseIdx,
      prevTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'B',
            wdHEff: 12,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      nextTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'A',
            wdHEff: 8,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: initialRun.changelog,
      prevGitSha: 'g1',
      gitSha: 'g2',
      nowIso: '2026-12-10T12:00:00.000Z',
    });

    expect(coalescedRun.changelog.days).toHaveLength(1);
    expect(coalescedRun.changelog.days[0].corridorChanges[0]).toMatchObject({
      before: 'C',
      after: 'A',
      prevHEff: 18,
      nextHEff: 8,
    });
    expect(coalescedRun.changelog.recentHighlights).toHaveLength(1);
  });

  it('cancels same-day UTC corridor changes when reverted back to the original grade', () => {
    const baseIdx = makeBaseIndex();
    const tripKey = 'ussfo-embr__usoak-12th';
    const initialRun = computeChangelogDiff({
      prevIndex: baseIdx,
      nextIndex: baseIdx,
      prevTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'C',
            wdHEff: 18,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      nextTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'A',
            wdHEff: 8,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T12:00:00.000Z',
    });

    const revertedRun = computeChangelogDiff({
      prevIndex: baseIdx,
      nextIndex: baseIdx,
      prevTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'A',
            wdHEff: 8,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      nextTrips: new Map([
        [
          tripKey,
          makeTrip({
            wdGrade: 'C',
            wdHEff: 18,
            weGrade: 'C',
            satHEff: 20,
            sunHEff: 20,
          }),
        ],
      ]),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: initialRun.changelog,
      nowIso: '2026-12-10T18:00:00.000Z',
    });

    expect(revertedRun.changelog.days).toHaveLength(0);
    expect(revertedRun.changelog.recentHighlights).toHaveLength(0);
  });

  it('prunes days strictly to 7 calendar days, retains <=10 highlights across 30 days, and enforces per-day caps < 100 KB', () => {
    const idx = makeBaseIndex();
    const tripKey = 'ussfo-embr__usoak-12th';
    const seedChangelog: ChangelogData = {
      ...createEmptyChangelog({
        nowIso: '2026-12-09T09:00:00.000Z',
        feedsCheckedCount: 2,
      }),
      quietArchiveDays: [
        {date: '2026-12-02', count: 4},
        {date: '2026-12-08', count: 2},
      ],
      days: [
        {
          date: '2026-12-03', // age 7 when today=2026-12-10 -> pruned
          updatedAt: '2026-12-03T09:00:00.000Z',
          triggers: ['gtfs-refresh'],
          totals: {
            upgrades: 1,
            downgrades: 0,
            headwayShifts: 0,
            corridorChanges: 1,
            stationChanges: 0,
            coverageChanges: 0,
            feedRefreshes: 0,
            feedErrors: 0,
            quietUpdates: 0,
          },
          corridorChanges: [
            {
              id: 'old-day',
              tier: 1,
              kind: 'grade-up',
              tripKey: 'old__trip',
              tripSlug: 'old/trip',
              originName: 'Old',
              destName: 'Trip',
              distanceTier: 'Urban',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'C',
              after: 'B',
              prevHEff: 18,
              nextHEff: 12,
              deltaHEff: -6,
              trigger: 'gtfs-refresh',
              date: '2026-12-03',
            },
          ],
          stationChanges: [],
          lineChanges: [],
          feedRefreshes: [],
        },
        {
          date: '2026-12-04', // age 6 when today=2026-12-10 -> kept
          updatedAt: '2026-12-04T09:00:00.000Z',
          triggers: ['gtfs-refresh'],
          totals: {
            upgrades: 1,
            downgrades: 0,
            headwayShifts: 0,
            corridorChanges: 1,
            stationChanges: 0,
            coverageChanges: 0,
            feedRefreshes: 0,
            feedErrors: 0,
            quietUpdates: 0,
          },
          corridorChanges: [
            {
              id: 'kept-day',
              tier: 1,
              kind: 'grade-up',
              tripKey: 'kept__trip',
              tripSlug: 'kept/trip',
              originName: 'Kept',
              destName: 'Trip',
              distanceTier: 'Urban',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'D',
              after: 'B',
              prevHEff: 25,
              nextHEff: 12,
              deltaHEff: -13,
              trigger: 'gtfs-refresh',
              date: '2026-12-04',
            },
          ],
          stationChanges: [],
          lineChanges: [],
          feedRefreshes: [],
        },
      ],
      recentHighlights: [
        {
          id: 'expired-30d',
          tier: 1,
          category: 'corridor',
          kind: 'grade-up',
          title: 'Too Old',
          subtitle: 'WD C → B',
          href: '/trip/a/b',
          date: '2026-11-05',
          feedIds: ['bart'],
          trigger: 'gtfs-refresh',
        },
        ...Array.from({length: 10}, (_, i) => ({
          id: `valid-${i}`,
          tier: 1 as const,
          category: 'corridor' as const,
          kind: 'grade-up' as const,
          title: `Highlight ${i}`,
          subtitle: 'WD C → B',
          href: `/trip/h-${i}/dest`,
          date: `2026-11-${String(20 + i).padStart(2, '0')}`,
          feedIds: ['bart'],
          trigger: 'gtfs-refresh' as const,
        })),
      ],
    };

    // Burst 110 corridors, 120 stations, 75 lines
    const prevTrips = new Map<string, TripSnapshot>();
    const nextTrips = new Map<string, TripSnapshot>();
    for (let i = 0; i < 110; i++) {
      const k = i === 0 ? tripKey : `orig-${i}__dest-${i}`;
      prevTrips.set(
        k,
        makeTrip({
          originSlug: `orig-${i}`,
          destSlug: `dest-${i}`,
          wdGrade: 'C',
          wdHEff: 20,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      );
      nextTrips.set(
        k,
        makeTrip({
          originSlug: `orig-${i}`,
          destSlug: `dest-${i}`,
          wdGrade: 'B',
          wdHEff: 12,
          weGrade: 'C',
          satHEff: 20,
          sunHEff: 20,
        }),
      );
    }
    const prevStations = new Map<string, StationHubSnapshot>();
    const nextStations = new Map<string, StationHubSnapshot>();
    for (let i = 0; i < 120; i++) {
      prevStations.set(
        `st-${i}`,
        makeStationHub({
          code: `S${i}`,
          slug: `st-${i}`,
          wdGrade: 'C',
          wdHEff: 20,
          weGrade: 'C',
          weHEff: 20,
        }),
      );
      nextStations.set(
        `st-${i}`,
        makeStationHub({
          code: `S${i}`,
          slug: `st-${i}`,
          wdGrade: 'B',
          wdHEff: 12,
          weGrade: 'C',
          weHEff: 20,
        }),
      );
    }
    const prevFeedRoutes: FeedRoutesMap = {
      bart: Array.from({length: 75}, (_, i) => ({
        id: `OLD-${i}`,
        shortName: `R${i}`,
        mode: 'BUS',
        wdTrips: 20,
      })),
    };
    const nextFeedRoutes: FeedRoutesMap = {
      bart: Array.from({length: 75}, (_, i) => ({
        id: `NEW-${i}`,
        shortName: `N${i}`,
        mode: 'BUS',
        wdTrips: 20,
      })),
    };

    const res = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips,
      nextTrips,
      prevStations,
      nextStations,
      prevFeedRoutes,
      nextFeedRoutes,
      prevChangelog: seedChangelog,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    expect(res.changelog.days.map((d) => d.date)).toEqual([
      '2026-12-10',
      '2026-12-04',
    ]);
    expect(res.changelog.quietUpdatesCount).toBe(0);
    expect(res.changelog.quietArchiveDays).toBeUndefined();
    expect(res.changelog.recentChangedSlugs.trips['old__trip']).toBeUndefined();
    expect(res.changelog.recentChangedSlugs.trips['kept__trip']).toEqual({
      dir: 'up',
      date: '2026-12-04',
    });
    expect(res.changelog.recentHighlights.length).toBeLessThanOrEqual(
      MAX_RECENT_HIGHLIGHTS,
    );
    expect(
      res.changelog.recentHighlights.some((h) => h.id === 'expired-30d'),
    ).toBe(false);

    const today = res.changelog.days[0];
    expect(today.corridorChanges.length).toBeLessThanOrEqual(
      MAX_CORRIDOR_CHANGES_PER_DAY,
    );
    expect(today.stationChanges.length).toBeLessThanOrEqual(
      MAX_STATION_CHANGES_PER_DAY,
    );
    expect(today.lineChanges.length).toBeLessThanOrEqual(
      MAX_LINE_CHANGES_PER_DAY,
    );
    expect(today.totals.upgrades).toBe(230); // Exact totals preserved before display truncation
    expect(today.totals.coverageChanges).toBe(75);
    expect(today.totals.headwayShifts).toBe(0);
    expect(today.totals.feedRefreshes).toBe(0);
    expect(today.totals.feedErrors).toBe(0);
    expect(today.feedRefreshes).toEqual([]);

    const bytes = Buffer.byteLength(JSON.stringify(res.changelog), 'utf-8');
    expect(bytes).toBeLessThan(CHANGELOG_MAX_BYTES);

    // Multi-day saturation stress test: 7 full days packed with capped events stays < 100 KB
    let multiDayChangelog: ChangelogData = res.changelog;
    for (let dOffset = 1; dOffset <= 6; dOffset++) {
      const ymd = `2026-12-${String(10 + dOffset).padStart(2, '0')}`;
      const satRes = computeChangelogDiff({
        prevIndex: idx,
        nextIndex: idx,
        prevTrips,
        nextTrips,
        prevStations,
        nextStations,
        prevFeedRoutes,
        nextFeedRoutes,
        prevChangelog: multiDayChangelog,
        nowIso: `${ymd}T09:00:00.000Z`,
      });
      multiDayChangelog = satRes.changelog;
      const satBytes = Buffer.byteLength(
        JSON.stringify(multiDayChangelog),
        'utf-8',
      );
      expect(satBytes).toBeLessThan(CHANGELOG_MAX_BYTES);
    }
  });

  it('sanitizes carried-forward legacy events and defensively filters Atom XML output', () => {
    const idx = makeBaseIndex();
    const legacyPrev: ChangelogData = {
      ...createEmptyChangelog({
        nowIso: '2026-12-09T09:00:00.000Z',
        feedsCheckedCount: 2,
      }),
      quietUpdatesCount: 7,
      quietArchiveDays: [{date: '2026-12-09', count: 7}],
      days: [
        {
          date: '2026-12-09',
          updatedAt: '2026-12-09T09:00:00.000Z',
          triggers: ['gtfs-refresh'],
          totals: {
            upgrades: 0,
            downgrades: 0,
            headwayShifts: 1,
            corridorChanges: 1,
            stationChanges: 1,
            coverageChanges: 2,
            feedRefreshes: 1,
            feedErrors: 0,
            quietUpdates: 7,
          },
          corridorChanges: [
            {
              id: 'corridor:legacy-hw',
              tier: 2,
              kind: 'headway-up',
              tripKey: 'a__b',
              tripSlug: 'a/b',
              originName: 'Alpha',
              destName: 'Beta',
              distanceTier: 'Urban',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'B',
              after: 'B',
              prevHEff: 12,
              nextHEff: 9,
              deltaHEff: -3,
              trigger: 'gtfs-refresh',
              date: '2026-12-09',
            },
          ],
          stationChanges: [
            {
              id: 'station-added:X',
              tier: 3,
              kind: 'station-added',
              code: 'X',
              slug: 'x',
              name: 'Station X',
              city: 'Oakland',
              feedIds: ['bart'],
              services: ['BART'],
              modes: ['METRO'],
              trigger: 'gtfs-refresh',
              date: '2026-12-09',
            },
          ],
          lineChanges: [
            {
              id: 'line-added:bart:NEW',
              tier: 3,
              kind: 'line-added',
              feedId: 'bart',
              feedName: 'BART',
              routeShortName: 'NewLine',
              trigger: 'gtfs-refresh',
              date: '2026-12-09',
            },
          ],
          feedRefreshes: [
            {
              id: 'feed-refreshed:bart',
              tier: 4,
              kind: 'feed-refreshed',
              feedId: 'bart',
              feedName: 'BART',
              trigger: 'gtfs-refresh',
              date: '2026-12-09',
            },
          ],
        },
        {
          date: '2026-12-08',
          updatedAt: '2026-12-08T09:00:00.000Z',
          triggers: ['gtfs-refresh'],
          totals: {
            upgrades: 1,
            downgrades: 0,
            headwayShifts: 1,
            corridorChanges: 2,
            stationChanges: 0,
            coverageChanges: 1,
            feedRefreshes: 1,
            feedErrors: 0,
            quietUpdates: 0,
          },
          corridorChanges: [
            {
              id: 'corridor:kept-grade',
              tier: 1,
              kind: 'grade-up',
              tripKey: 'ussfo-embr__usoak-12th',
              tripSlug: 'ussfo-embr/usoak-12th',
              originName: 'Embarcadero',
              destName: '12th St Oakland',
              distanceTier: 'Urban',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'C',
              after: 'B',
              prevHEff: 18,
              nextHEff: 12,
              deltaHEff: -6,
              trigger: 'gtfs-refresh',
              date: '2026-12-08',
            },
            {
              id: 'corridor:dropped-hw',
              tier: 2,
              kind: 'headway-down',
              tripKey: 'c__d',
              tripSlug: 'c/d',
              originName: 'Gamma',
              destName: 'Delta',
              distanceTier: 'Urban',
              feedIds: ['bart'],
              operators: ['BART'],
              modes: ['METRO'],
              period: 'wd',
              driverDay: 'weekday',
              before: 'B',
              after: 'B',
              prevHEff: 10,
              nextHEff: 13,
              deltaHEff: 3,
              trigger: 'gtfs-refresh',
              date: '2026-12-08',
            },
          ],
          stationChanges: [],
          lineChanges: [
            {
              id: 'line-removed:bart:OLD',
              tier: 3,
              kind: 'line-removed',
              feedId: 'bart',
              feedName: 'BART',
              routeShortName: 'OldLine',
              trigger: 'gtfs-refresh',
              date: '2026-12-08',
            },
          ],
          feedRefreshes: [
            {
              id: 'feed-refreshed:bart',
              tier: 4,
              kind: 'feed-refreshed',
              feedId: 'bart',
              feedName: 'BART',
              trigger: 'gtfs-refresh',
              date: '2026-12-08',
            },
          ],
        },
      ],
      recentHighlights: [
        {
          id: 'hl-hw',
          date: '2026-12-05',
          tier: 2,
          category: 'corridor',
          kind: 'headway-up',
          title: 'Legacy Highlight',
          subtitle: 'WD 12m -> 9m',
          href: '/trip/a/b',
          feedIds: ['bart'],
          trigger: 'gtfs-refresh',
        },
        {
          id: 'hl-grade',
          date: '2026-12-05',
          tier: 1,
          category: 'corridor',
          kind: 'grade-down',
          title: 'Kept Highlight',
          subtitle: 'WD B -> C',
          href: '/trip/c/d',
          feedIds: ['bart'],
          trigger: 'gtfs-refresh',
        },
      ],
    };

    const xmlFromLegacy = renderChangelogAtomXml(legacyPrev);
    expect(xmlFromLegacy).toContain('Embarcadero');
    expect(xmlFromLegacy).toContain('OldLine');
    expect(xmlFromLegacy).not.toContain('Alpha');
    expect(xmlFromLegacy).not.toContain('Station X');
    expect(xmlFromLegacy).not.toContain('NewLine');
    expect(xmlFromLegacy).not.toContain('Gamma');

    const res = computeChangelogDiff({
      prevIndex: idx,
      nextIndex: idx,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: legacyPrev,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    expect(res.daysChanged).toBe(true);
    expect(res.changelog.quietUpdatesCount).toBe(0);
    expect(res.changelog.quietArchiveDays).toBeUndefined();
    expect(res.changelog.days.map((d) => d.date)).toEqual(['2026-12-08']);
    expect(res.changelog.days[0].feedRefreshes).toEqual([]);
    expect(res.changelog.days[0].totals).toMatchObject({
      upgrades: 1,
      downgrades: 0,
      headwayShifts: 0,
      corridorChanges: 1,
      stationChanges: 0,
      coverageChanges: 1,
      feedRefreshes: 0,
      feedErrors: 0,
      quietUpdates: 0,
    });
    expect(res.changelog.recentHighlights.map((h) => h.id)).toEqual([
      'hl-grade',
    ]);
  });

  it('generates valid escaped Atom 1.0 XML (< 50 KB) with quiet-week fallback and diffSnapshotDirs on disk', async () => {
    expect(escapeXml('A & B <C> "D" \'E\'\u0007')).toBe(
      'A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;',
    );

    const tmpRoot = mkdtempSync(join(tmpdir(), 'wg-changelog-test-'));
    try {
      const prevDir = join(tmpRoot, 'prev');
      const nextDir = join(tmpRoot, 'next');
      mkdirSync(join(prevDir, 'trips'), {recursive: true});
      mkdirSync(join(prevDir, 'stations'), {recursive: true});
      mkdirSync(join(nextDir, 'trips'), {recursive: true});
      mkdirSync(join(nextDir, 'stations'), {recursive: true});

      const prevIndex = makeBaseIndex();
      const nextIndex = makeBaseIndex();
      writeFileSync(
        join(prevDir, 'index.json'),
        JSON.stringify(prevIndex),
        'utf-8',
      );
      writeFileSync(
        join(nextDir, 'index.json'),
        JSON.stringify(nextIndex),
        'utf-8',
      );
      writeFileSync(
        join(prevDir, 'trips', 'ussfo-embr__usoak-12th.json'),
        JSON.stringify(
          makeTrip({
            originName: 'Embarcadero & Market <West>',
            destName: '12th St / City "Center"',
            weGrade: 'F',
            satHEff: 52,
            sunHEff: 55,
          }),
        ),
        'utf-8',
      );
      writeFileSync(
        join(nextDir, 'trips', 'ussfo-embr__usoak-12th.json'),
        JSON.stringify(
          makeTrip({
            originName: 'Embarcadero & Market <West>',
            destName: '12th St / City "Center"',
            weGrade: 'D',
            satHEff: 28,
            sunHEff: 29,
          }),
        ),
        'utf-8',
      );

      const diffRes = await diffSnapshotDirs({
        prevDir,
        nextDir,
        nowIso: '2026-12-10T09:00:00.000Z',
      });
      expect(diffRes.hasNewMaterialEntries).toBe(true);

      const xml = renderChangelogAtomXml(diffRes.changelog);
      expect(Buffer.byteLength(xml, 'utf-8')).toBeLessThan(
        CHANGES_XML_MAX_BYTES,
      );
      expect(xml).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
      expect(xml).toContain(
        '[↑ Upgrade] BART Embarcadero &amp; Market &lt;West&gt; → 12th St / City &quot;Center&quot;: Weekend F → D',
      );
      expect(xml).toContain('https://waitgrade.org/trip/ussfo-embr/usoak-12th');
      // Verify no raw unescaped ampersands exist anywhere in XML
      expect(xml).not.toMatch(
        /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/,
      );

      // Write changelog & Atom XML via baseline helper
      const outXml = join(tmpRoot, 'changes.xml');
      const ensured = ensureBaselineChangelog(
        nextDir,
        '2026-12-10T09:00:00.000Z',
      );
      expect(ensured.schemaVersion).toBe(1);
      const written = writeChangelogAtomXml(nextDir, outXml, true);
      expect(written.bytes).toBeLessThan(CHANGES_XML_MAX_BYTES);
      expect(readFileSync(outXml, 'utf-8')).toContain('</feed>');

      // Quiet-week XML fallback from recentHighlights
      const quietChangelog: ChangelogData = {
        ...createEmptyChangelog({
          nowIso: '2026-12-20T09:00:00.000Z',
          feedsCheckedCount: 47,
        }),
        recentHighlights: diffRes.changelog.recentHighlights,
      };
      const quietXml = renderChangelogAtomXml(quietChangelog);
      expect(quietXml).toContain('<entry>');
      expect(quietXml).toContain('Embarcadero');
    } finally {
      rmSync(tmpRoot, {recursive: true, force: true});
    }
  });

  it('builds formula-safe UTF-8 BOM CSV exports for changelog events', () => {
    const csv = buildChangesCsv([
      {
        date: '2026-12-10',
        tier: 1,
        category: 'corridor',
        kind: 'grade-up',
        title: '=SUM(1,2) Corridor',
        agency: 'BART',
        region: 'bay-area',
        period: 'WE',
        driverDay: 'sunday',
        before: 'F',
        after: 'D',
        prevHEff: 55.2,
        nextHEff: 28.4,
        deltaHEff: -26.8,
        prevDate: '2026-12-06',
        nextDate: '2026-12-13',
        trigger: 'gtfs-refresh',
        href: '/trip/ussfo-embr/usoak-12th',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Date_UTC,Tier,Category,Kind,Subject,Agency');
    expect(csv).toContain("'=SUM(1,2) Corridor");
    expect(csv).toContain('https://waitgrade.org/trip/ussfo-embr/usoak-12th');
  });

  it('classifies corridor 24/7 gain and loss on the same base grade A', () => {
    // Arrange
    const prevIndex = makeBaseIndex({
      wdDate: '2026-12-02',
      satDate: '2026-12-05',
      sunDate: '2026-12-06',
    });
    const nextIndex = makeBaseIndex({
      wdDate: '2026-12-09',
      satDate: '2026-12-12',
      sunDate: '2026-12-13',
    });
    const tripKey = 'ussfo-embr__usoak-12th';
    const prevTrips = new Map<string, TripSnapshot>([
      [
        tripKey,
        makeTrip({
          wdGrade: 'A',
          is247Weekday: false,
          wdHEff: 4.0,
          weGrade: 'A',
          is247Weekend: true,
          weHEff: 4.0,
        }),
      ],
    ]);
    const nextTrips = new Map<string, TripSnapshot>([
      [
        tripKey,
        makeTrip({
          wdGrade: 'A',
          is247Weekday: true,
          wdHEff: 4.0,
          weGrade: 'A',
          is247Weekend: false,
          weHEff: 4.0,
        }),
      ],
    ]);

    // Act
    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips,
      nextTrips,
      prevStations: new Map(),
      nextStations: new Map(),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    const changes = res.changelog.days[0]?.corridorChanges ?? [];

    // Assert
    expect(changes.find((c) => c.period === 'wd')).toMatchObject({
      kind: 'grade-up',
      before: 'A',
      after: 'A',
      after247: true,
    });
    expect(changes.find((c) => c.period === 'wd')?.before247).toBeUndefined();
    expect(changes.find((c) => c.period === 'we')).toMatchObject({
      kind: 'grade-down',
      before: 'A',
      before247: true,
      after: 'A',
    });
    expect(changes.find((c) => c.period === 'we')?.after247).toBeUndefined();
  });

  it('classifies station 24/7 gain and loss on the same base grade A', () => {
    // Arrange
    const prevIndex = makeBaseIndex({
      wdDate: '2026-12-02',
      satDate: '2026-12-05',
      sunDate: '2026-12-06',
    });
    const nextIndex = makeBaseIndex({
      wdDate: '2026-12-09',
      satDate: '2026-12-12',
      sunDate: '2026-12-13',
    });
    const prevHub = makeStationHub({
      wdGrade: 'A',
      wdHEff: 4.0,
      weGrade: 'A',
      weHEff: 4.0,
    });
    const nextHub = makeStationHub({
      wdGrade: 'A',
      wdHEff: 4.0,
      weGrade: 'A',
      weHEff: 4.0,
    });
    const prevRegional = prevHub.bestByTier.Regional;
    const nextRegional = nextHub.bestByTier.Regional;
    if (prevRegional) {
      prevRegional.wd247 = false;
      prevRegional.we247 = true;
    }
    if (nextRegional) {
      nextRegional.wd247 = true;
      nextRegional.we247 = false;
    }

    // Act
    const res = computeChangelogDiff({
      prevIndex,
      nextIndex,
      prevTrips: new Map(),
      nextTrips: new Map(),
      prevStations: new Map([['usbrl-ctburlingame', prevHub]]),
      nextStations: new Map([['usbrl-ctburlingame', nextHub]]),
      prevFeedRoutes: null,
      nextFeedRoutes: null,
      prevChangelog: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    const changes = res.changelog.days[0]?.stationChanges ?? [];

    // Assert
    expect(changes.find((c) => c.period === 'wd')).toMatchObject({
      kind: 'grade-up',
      before: 'A',
      after: 'A',
      after247: true,
    });
    expect(changes.find((c) => c.period === 'wd')?.before247).toBeUndefined();
    expect(changes.find((c) => c.period === 'we')).toMatchObject({
      kind: 'grade-down',
      before: 'A',
      before247: true,
      after: 'A',
    });
    expect(changes.find((c) => c.period === 'we')?.after247).toBeUndefined();
  });
});
