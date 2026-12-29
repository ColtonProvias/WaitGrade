import {describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {
  AgenciesDirectoryData,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  SiteIndex,
} from '../src/core/types.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';
import {
  buildSampleLineAgencies,
  buildSampleLineEntityIndex,
  buildSampleLineFixture,
  buildSampleStationFixture,
  buildSampleTripFixture,
  spyOnLazyWasm,
} from './lazy-wasm-fixtures.js';

const ORIG_ID = createEphemeralTestEntityId();
const DEST_ID = createEphemeralTestEntityId();
const AGENCY_ID = createEphemeralTestEntityId();
const LINE_ID = createEphemeralTestEntityId();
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
    resolveEdgeSnapshotEpoch: async () => storageState.index?.generatedAt ?? '',
  };
});

const stationFixture = buildSampleStationFixture(ORIG_ID, DEST_ID, 'Sunnyvale');
const tripFixture = buildSampleTripFixture(ORIG_ID, DEST_ID);
const lineFixture = buildSampleLineFixture(LINE_ID, AGENCY_ID);

function makeIndex(generatedAt: string): SiteIndex {
  return {
    generatedAt,
    specVersion: '0.4',
    stations: [
      {
        code: 'CTB',
        slug: ORIG_ID,
        name: 'Burlingame',
        city: 'Burlingame',
        citySlug: 'burlingame-ca',
        location: 'Burlingame, CA',
        services: ['Caltrain'],
        modes: ['RAIL'],
        destinationCount: 1,
        weekdayTrips: 40,
        feeds: ['caltrain'],
        feedStops: {caltrain: 'burlingame'},
        aliases: ['burlingame'],
        isFeatured: true,
      },
      {
        code: 'SNV',
        slug: DEST_ID,
        name: 'Sunnyvale',
        city: 'Sunnyvale',
        citySlug: 'sunnyvale-ca',
        location: 'Sunnyvale, CA',
        services: ['Caltrain'],
        modes: ['RAIL'],
        destinationCount: 1,
        weekdayTrips: 40,
        feeds: ['caltrain'],
        feedStops: {caltrain: 'sunnyvale'},
        aliases: ['sunnyvale'],
        isFeatured: true,
      },
      {
        code: 'LEG',
        slug: LEGACY_NON_UUID_SLUG,
        name: 'Legacy Non-UUID',
        city: 'Nowhere',
        citySlug: 'nowhere',
        location: 'Nowhere',
        services: ['Caltrain'],
        modes: ['RAIL'],
        destinationCount: 0,
        weekdayTrips: 10,
        feeds: ['caltrain'],
        feedStops: {caltrain: 'legacy'},
        isFeatured: false,
      },
    ],
    featuredTrips: [
      {
        tripSlug: `${ORIG_ID}__${DEST_ID}`,
        originCode: 'CTB',
        originSlug: ORIG_ID,
        originName: 'Burlingame',
        destCode: 'SNV',
        destSlug: DEST_ID,
        destName: 'Sunnyvale',
        distanceKm: 30,
        tier: 'Regional',
        wdGrade: 'B',
        weGrade: 'C',
        operators: ['Caltrain'],
        hasTiers: false,
      },
    ],
  };
}

describe('Lazy WASM evaluation and snapshot-epoch CDN caching (Issue #360 & #362)', () => {
  it('avoids stations/*.json, trips/*.json, and lines/*.json reads, emits epoch ETags + CDN headers + 304, and rotates ETag on epoch change', async () => {
    const shards = new Set<string>();
    const spy = spyOnLazyWasm({
      station: stationFixture,
      trip: tripFixture,
      line: lineFixture,
      shards,
    });

    try {
      storageState.index = makeIndex('2026-12-09T00:00:00.000Z');
      storageState.entityIndex = buildSampleLineEntityIndex(AGENCY_ID, LINE_ID);
      storageState.agencies = buildSampleLineAgencies(
        AGENCY_ID,
        '2026-12-09T00:00:00.000Z',
      );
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
      storageState.jsonMap.set(`lines/${LINE_ID}.json`, lineFixture);
      requestedJsonKeys.length = 0;

      const stationApi =
        await import('../src/pages/api/v1/station/[stationSlug].js');
      const tripApi =
        await import('../src/pages/api/v1/trip/[originSlug]/[destSlug].js');
      const lineApi = await import('../src/pages/api/v1/line/[lineId].js');
      const linePairApi =
        await import('../src/pages/api/v1/line/[feedId]/[lineSlug].js');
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
          name: 'api-line',
          url: `https://waitgrade.org/api/v1/line/${LINE_ID}`,
          params: {lineId: LINE_ID},
          handler: lineApi.GET as never,
        },
        {
          name: 'api-line-pair',
          url: 'https://waitgrade.org/api/v1/line/caltrain/mainline',
          params: {feedId: 'caltrain', lineSlug: 'mainline'},
          handler: linePairApi.GET as never,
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
        (k) =>
          k.startsWith('stations/') ||
          k.startsWith('trips/') ||
          k.startsWith('lines/'),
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

      const tripAliasUrl =
        'https://waitgrade.org/api/v1/trip/burlingame/sunnyvale';
      const tripAliasRes = await tripApi.GET({
        request: new Request(tripAliasUrl),
        params: {originSlug: 'burlingame', destSlug: 'sunnyvale'},
        url: new URL(tripAliasUrl),
      } as never);
      expect(tripAliasRes.status).toBe(200);
      expect(await tripAliasRes.json()).toMatchObject({
        originSlug: ORIG_ID,
        destSlug: DEST_ID,
      });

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
      const legacyTripUrl = `https://waitgrade.org/api/v1/trip/${LEGACY_NON_UUID_SLUG}/${DEST_ID}`;
      const legacyTripRes = await tripApi.GET({
        request: new Request(legacyTripUrl),
        params: {originSlug: LEGACY_NON_UUID_SLUG, destSlug: DEST_ID},
        url: new URL(legacyTripUrl),
      } as never);
      expect(legacyTripRes.status).toBe(404);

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

      const call = (
        h: (ctx: never) => Promise<Response>,
        u: string,
        p: Record<string, string>,
      ) => h({request: new Request(u), params: p, url: new URL(u)} as never);

      // Without WAITGRADE_FIXTURE_SNAPSHOTS=1, missing feedStops must NOT read stations/*.json or trips/*.json
      requestedJsonKeys.length = 0;
      const baseIndex = makeIndex('2026-12-10T00:00:00.000Z');
      storageState.index = {
        ...baseIndex,
        stations: baseIndex.stations.map(({feedStops: _, ...rest}) => rest),
      };
      expect(
        (
          await call(
            stationApi.GET as never,
            `https://waitgrade.org/api/v1/station/${ORIG_ID}`,
            {stationSlug: ORIG_ID},
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            tripApi.GET as never,
            `https://waitgrade.org/api/v1/trip/${ORIG_ID}/${DEST_ID}`,
            {originSlug: ORIG_ID, destSlug: DEST_ID},
          )
        ).status,
      ).toBe(404);
      expect(
        requestedJsonKeys.filter(
          (k) =>
            k.startsWith('stations/') ||
            k.startsWith('trips/') ||
            k.startsWith('lines/'),
        ),
      ).toEqual([]);
    } finally {
      spy.mockRestore();
      storageState.index = null;
      storageState.entityIndex = null;
      storageState.agencies = null;
      storageState.jsonMap.clear();
      storageState.bytesMap.clear();
    }
  });
});
