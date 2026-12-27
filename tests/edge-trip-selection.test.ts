import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {
  DisplayGrade,
  OdDayEvaluation,
  OdSummary,
  TripSnapshot,
} from '../src/core/types.js';

const ORIG_ID = createEphemeralTestEntityId();
const DEST_ID = createEphemeralTestEntityId();

const mockState = vi.hoisted(() => ({
  directTrip: null as TripSnapshot | null,
  multihopTrip: null as TripSnapshot | null,
  multihopCalls: 0,
}));

vi.mock('cloudflare:workers', () => ({env: {}}));

vi.mock('../src/data/edge-storage.js', () => ({
  isFixtureSnapshotsEnabled: () => false,
  loadEdgeJson: async () => null,
  resolveEdgeAgencyId: async () => null,
  resolveEdgeStationContext: async () => null,
  resolveEdgeStationPair: async () => null,
  resolveEdgeTripContext: async (
    _req: Request,
    origSlug: string,
    destSlug: string,
  ) => ({
    origSt: {
      code: 'ORIG',
      slug: origSlug,
      name: 'Origin',
      city: 'Origin',
      citySlug: 'origin',
      location: 'Origin',
      services: ['Test'],
      modes: ['RAIL'],
      destinationCount: 1,
      weekdayTrips: 40,
      feeds: ['feed-a'],
      feedStops: {'feed-a': 'stop-1'},
      aliases: [],
      isFeatured: true,
    },
    destSt: {
      code: 'DEST',
      slug: destSlug,
      name: 'Destination',
      city: 'Destination',
      citySlug: 'destination',
      location: 'Destination',
      services: ['Test'],
      modes: ['RAIL'],
      destinationCount: 1,
      weekdayTrips: 40,
      feeds: ['feed-a'],
      feedStops: {'feed-a': 'stop-2'},
      aliases: [],
      isFeatured: true,
    },
    feedGraph: {'feed-a': []},
    feedMeta: undefined,
    transferRegions: undefined,
  }),
}));

vi.mock('../src/data/edge-wasm-loader.js', () => ({
  ensureAllWasmShardsLoaded: async () => true,
  ensureWasmTransferGraphLoaded: async () => true,
  ensureWasmTransferGraphsLoaded: async () => true,
  selectTransferRegionsForFeeds: () => null,
  getWasmEvaluator: async () => ({
    hasShard: () => true,
    hasTransferGraph: () => true,
    hasTransferGraphRegion: () => true,
    evaluateTrip: () => mockState.directTrip,
    evaluateMultihopTrip: () => {
      mockState.multihopCalls += 1;
      return mockState.multihopTrip;
    },
  }),
}));

import {resolveOrEvaluateTripEdge} from '../src/data/edge.js';

