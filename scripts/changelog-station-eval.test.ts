import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {
  DisplayGrade,
  GradeLetter,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';

const mockCreateLocalWasmContext = vi.hoisted(() => vi.fn());
vi.mock('../src/data/local-wasm.js', () => ({
  createLocalWasmContext: mockCreateLocalWasmContext,
}));

import {diffSnapshotDirs} from './changelog-diff.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeDay(grade: DisplayGrade, hEff: number, is247 = false) {
  const letter = grade as GradeLetter;
  return {
    countRaw: 40,
    countActive: 40,
    tFastMin: 20,
    wMin: 1050,
    mMin: 390,
    hEff,
    sumSqMin2: null,
    grade: letter,
    displayGrade: grade,
    is247,
    maxRawGapMin: 45,
    excisedWindow: [0, 300] as [number, number],
    minDurMin: 20,
    medianDurMin: 24,
    directKept: 40,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440: [420, 480, 600, 720, 1020, 1180, 1260],
  };
}

function makeTripSnap(wdGrade: DisplayGrade, wdHEff: number): TripSnapshot {
  const summary = {
    weekdayGrade: wdGrade,
    weekdayHEff: wdHEff,
    weekendGrade: 'C' as DisplayGrade,
    weekendHEff: 22,
    directWeekdayGrade: wdGrade,
    directWeekdayHEff: wdHEff,
    directWeekendGrade: 'C' as DisplayGrade,
    directWeekendHEff: 22,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: true,
  };
  return {
    originCode: 'EMBR',
    originSlug: 'ussfo-embr',
    originName: 'Embarcadero',
    destCode: 'DALY',
    destSlug: 'ussfo-daly',
    destName: 'Daly City',
    distanceKm: 13.5,
    distanceSource: '1.2x_haversine',
    tier: 'Urban',
    operators: ['BART'],
    modes: ['METRO'],
    feedIds: ['bart'],
    fastestDurMin: 20,
    medianDurMin: 24,
    combined: {
      slug: 'combined',
      name: 'BART',
      tagline: 'Rail corridor',
      summary,
      weekday: makeDay(wdGrade, wdHEff),
      saturday: makeDay('C', 20),
      sunday: makeDay('C', 22),
    },
    tiers: [],
    directOnlySummary: summary,
    dates: {
      weekday: '2026-12-10',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'GTFS',
  };
}

function makeHubSnap(
  wdGrade: DisplayGrade,
  wdHEff: number,
): StationHubSnapshot {
  return {
    code: 'EMBR',
    slug: 'ussfo-embr',
    name: 'Embarcadero',
    city: 'San Francisco',
    citySlug: 'ussfo',
    location: 'San Francisco, CA',
    services: [{slug: 'bart', name: 'BART', mode: 'METRO'}],
    sampleDates: {BART: '2026-12-10'},
    bestByTier: {
      Urban: {
        destination: 'Daly City',
        route: 'BART',
        mode: 'METRO',
        wdGrade,
        wdHEff,
        weGrade: 'C',
        weHEff: 22,
      },
      Regional: null,
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations: [
      {
        destSlug: 'ussfo-daly',
        destName: 'Daly City',
        distanceKm: 13.5,
        tier: 'Urban',
        durMin: 20,
        operator: 'BART',
        operatorSlug: 'bart',
        route: 'BART',
        mode: 'METRO',
        wdGrade,
        wdHEff,
        weGrade: 'C',
        weHEff: 22,
        satHEff: 20,
        sunHEff: 22,
      },
    ],
  } as unknown as StationHubSnapshot;
}

function makeIndex(generatedAt: string): SiteIndex {
  return {
    generatedAt,
    specVersion: SPEC_VERSION,
    feedMeta: {
      bart: {
        name: 'BART',
        dates: {
          weekday: '2026-12-10',
          saturday: '2026-12-12',
          sunday: '2026-12-13',
        },
        stopCount: 50,
        tripCount: 1000,
      },
    },
    stations: [
      {
        code: 'EMBR',
        slug: 'ussfo-embr',
        name: 'Embarcadero',
        city: 'San Francisco',
        citySlug: 'ussfo',
        location: 'San Francisco, CA',
        services: ['BART'],
        modes: ['METRO'],
        destinationCount: 1,
        weekdayTrips: 40,
        isFeatured: true,
        region: 'bay-area',
      },
      {
        code: 'SBRN',
        slug: 'ussfo-sbrn',
        name: 'San Bruno',
        city: 'San Bruno',
        citySlug: 'ussbr',
        location: 'San Bruno, CA',
        services: ['BART'],
        modes: ['METRO'],
        destinationCount: 1,
        weekdayTrips: 20,
        isFeatured: false,
        region: 'bay-area',
      },
    ],
    featuredTrips: [
      {
        originSlug: 'ussfo-embr',
        destSlug: 'ussfo-daly',
        originName: 'Embarcadero',
        destName: 'Daly City',
        region: 'bay-area',
      },
    ],
  } as unknown as SiteIndex;
}

afterEach(() => {
  mockCreateLocalWasmContext.mockReset();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, {recursive: true, force: true});
  }
});

describe('diffSnapshotDirs lazy WASM fallback', () => {
  it('detects corridor and featured-station grade changes when stations/ and trips/ are absent', async () => {
    const prevDir = makeTempDir('wg-chg-prev-');
    const nextDir = makeTempDir('wg-chg-next-');
    for (const [dir, ts] of [
      [prevDir, '2026-12-09T00:00:00.000Z'],
      [nextDir, '2026-12-10T00:00:00.000Z'],
    ] as const) {
      mkdirSync(join(dir, 'feeds'), {recursive: true});
      writeFileSync(join(dir, 'feeds', 'bart.schedule.capnp.bin'), 'shard');
      writeFileSync(join(dir, 'index.json'), JSON.stringify(makeIndex(ts)));
    }

    const evalStationCalls: string[] = [];
    mockCreateLocalWasmContext.mockImplementation(async (dir: string) => {
      const isNext = dir === nextDir;
      return {
        evaluateTrip: () =>
          isNext ? makeTripSnap('A', 8) : makeTripSnap('B', 13),
        evaluateStationHub: (_idx: SiteIndex, slug: string) => {
          evalStationCalls.push(slug);
          return isNext ? makeHubSnap('A', 8) : makeHubSnap('B', 13);
        },
      };
    });

    const res = await diffSnapshotDirs({
      prevDir,
      nextDir,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    expect(mockCreateLocalWasmContext).toHaveBeenCalledTimes(2);
    expect(evalStationCalls).toEqual(['ussfo-embr', 'ussfo-embr']);
    expect(res.hasNewMaterialEntries).toBe(true);
    const day = res.changelog.days[0];
    expect(
      day?.corridorChanges.some((c) => c.before === 'B' && c.after === 'A'),
    ).toBe(true);
    expect(
      day?.stationChanges.some(
        (s) => s.slug === 'ussfo-embr' && s.before === 'B' && s.after === 'A',
      ),
    ).toBe(true);
  });
});
