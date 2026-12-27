import {vi} from 'vitest';
import type {
  AgenciesDirectoryData,
  EntityIndex,
  LineReportSnapshot,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {WasmShardEvaluator} from '../src/core/wasm-evaluator.js';

/** Mutable state backing the shared Vitest mock for `WasmShardEvaluator.fromModule`. */
export interface LazyWasmMockState {
  station: StationHubSnapshot | null;
  trip: TripSnapshot | null;
  line?: LineReportSnapshot | null;
  shards: Set<string>;
}

/** Spies on `WasmShardEvaluator.fromModule` with a lightweight shard/hub/trip/line mock. */
export function spyOnLazyWasm(state: LazyWasmMockState) {
  const noop = () => {};
  const fake = {
    loadShard: (fid: string) => state.shards.add(fid),
    hasShard: (fid: string) => state.shards.has(fid),
    clearShards: () => state.shards.clear(),
    supportedShardSchemaVersion: () => 3,
    supportedTransferGraphSchemaVersion: () => 2,
    isShardSchemaSupported: (v: number) => v === 3,
    isTransferGraphSchemaSupported: (v: number) => v === 2,
    assertSnapshotCompatible: noop,
    loadTransferGraph: noop,
    hasTransferGraph: () => false,
    loadTransferGraphRegion: noop,
    hasTransferGraphRegion: () => false,
    setStationImportance: noop,
    evaluateStationHub: () => state.station,
    evaluateTrip: () => state.trip,
    evaluateMultihopTrip: () => state.trip,
    evaluateLineReport: () => state.line ?? null,
    evaluateRawOd: () => null,
  } as unknown as Awaited<ReturnType<typeof WasmShardEvaluator.fromModule>>;
  return vi.spyOn(WasmShardEvaluator, 'fromModule').mockResolvedValue(fake);
}

/** Builds a minimal `StationHubSnapshot` fixture for lazy edge route tests. */
export function buildSampleStationFixture(
  slug: string,
  destSlug = 'ussfo-sf',
  destName = 'San Francisco',
): StationHubSnapshot {
  return {
    code: 'CTB',
    slug,
    name: 'Burlingame',
    city: 'Burlingame',
    citySlug: 'burlingame-ca',
    location: 'Burlingame, CA',
    services: [{slug: 'caltrain', name: 'Caltrain', mode: 'RAIL'}],
    sampleDates: {Caltrain: '2026-12-09'},
    bestByTier: {
      Urban: null,
      Regional: null,
      'Inter-City': null,
      'Long-Distance': null,
    },
    destinations: [
      {
        destSlug,
        destName,
        distanceKm: 25,
        tier: 'Regional',
        durMin: 30,
        operator: 'Caltrain',
        operatorSlug: 'caltrain',
        mode: 'RAIL',
        wdGrade: 'B',
        wdHEff: 12,
        weGrade: 'C',
        weHEff: 20,
        wdCount: 60,
        weCount: 30,
        isPartWeek: false,
      },
    ],
  };
}

/** Builds a minimal `TripSnapshot` fixture for lazy edge route tests. */
export function buildSampleTripFixture(
  originSlug: string,
  destSlug: string,
): TripSnapshot {
  const day = {
    countRaw: 40,
    countActive: 40,
    tFastMin: 30,
    wMin: 1050,
    mMin: 390,
    hEff: 20,
    sumSqMin2: null,
    grade: 'B' as const,
    displayGrade: 'B' as const,
    is247: false,
    maxRawGapMin: 30,
    excisedWindow: [0, 300] as [number, number],
    minDurMin: 30,
    medianDurMin: 32,
    directKept: 40,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
    departuresMod1440: [420, 480, 600, 720, 1020, 1180, 1260],
  };
  const summary = {
    weekdayGrade: 'B' as const,
    weekdayHEff: 20,
    weekendGrade: 'C' as const,
    weekendHEff: 30,
    directWeekdayGrade: 'B' as const,
    directWeekdayHEff: 20,
    directWeekendGrade: 'C' as const,
    directWeekendHEff: 30,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: false,
  };
  return {
    originCode: 'CTB',
    originSlug,
    originName: 'Burlingame',
    destCode: 'SNV',
    destSlug,
    destName: 'Sunnyvale',
    distanceKm: 30,
    distanceSource: 'haversine',
    tier: 'Regional',
    sourceKind: 'gtfs',
    operators: ['Caltrain'],
    modes: ['RAIL'],
    fastestDurMin: 30,
    medianDurMin: 32,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'GTFS',
    combined: {
      slug: 'combined',
      name: 'Combined',
      tagline: 'Combined',
      weekday: day,
      saturday: day,
      sunday: day,
      summary,
    },
    tiers: [],
    directOnlySummary: summary,
  };
}

/** Builds a minimal `LineReportSnapshot` fixture for lazy edge route tests. */
export function buildSampleLineFixture(
  entityId: string,
  agencyEntityId: string,
  feedId = 'caltrain',
  lineSlug = 'mainline',
): LineReportSnapshot {
  return {
    entityId,
    agencyEntityId,
    feedId,
    name: 'Caltrain',
    agencyName: 'Caltrain',
    region: 'bay-area',
    lineSlug,
    shortName: 'Mainline',
    color: '#c92a2a',
    textColor: '#ffffff',
    mode: 'RAIL',
    feedKind: 'gtfs-static-regular',
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    tier: 'Regional',
    routeLengthKm: 75,
    tierDistanceKm: 37.5,
    stopCount: 1,
    regularStopCount: 1,
    excludedStopCount: 0,
    wdExcludedStopCount: 0,
    partWeekStopCount: 0,
    hubsWdGrade: 'B',
    hubsWdHEff: 20,
    hubsWeGrade: 'C',
    hubsWeHEff: 30,
    floorWdGrade: 'B',
    floorWdHEff: 20,
    floorWeGrade: 'C',
    floorWeHEff: 30,
    equitySpread: 0,
    peakMiddaySkew: null,
    peakWdGrade: 'B',
    middayWdGrade: 'B',
    isWeekendCliff: false,
    stationDistribution: {A: 0, B: 1, C: 0, D: 0, F: 0, dash: 0},
    directions: [],
    stops: [
      {
        order: 1,
        stopSlug: 'ussfo-sf',
        stopName: 'San Francisco',
        wdGrade: 'B',
        wdHEff: 20,
        weGrade: 'C',
        weHEff: 30,
        satGrade: 'C',
        satHEff: 30,
        sunGrade: 'C',
        sunHEff: 30,
        wdTripsDirA: 40,
        wdTripsDirB: 40,
        weTrips: 20,
        satTrips: 20,
        sunTrips: 20,
        directionRule: 'primary',
        isTerminus: true,
        isMajorHub: true,
        isFloorStop: true,
        excludedFromFloor: false,
        excludedFromWdFloor: false,
        isPartWeek: false,
        isWeekendCliff: false,
      },
    ],
  };
}

/** Builds a minimal `EntityIndex` with one Caltrain agency and mainline line. */
export function buildSampleLineEntityIndex(
  agencyId: string,
  lineId: string,
): EntityIndex {
  return {
    schemaVersion: 1,
    agencies: {[agencyId]: {feedId: 'caltrain', aliases: ['caltrain']}},
    agencyAliases: {caltrain: agencyId},
    lines: {
      [lineId]: {
        feedId: 'caltrain',
        lineSlug: 'mainline',
        agencyId,
        aliases: ['caltrain/mainline'],
      },
    },
    lineAliases: {'caltrain/mainline': lineId},
  };
}

/** Builds a minimal `AgenciesDirectoryData` containing one Caltrain feed. */
export function buildSampleLineAgencies(
  agencyId: string,
  generatedAt: string,
): AgenciesDirectoryData {
  return {
    specVersion: '0.4',
    generatedAt,
    disclaimer: '',
    totals: {metroCount: 1, feedCount: 1, curatedCount: 0, stationCount: 2},
    regions: [],
    feeds: [
      {
        id: 'caltrain',
        entityId: agencyId,
        name: 'Caltrain',
        agencyName: 'Caltrain',
        region: 'bay-area',
        agencyUrl: 'https://www.caltrain.com',
        termsUrl: 'https://www.caltrain.com',
        licenseName: 'Open',
        attributionText: 'Caltrain',
        feedKind: 'gtfs-static-regular',
        coverage: {
          includedSummary: 'Rail',
          excludedSummary: 'None',
          excludesLocalBus: false,
        },
        modes: ['RAIL'],
        stationCount: 2,
        stopCount: 2,
        routeCount: 1,
        weekdayTripCount: 40,
        tripCount: 40,
        featuredCorridorCount: 1,
        gradeDistribution: {A: 0, B: 2, C: 0, D: 0, F: 0, dash: 0},
        repDates: {
          weekday: '2026-12-09',
          saturday: '2026-12-12',
          sunday: '2026-12-13',
        },
      },
    ],
    curated: [],
  };
}