function makeDay(
  grade: DisplayGrade,
  hEff: number | null,
  countRaw: number,
  transferKept: number,
): OdDayEvaluation {
  return {
    countRaw,
    countActive: countRaw,
    tFastMin: 30,
    wMin: 0,
    mMin: 0,
    hEff,
    sumSqMin2: null,
    grade: 'C',
    displayGrade: grade,
    is247: false,
    maxRawGapMin: 0,
    excisedWindow: null,
    departuresMod1440: [],
    minDurMin: null,
    medianDurMin: null,
    directKept: Math.max(0, countRaw - transferKept),
    transferKept,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function makeTrip(params: {
  source: string;
  directWdGrade: DisplayGrade;
  directWdHEff: number | null;
  directWeGrade: DisplayGrade;
  directWeHEff: number | null;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  wdCount: number;
  satCount: number;
  sunCount: number;
  usesTransfers: boolean;
}): TripSnapshot {
  const summary: OdSummary = {
    weekdayGrade: params.wdGrade,
    weekdayHEff: params.wdHEff,
    weekendGrade: params.weGrade,
    weekendHEff: params.weHEff,
    directWeekdayGrade: params.directWdGrade,
    directWeekdayHEff: params.directWdHEff,
    directWeekendGrade: params.directWeGrade,
    directWeekendHEff: params.directWeHEff,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: false,
  };
  const directOnlySummary: OdSummary = {
    weekdayGrade: params.directWdGrade,
    weekdayHEff: params.directWdHEff,
    weekendGrade: params.directWeGrade,
    weekendHEff: params.directWeHEff,
    directWeekdayGrade: params.directWdGrade,
    directWeekdayHEff: params.directWdHEff,
    directWeekendGrade: params.directWeGrade,
    directWeekendHEff: params.directWeHEff,
    is247Weekday: false,
    is247Weekend: false,
    condenseDaily: false,
  };
  const transferKept = params.usesTransfers ? 1 : 0;
  return {
    originCode: 'ORIG',
    originSlug: ORIG_ID,
    originName: 'Origin',
    destCode: 'DEST',
    destSlug: DEST_ID,
    destName: 'Destination',
    distanceKm: 100,
    distanceSource: 'test',
    tier: 'Inter-City',
    operators: ['Test'],
    modes: [],
    fastestDurMin: null,
    medianDurMin: null,
    combined: {
      slug: 'combined',
      name: 'Combined',
      tagline: '',
      summary,
      weekday: makeDay(
        params.wdGrade,
        params.wdHEff,
        params.wdCount,
        transferKept,
      ),
      saturday: makeDay(params.weGrade, params.weHEff, params.satCount, 0),
      sunday: makeDay(params.weGrade, params.weHEff, params.sunCount, 0),
    },
    tiers: [],
    directOnlySummary,
    dates: {
      weekday: '2026-12-01',
      saturday: '2026-12-05',
      sunday: '2026-12-06',
    },
    source: params.source,
    sourceKind: 'gtfs',
    comparisons: [],
  };
}

describe('resolveOrEvaluateTripEdge ADR 0013 §3 multi-hop selection', () => {
  const req = new Request('https://example.test/api/v1/trip');

  beforeEach(() => {
    mockState.directTrip = null;
    mockState.multihopTrip = null;
    mockState.multihopCalls = 0;
  });

  it('evaluates multi-hop on WD B (6.8m) / WE — and selects WD A (3.5m) / WE B (5.5m)', async () => {
    mockState.directTrip = makeTrip({
      source: 'direct',
      directWdGrade: 'B',
      directWdHEff: 6.8,
      directWeGrade: '—',
      directWeHEff: null,
      wdGrade: 'B',
      wdHEff: 6.8,
      weGrade: '—',
      weHEff: null,
      wdCount: 40,
      satCount: 0,
      sunCount: 0,
      usesTransfers: false,
    });
    mockState.multihopTrip = makeTrip({
      source: 'multihop',
      directWdGrade: 'B',
      directWdHEff: 6.8,
      directWeGrade: '—',
      directWeHEff: null,
      wdGrade: 'A',
      wdHEff: 3.5,
      weGrade: 'B',
      weHEff: 5.5,
      wdCount: 60,
      satCount: 30,
      sunCount: 30,
      usesTransfers: true,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(1);
    expect(result?.source).toBe('multihop');
  });

  it('rejects marginal transfer gains against dominant direct service', async () => {
    mockState.directTrip = makeTrip({
      source: 'direct',
      directWdGrade: 'B',
      directWdHEff: 4.1,
      directWeGrade: 'C',
      directWeHEff: 15.0,
      wdGrade: 'B',
      wdHEff: 4.1,
      weGrade: 'C',
      weHEff: 15.0,
      wdCount: 40,
      satCount: 20,
      sunCount: 20,
      usesTransfers: false,
    });
    mockState.multihopTrip = makeTrip({
      source: 'multihop',
      directWdGrade: 'B',
      directWdHEff: 4.1,
      directWeGrade: 'C',
      directWeHEff: 15.0,
      wdGrade: 'A',
      wdHEff: 3.9,
      weGrade: 'C',
      weHEff: 15.0,
      wdCount: 55,
      satCount: 20,
      sunCount: 20,
      usesTransfers: true,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(1);
    expect(result?.source).toBe('direct');
  });

  it('skips evaluateMultihopTrip when direct-only is A★ on both weekday and weekend', async () => {
    mockState.directTrip = makeTrip({
      source: 'direct',
      directWdGrade: 'A★',
      directWdHEff: 3.0,
      directWeGrade: 'A★',
      directWeHEff: 3.0,
      wdGrade: 'A★',
      wdHEff: 3.0,
      weGrade: 'A★',
      weHEff: 3.0,
      wdCount: 120,
      satCount: 90,
      sunCount: 90,
      usesTransfers: false,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(0);
    expect(result?.source).toBe('direct');
  });
});
