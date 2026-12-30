import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {TripSnapshot} from '../src/core/types.js';
import {
  makeTripSelectionSnapshot,
  type TripSelectionFixtureSpec,
} from './trip-selection-fixtures.js';

const ORIG_ID = createEphemeralTestEntityId();
const DEST_ID = createEphemeralTestEntityId();

const mockState = vi.hoisted(() => ({
  directTrip: null as TripSnapshot | null,
  multihopTrip: null as TripSnapshot | null,
  directCalls: 0,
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
    evaluateTrip: () => {
      mockState.directCalls += 1;
      return mockState.directTrip;
    },
    evaluateMultihopTrip: () => {
      mockState.multihopCalls += 1;
      return mockState.multihopTrip;
    },
  }),
}));

import {resolveOrEvaluateTripEdge} from '../src/data/edge.js';

function makeTrip(
  source: string,
  spec: TripSelectionFixtureSpec,
): TripSnapshot {
  return makeTripSelectionSnapshot(spec, {
    source,
    originSlug: ORIG_ID,
    destSlug: DEST_ID,
  });
}

describe('resolveOrEvaluateTripEdge ADR 0013 §3 multi-hop selection', () => {
  const req = new Request('https://example.test/api/v1/trip');

  beforeEach(() => {
    mockState.directTrip = null;
    mockState.multihopTrip = null;
    mockState.directCalls = 0;
    mockState.multihopCalls = 0;
  });

  it.each([
    ['ussjc-snv', DEST_ID],
    [ORIG_ID, 'ussfo-sfo'],
    ['00000000000000000000000000', DEST_ID],
  ])(
    'does not evaluate trips with noncanonical station IDs (%s -> %s)',
    async (originId, destId) => {
      expect(await resolveOrEvaluateTripEdge(req, originId, destId)).toBeNull();
      expect(mockState.directCalls).toBe(0);
      expect(mockState.multihopCalls).toBe(0);
    },
  );

  it('evaluates multi-hop on WD B (6.8m) / WE — and selects WD A (3.5m) / WE B (5.5m)', async () => {
    mockState.directTrip = makeTrip('direct', {
      directWdGrade: 'B',
      directWdHEff: 6.8,
      directWeGrade: '—',
      directWeHEff: null,
      wdGrade: 'B',
      wdHEff: 6.8,
      weGrade: '—',
      weHEff: null,
      wdCountRaw: 40,
      satCountRaw: 0,
      sunCountRaw: 0,
      usesTransfers: false,
    });
    mockState.multihopTrip = makeTrip('multihop', {
      directWdGrade: 'B',
      directWdHEff: 6.8,
      directWeGrade: '—',
      directWeHEff: null,
      wdGrade: 'A',
      wdHEff: 3.5,
      weGrade: 'B',
      weHEff: 5.5,
      wdCountRaw: 60,
      satCountRaw: 30,
      sunCountRaw: 30,
      usesTransfers: true,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(1);
    expect(result?.source).toBe('multihop');
  });

  it('rejects marginal transfer gains against dominant direct service', async () => {
    mockState.directTrip = makeTrip('direct', {
      directWdGrade: 'B',
      directWdHEff: 4.1,
      directWeGrade: 'C',
      directWeHEff: 15.0,
      wdGrade: 'B',
      wdHEff: 4.1,
      weGrade: 'C',
      weHEff: 15.0,
      wdCountRaw: 40,
      satCountRaw: 20,
      sunCountRaw: 20,
      usesTransfers: false,
    });
    mockState.multihopTrip = makeTrip('multihop', {
      directWdGrade: 'B',
      directWdHEff: 4.1,
      directWeGrade: 'C',
      directWeHEff: 15.0,
      wdGrade: 'A',
      wdHEff: 3.9,
      weGrade: 'C',
      weHEff: 15.0,
      wdCountRaw: 55,
      satCountRaw: 20,
      sunCountRaw: 20,
      usesTransfers: true,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(1);
    expect(result?.source).toBe('direct');
  });

  it('skips evaluateMultihopTrip when direct-only is A (24/7) on both weekday and weekend', async () => {
    mockState.directTrip = makeTrip('direct', {
      directWdGrade: 'A',
      directWdHEff: 3.0,
      directWeGrade: 'A',
      directWeHEff: 3.0,
      wdGrade: 'A',
      wdHEff: 3.0,
      weGrade: 'A',
      weHEff: 3.0,
      directWd247: true,
      directWe247: true,
      wd247: true,
      we247: true,
      wdCountRaw: 120,
      satCountRaw: 90,
      sunCountRaw: 90,
      usesTransfers: false,
    });

    const result = await resolveOrEvaluateTripEdge(req, ORIG_ID, DEST_ID);
    expect(mockState.multihopCalls).toBe(0);
    expect(result?.source).toBe('direct');
  });
});
