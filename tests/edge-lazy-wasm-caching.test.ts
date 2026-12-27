import {describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {
  AgenciesDirectoryData,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {WasmShardEvaluator} from '../src/core/wasm-evaluator.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';

const ORIG_ID = createEphemeralTestEntityId();
const DEST_ID = createEphemeralTestEntityId();
const LEGACY_NON_UUID_SLUG = 'usbrl-legacy-non-uuid';

const requestedJsonKeys = vi.hoisted(() => [] as string[]);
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

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('../src/data/edge-storage.js', async () => {
  const {createEdgeStorageMock} = await import('./edge-storage-mock.js');
  const mock = createEdgeStorageMock(storageState);
  return {
    ...mock,
    loadEdgeJson: async <T>(r: Request, rel: string): Promise<T | null> => {
      requestedJsonKeys.push(rel);
      return (await mock.loadEdgeJson(r, rel)) as T | null;
    },
    resolveEdgeSnapshotEpoch: async () =>
      storageState.index?.generatedAt ?? '',
  };
});

const day = {
  countRaw: 40, countActive: 40, tFastMin: 30, wMin: 1050, mMin: 390, hEff: 20,
  sumSqMin2: null, grade: 'B' as const, displayGrade: 'B' as const, is247: false,
  maxRawGapMin: 30, excisedWindow: [0, 300] as [number, number],
  minDurMin: 30, medianDurMin: 32, directKept: 40, transferKept: 0,
  overtakenDropped: 0, durCapDropped: 0, departuresMod1440: [420, 480, 600, 720, 1020, 1180, 1260],
};

const summary = {
  weekdayGrade: 'B' as const, weekdayHEff: 20, weekendGrade: 'C' as const, weekendHEff: 30,
  directWeekdayGrade: 'B' as const, directWeekdayHEff: 20,
  directWeekendGrade: 'C' as const, directWeekendHEff: 30,
  is247Weekday: false, is247Weekend: false, condenseDaily: false,
};

const stationFixture: StationHubSnapshot = {
  code: 'CTB', slug: ORIG_ID, name: 'Burlingame', city: 'Burlingame',
  citySlug: 'burlingame-ca', location: 'Burlingame, CA',
  services: [{slug: 'caltrain', name: 'Caltrain', mode: 'RAIL'}],
  sampleDates: {Caltrain: '2026-12-09'},
  bestByTier: {Urban: null, Regional: null, 'Inter-City': null, 'Long-Distance': null},
  destinations: [{
    destSlug: DEST_ID, destName: 'Sunnyvale', distanceKm: 30, tier: 'Regional',
    durMin: 32, operator: 'Caltrain', operatorSlug: 'caltrain', mode: 'RAIL',
    wdGrade: 'B', wdHEff: 20, weGrade: 'C', weHEff: 30, wdCount: 40, weCount: 25, isPartWeek: false,
  }],
};

const tripFixture: TripSnapshot = {
  originCode: 'CTB', originSlug: ORIG_ID, originName: 'Burlingame',
  destCode: 'SNV', destSlug: DEST_ID, destName: 'Sunnyvale',
  distanceKm: 30, distanceSource: 'haversine', tier: 'Regional', sourceKind: 'gtfs',
  operators: ['Caltrain'], modes: ['RAIL'], fastestDurMin: 30, medianDurMin: 32,
  dates: {weekday: '2026-12-09', saturday: '2026-12-12', sunday: '2026-12-13'},
  source: 'GTFS',
  combined: {slug: 'combined', name: 'Combined', tagline: 'Combined', weekday: day, saturday: day, sunday: day, summary},
  tiers: [],
  directOnlySummary: summary,
};

function makeIndex(generatedAt: string): SiteIndex {
  return {
    generatedAt,
    specVersion: '0.4',
    stations: [
      {
        code: 'CTB', slug: ORIG_ID, name: 'Burlingame', city: 'Burlingame', citySlug: 'burlingame-ca',
        location: 'Burlingame, CA', services: ['Caltrain'], modes: ['RAIL'], destinationCount: 1,
        weekdayTrips: 40, feeds: ['caltrain'], feedStops: {caltrain: 'burlingame'}, aliases: ['burlingame'], isFeatured: true,
      },
      {
        code: 'SNV', slug: DEST_ID, name: 'Sunnyvale', city: 'Sunnyvale', citySlug: 'sunnyvale-ca',
        location: 'Sunnyvale, CA', services: ['Caltrain'], modes: ['RAIL'], destinationCount: 1,
        weekdayTrips: 40, feeds: ['caltrain'], feedStops: {caltrain: 'sunnyvale'}, aliases: ['sunnyvale'], isFeatured: true,
      },
      {
        code: 'LEG', slug: LEGACY_NON_UUID_SLUG, name: 'Legacy Non-UUID', city: 'Nowhere', citySlug: 'nowhere',
        location: 'Nowhere', services: ['Caltrain'], modes: ['RAIL'], destinationCount: 0,
        weekdayTrips: 10, feeds: ['caltrain'], feedStops: {caltrain: 'legacy'}, isFeatured: false,
      },
    ],
    featuredTrips: [{
      tripSlug: `${ORIG_ID}__${DEST_ID}`, originCode: 'CTB', originSlug: ORIG_ID, originName: 'Burlingame',
      destCode: 'SNV', destSlug: DEST_ID, destName: 'Sunnyvale', distanceKm: 30, tier: 'Regional',
      wdGrade: 'B', weGrade: 'C', operators: ['Caltrain'], hasTiers: false,
    }],
  };
}

describe('Lazy WASM evaluation and snapshot-epoch CDN caching (Issue #360)', () => {
  it('avoids stations/*.json and trips/*.json reads, emits epoch ETags + CDN headers + 304, and rotates ETag on epoch change', async () => {
    const shards = new Set<string>();
    const fakeEvaluator = {
      loadShard: (fid: string) => shards.add(fid),
      hasShard: (fid: string) => shards.has(fid),
      clearShards: () => shards.clear(),
      supportedShardSchemaVersion: () => 3,
      supportedTransferGraphSchemaVersion: () => 1,
      isShardSchemaSupported: (v: number) => v === 3,
      isTransferGraphSchemaSupported: (v: number) => v === 1,
      assertSnapshotCompatible: () => {},
      loadTransferGraph: () => {},
      hasTransferGraph: () => false,
      loadTransferGraphRegion: () => {},
      hasTransferGraphRegion: () => false,
      setStationImportance: () => {},
      evaluateStationHub: () => stationFixture,
      evaluateTrip: () => tripFixture,
      evaluateMultihopTrip: () => tripFixture,
      evaluateRawOd: () => null,
    } as unknown as Awaited<ReturnType<typeof WasmShardEvaluator.fromModule>>;
    const spy = vi
      .spyOn(WasmShardEvaluator, 'fromModule')
      .mockResolvedValue(fakeEvaluator);

    try {
      storageState.index = makeIndex('2026-12-09T00:00:00.000Z');
      storageState.bytesMap.set(
        'feeds/caltrain.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      // Even if legacy precompiled files existed in storage, routes must ignore them.
      storageState.jsonMap.set(`stations/${ORIG_ID}.json`, stationFixture);
      storageState.jsonMap.set(
        `trips/${ORIG_ID}__${DEST_ID}.json`,
        tripFixture,
      );
      requestedJsonKeys.length = 0;

      const stationApi =
        await import('../src/pages/api/v1/station/[stationSlug].js');
      const tripApi =
        await import('../src/pages/api/v1/trip/[originSlug]/[destSlug].js');
      const stationBadge =
        await import('../src/pages/badge/station/[stationSlug].svg.js');
      const tripBadge =
        await import('../src/pages/badge/trip/[originSlug]/[destSlug].svg.js');
      const stationOg =
        await import('../src/pages/og/station/[stationSlug].png.js');
      const tripOg =
        await import('../src/pages/og/trip/[originSlug]/[destSlug].png.js');

      const endpoints: Array<{
        name: string;
        url: string;
        params: Record<string, string>;
        handler: (ctx: never) => Promise<Response>;
      }> = [
        {
          name: 'api-station',
          url: `https://waitgrade.org/api/v1/station/${ORIG_ID}`,
          params: {stationSlug: ORIG_ID},
          handler: stationApi.GET as never,
        },
        {
          name: 'api-trip',
          url: `https://waitgrade.org/api/v1/trip/${ORIG_ID}/${DEST_ID}`,
          params: {originSlug: ORIG_ID, destSlug: DEST_ID},
          handler: tripApi.GET as never,
        },
        {
          name: 'badge-station',
          url: `https://waitgrade.org/badge/station/${ORIG_ID}.svg`,
          params: {stationSlug: ORIG_ID},
          handler: stationBadge.GET as never,
        },
        {
          name: 'badge-trip',
          url: `https://waitgrade.org/badge/trip/${ORIG_ID}/${DEST_ID}.svg`,
          params: {originSlug: ORIG_ID, destSlug: DEST_ID},
          handler: tripBadge.GET as never,
        },
        {
          name: 'og-station',
          url: `https://waitgrade.org/og/station/${ORIG_ID}.png`,
          params: {stationSlug: ORIG_ID},
          handler: stationOg.GET as never,
        },
        {
          name: 'og-trip',
          url: `https://waitgrade.org/og/trip/${ORIG_ID}/${DEST_ID}.png`,
          params: {originSlug: ORIG_ID, destSlug: DEST_ID},
          handler: tripOg.GET as never,
        },
      ];

      const epochOneEtags = new Map<string, string>();
      for (const ep of endpoints) {
        const res = await ep.handler({
          request: new Request(ep.url),
          params: ep.params,
          url: new URL(ep.url),
        } as never);
        expect(res.status, ep.name).toBe(200);
        const etag = res.headers.get('ETag');
        expect(etag, ep.name).toMatch(/^"wg-[0-9a-f]{24}"$/);
        const cc = res.headers.get('Cache-Control') ?? '';
        expect(cc, ep.name).toContain('s-maxage=86400');
        expect(cc, ep.name).toContain('stale-while-revalidate=604800');
        expect(res.headers.get('CDN-Cache-Control'), ep.name).toBe(
          'public, max-age=86400, stale-while-revalidate=604800',
        );
        epochOneEtags.set(ep.name, etag as string);

        const res304 = await ep.handler({
          request: new Request(ep.url, {
            headers: {'If-None-Match': etag as string},
          }),
          params: ep.params,
          url: new URL(ep.url),
        } as never);
        expect(res304.status, `${ep.name} 304`).toBe(304);
      }

      // Zero R2/ASSETS reads for retired precompiled snapshot paths
      const precompiledReads = requestedJsonKeys.filter(
        (k) => k.startsWith('stations/') || k.startsWith('trips/'),
      );
      expect(precompiledReads).toEqual([]);

      // Alias lookup still works on API endpoints
      const aliasRes = await stationApi.GET({
        request: new Request('https://waitgrade.org/api/v1/station/burlingame'),
        params: {stationSlug: 'burlingame'},
        url: new URL('https://waitgrade.org/api/v1/station/burlingame'),
      } as never);
      expect(aliasRes.status).toBe(200);
      expect(aliasRes.headers.get('ETag')).toBe(
        epochOneEtags.get('api-station'),
      );

      // Non-canonical station IDs are rejected before lazy WASM evaluation
      const legacyRes = await stationApi.GET({
        request: new Request(
          `https://waitgrade.org/api/v1/station/${LEGACY_NON_UUID_SLUG}`,
        ),
        params: {stationSlug: LEGACY_NON_UUID_SLUG},
        url: new URL(
          `https://waitgrade.org/api/v1/station/${LEGACY_NON_UUID_SLUG}`,
        ),
      } as never);
      expect(legacyRes.status).toBe(404);

      // Advancing meta.generatedAt (snapshot epoch) rotates ETags across every endpoint
      storageState.index = makeIndex('2026-12-10T00:00:00.000Z');
      for (const ep of endpoints) {
        const res = await ep.handler({
          request: new Request(ep.url),
          params: ep.params,
          url: new URL(ep.url),
        } as never);
        expect(res.status, `${ep.name} epoch2`).toBe(200);
        expect(res.headers.get('ETag'), `${ep.name} rotated`).not.toBe(
          epochOneEtags.get(ep.name),
        );
      }
    } finally {
      spy.mockRestore();
      storageState.index = null;
      storageState.jsonMap.clear();
      storageState.bytesMap.clear();
    }
  });
});
