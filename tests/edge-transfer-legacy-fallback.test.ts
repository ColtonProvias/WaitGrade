/**
 * @fileoverview Tests that trip evaluation falls back to the legacy monolithic
 * `transfers.capnp.bin` when the snapshot lists no transfer regions.
 */

import {describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {
  AgenciesDirectoryData,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  SiteIndex,
  TripSnapshot,
} from '../src/core/types.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';

const storageState = vi.hoisted(() => ({
  index: null as SiteIndex | null,
  entityIndex: null as EntityIndex | null,
  agencies: null as AgenciesDirectoryData | null,
  feedState: null as edgeStorageModule.EdgeFeedState | null,
  changelog: null as ChangelogData | null,
  geoIndex: null as GeoIndex | null,
  jsonMap: new Map<string, unknown>(),
  bytesMap: new Map<string, Uint8Array>(),
}));
const requestedBytes = vi.hoisted(() => [] as string[]);

vi.mock('cloudflare:workers', () => ({env: {}}));
// No transferRegions in the trip context: this is a legacy snapshot.
vi.mock('../src/data/edge-storage.js', async () => {
  const {createEdgeStorageMock} = await import('./edge-storage-mock.js');
  const mock = createEdgeStorageMock(storageState);
  return {
    ...mock,
    loadEdgeBytes: async (r: Request, rel: string) => {
      requestedBytes.push(rel);
      return mock.loadEdgeBytes(r, rel);
    },
  };
});

const ORIG_ID = createEphemeralTestEntityId();
const DEST_ID = createEphemeralTestEntityId();

describe('legacy transfer graph fallback', () => {
  it('loads transfers.capnp.bin, not per-region graphs, when the snapshot lists no transfer regions', async () => {
    const {WasmShardEvaluator} = await import('../src/core/wasm-evaluator.js');
    const loadedShards = new Set<string>();
    const loadedRegions = new Set<string>();
    let hasGraph = false;

    const day = {
      countRaw: 1,
      countActive: 1,
      tFastMin: 40,
      wMin: 30,
      mMin: 30,
      hEff: 60,
      sumSqMin2: null,
      grade: 'C' as const,
      displayGrade: 'C' as const,
      is247: false,
      maxRawGapMin: 60,
      excisedWindow: null,
      minDurMin: 40,
      medianDurMin: 40,
      directKept: 0,
      transferKept: 1,
      overtakenDropped: 0,
      durCapDropped: 0,
      departuresMod1440: [480],
    };
    const summary = {
      weekdayGrade: 'C' as const,
      weekdayHEff: 60,
      weekendGrade: 'C' as const,
      weekendHEff: 60,
      directWeekdayGrade: '—' as const,
      directWeekdayHEff: null,
      directWeekendGrade: '—' as const,
      directWeekendHEff: null,
      is247Weekday: false,
      is247Weekend: false,
      condenseDaily: true,
    };
    const dates = {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    };
    const snap: TripSnapshot = {
      originCode: 'USSJC-SNV',
      originSlug: ORIG_ID,
      originName: 'Sunnyvale',
      destCode: 'USSFO-SFO',
      destSlug: DEST_ID,
      destName: 'SFO Airport',
      distanceKm: 30,
      distanceSource: 'haversine',
      tier: 'Regional',
      sourceKind: 'gtfs',
      operators: ['Caltrain', 'BART'],
      modes: ['RAIL', 'METRO'],
      fastestDurMin: 40,
      medianDurMin: 40,
      dates,
      source: 'test',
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

    const fakeEvaluator = {
      loadShard: (fid: string) => {
        loadedShards.add(fid);
      },
      hasShard: (fid: string) => loadedShards.has(fid),
      clearShards: () => {
        loadedShards.clear();
        loadedRegions.clear();
        hasGraph = false;
      },
      supportedShardSchemaVersion: () => 3,
      supportedTransferGraphSchemaVersion: () => 2,
      isShardSchemaSupported: (v: number) => v === 3,
      isTransferGraphSchemaSupported: (v: number) => v === 2,
      assertSnapshotCompatible: () => {},
      loadTransferGraph: () => {
        hasGraph = true;
      },
      hasTransferGraph: () => hasGraph,
      loadTransferGraphRegion: (region: string) => {
        loadedRegions.add(region);
      },
      hasTransferGraphRegion: (region: string) => loadedRegions.has(region),
      setStationImportance: () => {},
      evaluateMultihopTrip: () => snap,
    } as unknown as Awaited<ReturnType<typeof WasmShardEvaluator.fromModule>>;
    const spy = vi
      .spyOn(WasmShardEvaluator, 'fromModule')
      .mockResolvedValue(fakeEvaluator);

    try {
      const station = (
        code: string,
        slug: string,
        name: string,
        feed: string,
        stopId: string,
      ) => ({
        code,
        slug,
        aliases: [code.toLowerCase()],
        name,
        city: name,
        citySlug: slug,
        location: name,
        services: [feed],
        modes: ['RAIL' as const],
        destinationCount: 1,
        weekdayTrips: 50,
        feeds: [feed],
        feedStops: {[feed]: stopId},
        isFeatured: true,
      });
      storageState.index = {
        generatedAt: '2026-12-09T00:00:00.000Z',
        specVersion: '0.4',
        feedGraph: {caltrain: ['bart'], bart: ['caltrain']},
        feedMeta: {
          caltrain: {
            name: 'Caltrain',
            dates,
            stopCount: 30,
            tripCount: 244,
            region: 'bay-area',
          },
          bart: {
            name: 'BART',
            dates,
            stopCount: 50,
            tripCount: 2689,
            region: 'bay-area',
          },
        },
        stations: [
          station('USSJC-SNV', ORIG_ID, 'Sunnyvale', 'caltrain', 'sunnyvale'),
          station('USSFO-SFO', DEST_ID, 'SFO Airport', 'bart', 'SFIA'),
        ],
        featuredTrips: [],
      } as unknown as SiteIndex;
      storageState.bytesMap.set('transfers.capnp.bin', new Uint8Array([1]));
      for (const fid of ['caltrain', 'bart']) {
        storageState.bytesMap.set(
          `feeds/${fid}.schedule.capnp.bin`,
          new Uint8Array([1]),
        );
      }

      const edge = await import('../src/data/edge.js');
      const result = await edge.resolveOrEvaluateTripEdge(
        new Request('https://waitgrade.org/trip/ussjc-snv/ussfo-sfo'),
        'ussjc-snv',
        'ussfo-sfo',
      );

      expect(result).toEqual(snap);
      expect(hasGraph).toBe(true);
      expect(Array.from(loadedRegions)).toEqual([]);
      expect(requestedBytes).toContain('transfers.capnp.bin');
      expect(requestedBytes.filter((k) => k.startsWith('transfers/'))).toEqual(
        [],
      );
    } finally {
      spy.mockRestore();
      vi.resetModules();
      storageState.index = null;
      storageState.bytesMap.clear();
      requestedBytes.length = 0;
    }
  });
});
