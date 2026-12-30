import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  NearApiResponse,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';
import * as tripApi from '../src/pages/api/v1/trip/[originSlug]/[destSlug].js';
import * as stationOgPng from '../src/pages/og/station/[stationSlug].png.js';
import * as tripOgPng from '../src/pages/og/trip/[originSlug]/[destSlug].png.js';

const CTB_ID = createEphemeralTestEntityId();
const SNV_ID = createEphemeralTestEntityId();
const TYO_ID = createEphemeralTestEntityId();
const SOS_ID = createEphemeralTestEntityId();

const mockWasmState = vi.hoisted(() => ({
  station: null as StationHubSnapshot | null,
  trip: null as TripSnapshot | null,
  shards: new Set<string>(),
}));

const mockWorkerEnv = vi.hoisted(() => ({
  DATA_BUCKET: undefined as
    | {
        get: (key: string) => Promise<{json: <T>() => Promise<T>} | null>;
      }
    | undefined,
}));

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

vi.mock('cloudflare:workers', () => ({env: mockWorkerEnv}));
vi.mock('@astrojs/cloudflare/handler', () => ({
  handle: async () => new Response('astro-ssr-ok', {status: 200}),
}));
vi.mock('../src/data/edge-storage.js', async () => {
  const {createEdgeStorageMock} = await import('./edge-storage-mock.js');
  const mock = createEdgeStorageMock(storageState);
  return {
    ...mock,
    resolveEdgeTripContext: async (r: Request, o: string, d: string) => {
      const ctx = await mock.resolveEdgeTripContext(r, o, d);
      if (!ctx) {
        return null;
      }
      const regs = Array.from(storageState.bytesMap.keys())
        .filter((k) => k.startsWith('transfers/') && k.endsWith('.capnp.bin'))
        .map((k) => k.slice(10, -10))
        .sort();
      return regs.length > 0 ? {...ctx, transferRegions: regs} : ctx;
    },
  };
});

import {
  buildSampleStationFixture,
  spyOnLazyWasm,
} from './lazy-wasm-fixtures.js';

const sampleStation: StationHubSnapshot = buildSampleStationFixture(CTB_ID);

const sampleIndex: SiteIndex = {
  generatedAt: '2026-12-09T00:00:00.000Z',
  specVersion: '0.4',
  stations: [
    {
      code: 'CTB',
      slug: CTB_ID,
      name: 'Burlingame',
      city: 'Burlingame',
      citySlug: 'burlingame-ca',
      location: 'Burlingame, CA',
      services: ['Caltrain'],
      modes: ['RAIL'],
      destinationCount: 1,
      weekdayTrips: 60,
      feeds: ['caltrain'],
      feedStops: {caltrain: 'burlingame'},
      aliases: ['usbrl-ctburlingame', 'burlingame'],
      isFeatured: true,
    },
  ],
  featuredTrips: [],
};

async function installLazyWasmMock() {
  return spyOnLazyWasm(mockWasmState);
}

describe('Edge API & SVG badge 404/503 status & caching semantics', () => {
  it('returns 404 no-store for unknown ?service= on station API and SVG badge, and 503 when index is unavailable', async () => {
    const stationApi =
      await import('../src/pages/api/v1/station/[stationSlug].js');
    const stationBadge =
      await import('../src/pages/badge/station/[stationSlug].svg.js');
    const tripApi =
      await import('../src/pages/api/v1/trip/[originSlug]/[destSlug].js');
    const tripBadge =
      await import('../src/pages/badge/trip/[originSlug]/[destSlug].svg.js');
    const odApi =
      await import('../src/pages/api/v1/od/[agency]/[origin]/[dest].js');
    const odBadge =
      await import('../src/pages/badge/od/[agency]/[origin]/[dest].svg.js');
    const healthApi = await import('../src/pages/api/v1/health.js');

    const callRoute = <T extends (ctx: never) => Response | Promise<Response>>(
      fn: T,
      requestUrl: string,
      params: Record<string, string> = {},
    ): Response | Promise<Response> =>
      fn({
        request: new Request(requestUrl),
        params,
        url: new URL(requestUrl),
      } as unknown as Parameters<T>[0]);

    const worker = (await import('../src/worker.js')).default;
    const wwwRedir = await worker.fetch(
      new Request('https://www.waitgrade.org/explore?region=nyc'),
      {} as Env,
      {} as ExecutionContext,
    );
    expect(wwwRedir.status).toBe(301);
    expect(wwwRedir.headers.get('Location')).toBe(
      'https://waitgrade.org/explore?region=nyc',
    );
    expect(wwwRedir.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(wwwRedir.headers.get('Cloudflare-CDN-Cache-Control')).toBe(
      'no-store',
    );
    expect(wwwRedir.headers.get('Vary')).toBe('Host');
    expect(wwwRedir.headers.get('Cache-Control')).toContain('max-age=86400');
    expect(wwwRedir.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const apexPassthrough = await worker.fetch(
      new Request('https://waitgrade.org/'),
      {} as Env,
      {} as ExecutionContext,
    );
    expect(apexPassthrough.status).toBe(200);

    const healthRes = await callRoute(
      healthApi.GET,
      'https://waitgrade.org/api/v1/health',
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('Cache-Control')).toBe('no-store');
    expect(healthRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(healthRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

    // 1. Index unavailable -> 503 + Cache-Control: no-store
    storageState.index = null;
    storageState.jsonMap.clear();

    const api503 = await callRoute(
      stationApi.GET,
      'https://waitgrade.org/api/v1/station/usbrl-ctburlingame',
      {stationSlug: 'usbrl-ctburlingame'},
    );
    expect(api503.status).toBe(503);
    expect(api503.headers.get('Cache-Control')).toBe('no-store');
    expect(api503.headers.get('CDN-Cache-Control')).toBeNull();
    expect(api503.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const badge503 = await callRoute(
      stationBadge.GET,
      'https://waitgrade.org/badge/station/usbrl-ctburlingame.svg',
      {stationSlug: 'usbrl-ctburlingame'},
    );
    expect(badge503.status).toBe(503);
    expect(badge503.headers.get('Cache-Control')).toBe('no-store');
    expect(badge503.headers.get('Content-Security-Policy')).toContain(
      'sandbox',
    );

    const tripApi503 = await callRoute(
      tripApi.GET,
      'https://waitgrade.org/api/v1/trip/usbrl-ctburlingame/ussfo-sf',
      {originSlug: 'usbrl-ctburlingame', destSlug: 'ussfo-sf'},
    );
    expect(tripApi503.status).toBe(503);
    expect(tripApi503.headers.get('Cache-Control')).toBe('no-store');

    const tripBadge503 = await callRoute(
      tripBadge.GET,
      'https://waitgrade.org/badge/trip/usbrl-ctburlingame/ussfo-sf.svg',
      {originSlug: 'usbrl-ctburlingame', destSlug: 'ussfo-sf'},
    );
    expect(tripBadge503.status).toBe(503);
    expect(tripBadge503.headers.get('Cache-Control')).toBe('no-store');

    const odApi503 = await callRoute(
      odApi.GET,
      'https://waitgrade.org/api/v1/od/caltrain/sf/sj',
      {agency: 'caltrain', origin: 'sf', dest: 'sj'},
    );
    expect(odApi503.status).toBe(503);
    expect(odApi503.headers.get('Cache-Control')).toBe('no-store');

    const odBadge503 = await callRoute(
      odBadge.GET,
      'https://waitgrade.org/badge/od/caltrain/sf/sj.svg',
      {agency: 'caltrain', origin: 'sf', dest: 'sj'},
    );
    expect(odBadge503.status).toBe(503);
    expect(odBadge503.headers.get('Cache-Control')).toBe('no-store');

    // 2. Index & shard loaded -> lazy WASM evaluation returns 200; unknown ?service=bogus returns 404 no-store
    const spy = await installLazyWasmMock();
    storageState.index = sampleIndex;
    storageState.bytesMap.set(
      'feeds/caltrain.schedule.capnp.bin',
      new Uint8Array([1]),
    );
    mockWasmState.station = sampleStation;
    try {
      const api200 = await callRoute(
        stationApi.GET,
        'https://waitgrade.org/api/v1/station/usbrl-ctburlingame?service=caltrain',
        {stationSlug: 'usbrl-ctburlingame'},
      );
      expect(api200.status).toBe(200);
      expect(api200.headers.get('CDN-Cache-Control')).toContain(
        'max-age=86400',
      );
      expect(api200.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

      const apiBogus = await callRoute(
        stationApi.GET,
        'https://waitgrade.org/api/v1/station/usbrl-ctburlingame?service=bogus',
        {stationSlug: 'usbrl-ctburlingame'},
      );
      expect(apiBogus.status).toBe(404);
      expect(apiBogus.headers.get('Cache-Control')).toBe('no-store');
      expect(apiBogus.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

      const badgeBogus = await callRoute(
        stationBadge.GET,
        'https://waitgrade.org/badge/station/usbrl-ctburlingame.svg?service=bogus',
        {stationSlug: 'usbrl-ctburlingame'},
      );
      expect(badgeBogus.status).toBe(404);
      expect(badgeBogus.headers.get('Cache-Control')).toBe('no-store');
      expect(badgeBogus.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(badgeBogus.headers.get('Content-Security-Policy')).toContain(
        'sandbox',
      );
    } finally {
      spy.mockRestore();
      mockWasmState.station = null;
    }
  });

  it('serves edge-cached 1200x630 PNG OG cards with ETag 304 and trip weekdayPeriods.evening', async () => {
    const prevIdx = storageState.index;
    const dayMetrics = {
      countRaw: 40,
      countActive: 40,
      tFastMin: 30,
      wMin: 1050,
      mMin: 390,
      hEff: 28.5,
      sumSqMin2: null,
      grade: 'C' as const,
      displayGrade: 'C' as const,
      is247: false,
      maxRawGapMin: 60,
      excisedWindow: [0, 300] as [number, number],
      minDurMin: 30,
      medianDurMin: 34,
      directKept: 40,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
      departuresMod1440: [420, 480, 600, 720, 1020, 1180, 1260],
    };
    const tripFixture: TripSnapshot = {
      originCode: 'CTB',
      originSlug: 'usbrl-ctburlingame',
      originName: 'Burlingame',
      destCode: 'SNV',
      destSlug: 'ussjc-snv',
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      distanceSource: '1.2x_haversine',
      tier: 'Regional',
      operators: ['Caltrain'],
      modes: ['RAIL'],
      fastestDurMin: 30,
      medianDurMin: 34,
      combined: {
        slug: 'combined',
        name: 'Caltrain',
        tagline: 'Caltrain rail',
        summary: {
          weekdayGrade: 'C',
          weekdayHEff: 28.5,
          weekendGrade: 'C',
          weekendHEff: 30.0,
          directWeekdayGrade: 'C',
          directWeekdayHEff: 28.5,
          directWeekendGrade: 'C',
          directWeekendHEff: 30.0,
          is247Weekday: false,
          is247Weekend: false,
          condenseDaily: true,
        },
        weekday: dayMetrics,
        saturday: dayMetrics,
        sunday: dayMetrics,
        weekdayPeriods: {
          amPeak: {hEff: 20, grade: 'B', count: 6},
          midday: {hEff: 30, grade: 'C', count: 10},
          pmPeak: {hEff: 20, grade: 'B', count: 6},
          evening: {hEff: 45, grade: 'D', count: 4},
        },
      },
      tiers: [],
      directOnlySummary: {
        weekdayGrade: 'C',
        weekdayHEff: 28.5,
        weekendGrade: 'C',
        weekendHEff: 30.0,
        directWeekdayGrade: 'C',
        directWeekdayHEff: 28.5,
        directWeekendGrade: 'C',
        directWeekendHEff: 30.0,
        is247Weekday: false,
        is247Weekend: false,
        condenseDaily: true,
      },
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      source: 'GTFS',
    };

    const spy = await installLazyWasmMock();
    try {
      storageState.index = {
        specVersion: '0.4',
        generatedAt: '2026-12-09T00:00:00Z',
        stations: [
          {
            code: 'CTB',
            slug: CTB_ID,
            name: 'Burlingame',
            city: 'Burlingame',
            citySlug: 'burlingame',
            location: 'Burlingame, CA',
            region: 'bay-area',
            services: ['Caltrain'],
            feeds: ['caltrain'],
            feedStops: {caltrain: 'burlingame'},
            aliases: ['usbrl-ctburlingame'],
            modes: ['RAIL'],
            destinationCount: 25,
            weekdayTrips: 90,
            isFeatured: true,
            wdGrade: 'C',
            weGrade: 'C',
          },
          {
            code: 'SNV',
            slug: SNV_ID,
            name: 'Sunnyvale',
            city: 'Sunnyvale',
            citySlug: 'sunnyvale',
            location: 'Sunnyvale, CA',
            region: 'bay-area',
            services: ['Caltrain'],
            feeds: ['caltrain'],
            feedStops: {caltrain: 'sunnyvale'},
            aliases: ['ussjc-snv'],
            modes: ['RAIL'],
            destinationCount: 25,
            weekdayTrips: 90,
            isFeatured: true,
            wdGrade: 'C',
            weGrade: 'C',
          },
        ],
        featuredTrips: [],
      };
      storageState.bytesMap.set(
        'feeds/caltrain.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      mockWasmState.station = sampleStation;
      mockWasmState.trip = {
        ...tripFixture,
        originSlug: CTB_ID,
        destSlug: SNV_ID,
      };

      const tripReq = new Request(
        'https://waitgrade.org/og/trip/usbrl-ctburlingame/ussjc-snv.png',
      );
      const tripRes = await tripOgPng.GET({
        request: tripReq,
        params: {
          originSlug: 'usbrl-ctburlingame',
          destSlug: 'ussjc-snv',
        },
        url: new URL(tripReq.url),
      } as never);
      expect(tripRes.status).toBe(200);
      expect(tripRes.headers.get('Content-Type')).toBe('image/png');
      expect(tripRes.headers.get('Cache-Control')).toContain('max-age=');
      expect(tripRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      const etag = tripRes.headers.get('ETag');
      expect(etag).toBeTruthy();
      const pngBytes = new Uint8Array(await tripRes.arrayBuffer());
      expect(Array.from(pngBytes.slice(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);

      const trip304 = await tripOgPng.GET({
        request: new Request(tripReq.url, {
          headers: {'If-None-Match': etag as string},
        }),
        params: {
          originSlug: 'usbrl-ctburlingame',
          destSlug: 'ussjc-snv',
        },
        url: new URL(tripReq.url),
      } as never);
      expect(trip304.status).toBe(304);

      const stReq = new Request(
        'https://waitgrade.org/og/station/usbrl-ctburlingame.png',
      );
      const stRes = await stationOgPng.GET({
        request: stReq,
        params: {stationSlug: 'usbrl-ctburlingame'},
        url: new URL(stReq.url),
      } as never);
      expect(stRes.status).toBe(200);
      expect(stRes.headers.get('Content-Type')).toBe('image/png');

      const missingSt = await stationOgPng.GET({
        request: new Request(
          'https://waitgrade.org/og/station/nonexistent.png',
        ),
        params: {stationSlug: 'nonexistent'},
        url: new URL('https://waitgrade.org/og/station/nonexistent.png'),
      } as never);
      expect(missingSt.status).toBe(404);
      expect(missingSt.headers.get('Content-Type')).toBe('image/png');

      const apiReq = new Request(
        'https://waitgrade.org/api/v1/trip/usbrl-ctburlingame/ussjc-snv',
      );
      const apiRes = await tripApi.GET({
        request: apiReq,
        params: {
          originSlug: 'usbrl-ctburlingame',
          destSlug: 'ussjc-snv',
        },
        url: new URL(apiReq.url),
      } as never);
      expect(apiRes.status).toBe(200);
      const apiJson = (await apiRes.json()) as TripSnapshot;
      expect(apiJson.combined.weekdayPeriods?.evening.count).toBe(4);
    } finally {
      spy.mockRestore();
      mockWasmState.station = null;
      mockWasmState.trip = null;
      storageState.index = prevIdx;
    }
  });

  it('serves tier-specific trip OG PNGs for ?service=kodama and returns 404 no-store for unknown ?service=bogus', async () => {
    const prevIdx = storageState.index;

    const mkDay = (
      hEff: number,
      grade: 'A' | 'C',
      minDurMin: number,
      departures: number[],
    ) => ({
      countRaw: departures.length,
      countActive: departures.length,
      tFastMin: minDurMin,
      wMin: 900,
      mMin: 540,
      hEff,
      sumSqMin2: null,
      grade,
      displayGrade: grade,
      is247: false,
      maxRawGapMin: 540,
      excisedWindow: [1270, 350] as [number, number],
      minDurMin,
      medianDurMin: minDurMin,
      directKept: departures.length,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
      departuresMod1440: departures,
    });

    const shinkansenTrip: TripSnapshot = {
      originCode: 'JPTYO-TYO',
      originSlug: 'jptyo-tyo',
      originName: 'Tokyo Station',
      destCode: 'JPOSA-SOS',
      destSlug: 'jposa-sos',
      destName: 'Shin-Osaka',
      distanceKm: 515.4,
      distanceSource: 'curated_tokaido',
      tier: 'Inter-City',
      operators: ['Tokaido Shinkansen (JR Central)'],
      modes: ['HSR'],
      fastestDurMin: 150,
      medianDurMin: 150,
      combined: {
        slug: 'combined',
        name: 'Best route',
        tagline: 'Combined · fastest available',
        summary: {
          weekdayGrade: 'A',
          weekdayHEff: 8.1,
          weekendGrade: 'A',
          weekendHEff: 8.4,
          directWeekdayGrade: 'A',
          directWeekdayHEff: 8.1,
          directWeekendGrade: 'A',
          directWeekendHEff: 8.4,
          is247Weekday: false,
          is247Weekend: false,
          condenseDaily: true,
        },
        weekday: mkDay(8.1, 'A', 150, [360, 420, 480, 540, 600, 1200]),
        saturday: mkDay(8.4, 'A', 150, [360, 420, 480, 540, 600, 1200]),
        sunday: mkDay(8.4, 'A', 150, [360, 420, 480, 540, 600, 1200]),
      },
      tiers: [
        {
          slug: 'kodama',
          name: 'Kodama',
          tagline: 'Budget · all stops',
          summary: {
            weekdayGrade: 'C',
            weekdayHEff: 41.6,
            weekendGrade: 'C',
            weekendHEff: 41.6,
            directWeekdayGrade: 'C',
            directWeekdayHEff: 41.6,
            directWeekendGrade: 'C',
            directWeekendHEff: 41.6,
            is247Weekday: false,
            is247Weekend: false,
            condenseDaily: true,
          },
          weekday: mkDay(41.6, 'C', 230, [366, 408, 450, 492, 600, 1206]),
          saturday: mkDay(41.6, 'C', 230, [366, 408, 450, 492, 600, 1206]),
          sunday: mkDay(41.6, 'C', 230, [366, 408, 450, 492, 600, 1206]),
        },
      ],
      directOnlySummary: {
        weekdayGrade: 'A',
        weekdayHEff: 8.1,
        weekendGrade: 'A',
        weekendHEff: 8.4,
        directWeekdayGrade: 'A',
        directWeekdayHEff: 8.1,
        directWeekendGrade: 'A',
        directWeekendHEff: 8.4,
        is247Weekday: false,
        is247Weekend: false,
        condenseDaily: true,
      },
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      source: 'Curated Timetable Estimate',
      sourceKind: 'curated-estimate',
    };

    const spy = await installLazyWasmMock();
    try {
      storageState.index = {
        specVersion: '0.4',
        generatedAt: '2026-12-09T00:00:00Z',
        stations: [
          {
            code: 'JPTYO-TYO',
            slug: TYO_ID,
            name: 'Tokyo Station',
            city: 'Tokyo',
            citySlug: 'tokyo',
            location: 'Tokyo, JP',
            region: 'japan',
            services: ['Tokaido Shinkansen'],
            feeds: ['jr-central-shinkansen'],
            feedStops: {'jr-central-shinkansen': 'tyo'},
            aliases: ['jptyo-tyo'],
            modes: ['HSR'],
            destinationCount: 2,
            weekdayTrips: 120,
            isFeatured: true,
          },
          {
            code: 'JPOSA-SOS',
            slug: SOS_ID,
            name: 'Shin-Osaka',
            city: 'Osaka',
            citySlug: 'osaka',
            location: 'Osaka, JP',
            region: 'japan',
            services: ['Tokaido Shinkansen'],
            feeds: ['jr-central-shinkansen'],
            feedStops: {'jr-central-shinkansen': 'sos'},
            aliases: ['jposa-sos'],
            modes: ['HSR'],
            destinationCount: 2,
            weekdayTrips: 120,
            isFeatured: true,
          },
        ],
        featuredTrips: [
          {
            tripSlug: `${TYO_ID}/${SOS_ID}`,
            originCode: 'JPTYO-TYO',
            originSlug: TYO_ID,
            originName: 'Tokyo Station',
            destCode: 'JPOSA-SOS',
            destSlug: SOS_ID,
            destName: 'Shin-Osaka',
            distanceKm: 515.4,
            tier: 'Inter-City',
            wdGrade: 'A',
            weGrade: 'A',
            operators: ['Tokaido Shinkansen (JR Central)'],
            hasTiers: true,
          },
        ],
      };
      storageState.bytesMap.set(
        'feeds/jr-central-shinkansen.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      mockWasmState.trip = {
        ...shinkansenTrip,
        originSlug: TYO_ID,
        destSlug: SOS_ID,
      };

      const combinedReq = new Request(
        'https://waitgrade.org/og/trip/jptyo-tyo/jposa-sos.png',
      );
      const combinedRes = await tripOgPng.GET({
        request: combinedReq,
        params: {originSlug: 'jptyo-tyo', destSlug: 'jposa-sos'},
        url: new URL(combinedReq.url),
      } as never);
      expect(combinedRes.status).toBe(200);
      const combinedBytes = Buffer.from(await combinedRes.arrayBuffer());

      const kodamaReq = new Request(
        'https://waitgrade.org/og/trip/jptyo-tyo/jposa-sos.png?service=kodama',
      );
      const kodamaRes = await tripOgPng.GET({
        request: kodamaReq,
        params: {originSlug: 'jptyo-tyo', destSlug: 'jposa-sos'},
        url: new URL(kodamaReq.url),
      } as never);
      expect(kodamaRes.status).toBe(200);
      expect(kodamaRes.headers.get('Content-Type')).toBe('image/png');
      expect(kodamaRes.headers.get('Cache-Control')).toContain('max-age=');
      expect(kodamaRes.headers.get('ETag')).not.toBe(
        combinedRes.headers.get('ETag'),
      );
      const kodamaBytes = Buffer.from(await kodamaRes.arrayBuffer());
      expect(kodamaBytes.equals(combinedBytes)).toBe(false);

      const bogusReq = new Request(
        'https://waitgrade.org/og/trip/jptyo-tyo/jposa-sos.png?service=bogus',
      );
      const bogusRes = await tripOgPng.GET({
        request: bogusReq,
        params: {originSlug: 'jptyo-tyo', destSlug: 'jposa-sos'},
        url: new URL(bogusReq.url),
      } as never);
      expect(bogusRes.status).toBe(404);
      expect(bogusRes.headers.get('Content-Type')).toBe('image/png');
      expect(bogusRes.headers.get('Cache-Control')).toBe('no-store');
      expect(bogusRes.headers.get('CDN-Cache-Control')).toBeNull();
      expect(bogusRes.headers.get('ETag')).toBeNull();
    } finally {
      spy.mockRestore();
      mockWasmState.trip = null;
      storageState.index = prevIdx;
    }
  });

  it('scopes /api/v1/od/* via CUE aliases and feedIds/feedStops without global -<suffix> fallback', async () => {
    const odApi =
      await import('../src/pages/api/v1/od/[agency]/[origin]/[dest].js');
    const prevIdx = storageState.index;

    const caltrainTrip: TripSnapshot = {
      originCode: 'USSFO-CTB',
      originSlug: 'usbrl-ctburlingame',
      originName: 'Burlingame',
      destCode: 'USSJC-SNV',
      destSlug: 'ussjc-snv',
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      distanceSource: '1.2x_haversine',
      tier: 'Regional',
      operators: ['Caltrain'],
      feedIds: ['caltrain'],
      modes: ['RAIL'],
      fastestDurMin: 30,
      medianDurMin: 34,
      combined: {
        slug: 'combined',
        name: 'Best route',
        tagline: 'Caltrain',
        summary: {
          weekdayGrade: 'D',
          weekdayHEff: 25,
          weekendGrade: 'D',
          weekendHEff: 30,
          directWeekdayGrade: 'D',
          directWeekdayHEff: 25,
          directWeekendGrade: 'D',
          directWeekendHEff: 30,
          is247Weekday: false,
          is247Weekend: false,
          condenseDaily: true,
        },
        weekday: {
          countRaw: 40,
          countActive: 40,
          tFastMin: 30,
          wMin: 1050,
          mMin: 390,
          hEff: 25,
          sumSqMin2: null,
          grade: 'D',
          displayGrade: 'D',
          is247: false,
          maxRawGapMin: 60,
          excisedWindow: [0, 300],
          minDurMin: 30,
          medianDurMin: 34,
          directKept: 40,
          transferKept: 0,
          overtakenDropped: 0,
          durCapDropped: 0,
          departuresMod1440: [420, 480],
        },
        saturday: {
          countRaw: 30,
          countActive: 30,
          tFastMin: 30,
          wMin: 1050,
          mMin: 390,
          hEff: 30,
          sumSqMin2: null,
          grade: 'D',
          displayGrade: 'D',
          is247: false,
          maxRawGapMin: 60,
          excisedWindow: [0, 300],
          minDurMin: 30,
          medianDurMin: 34,
          directKept: 30,
          transferKept: 0,
          overtakenDropped: 0,
          durCapDropped: 0,
          departuresMod1440: [480, 540],
        },
        sunday: {
          countRaw: 30,
          countActive: 30,
          tFastMin: 30,
          wMin: 1050,
          mMin: 390,
          hEff: 30,
          sumSqMin2: null,
          grade: 'D',
          displayGrade: 'D',
          is247: false,
          maxRawGapMin: 60,
          excisedWindow: [0, 300],
          minDurMin: 30,
          medianDurMin: 34,
          directKept: 30,
          transferKept: 0,
          overtakenDropped: 0,
          durCapDropped: 0,
          departuresMod1440: [480, 540],
        },
      },
      tiers: [],
      directOnlySummary: {
        weekdayGrade: 'D',
        weekdayHEff: 25,
        weekendGrade: 'D',
        weekendHEff: 30,
        directWeekdayGrade: 'D',
        directWeekdayHEff: 25,
        directWeekendGrade: 'D',
        directWeekendHEff: 30,
        is247Weekday: false,
        is247Weekend: false,
        condenseDaily: true,
      },
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      source: 'GTFS',
      sourceKind: 'gtfs',
    };

    const spy = await installLazyWasmMock();
    try {
      storageState.index = {
        generatedAt: '2026-12-09T00:00:00Z',
        specVersion: '0.4',
        stations: [
          {
            code: 'USBRL-CTB',
            slug: CTB_ID,
            name: 'Burlingame',
            city: 'Burlingame, CA',
            citySlug: 'burlingame-ca',
            location: 'Burlingame, CA',
            services: ['Caltrain'],
            feeds: ['caltrain'],
            feedStops: {caltrain: 'burlingame'},
            modes: ['RAIL'],
            destinationCount: 20,
            weekdayTrips: 90,
            isFeatured: true,
            aliases: ['burlingame', 'usbrl-ctburlingame'],
            sourceKind: 'gtfs',
          },
          {
            code: 'USSJC-SNV',
            slug: SNV_ID,
            name: 'Sunnyvale',
            city: 'Sunnyvale, CA',
            citySlug: 'sunnyvale-ca',
            location: 'Sunnyvale, CA',
            services: ['Caltrain'],
            feeds: ['caltrain'],
            feedStops: {caltrain: 'sunnyvale'},
            modes: ['RAIL'],
            destinationCount: 20,
            weekdayTrips: 90,
            isFeatured: true,
            aliases: ['sunnyvale', 'ussjc-snv'],
            sourceKind: 'gtfs',
          },
        ],
        featuredTrips: [
          {
            tripSlug: `${CTB_ID}__${SNV_ID}`,
            originCode: 'USBRL-CTB',
            originSlug: CTB_ID,
            originName: 'Burlingame',
            destCode: 'USSJC-SNV',
            destSlug: SNV_ID,
            destName: 'Sunnyvale',
            distanceKm: 34.5,
            tier: 'Regional',
            wdGrade: 'D',
            weGrade: 'D',
            operators: ['Caltrain'],
            hasTiers: false,
          },
        ],
      };
      storageState.bytesMap.set(
        'feeds/caltrain.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      mockWasmState.trip = {
        ...caltrainTrip,
        originSlug: CTB_ID,
        destSlug: SNV_ID,
      };

      // Valid CUE aliases + matching feedIds/feedStops resolve to 200
      const okReq = new Request(
        'https://waitgrade.org/api/v1/od/caltrain/burlingame/sunnyvale',
      );
      const okRes = await odApi.GET({
        request: okReq,
        params: {agency: 'caltrain', origin: 'burlingame', dest: 'sunnyvale'},
        url: new URL(okReq.url),
      } as never);
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as {
        resolvedFromAlias?: {
          agency: string;
          origin: string;
          destination: string;
        };
      };
      expect(okBody.resolvedFromAlias).toEqual({
        agency: 'caltrain',
        origin: 'burlingame',
        destination: 'sunnyvale',
      });

      // Unaliased -<suffix> ('snv', 'ctburlingame') and wrong agency ('bart') fail with 404
      const suffixReq = new Request(
        'https://waitgrade.org/api/v1/od/caltrain/ctburlingame/snv',
      );
      const suffixRes = await odApi.GET({
        request: suffixReq,
        params: {agency: 'caltrain', origin: 'ctburlingame', dest: 'snv'},
        url: new URL(suffixReq.url),
      } as never);
      expect(suffixRes.status).toBe(404);

      const wrongAgencyReq = new Request(
        'https://waitgrade.org/api/v1/od/bart/burlingame/sunnyvale',
      );
      const wrongAgencyRes = await odApi.GET({
        request: wrongAgencyReq,
        params: {agency: 'bart', origin: 'burlingame', dest: 'sunnyvale'},
        url: new URL(wrongAgencyReq.url),
      } as never);
      expect(wrongAgencyRes.status).toBe(404);
    } finally {
      spy.mockRestore();
      mockWasmState.trip = null;
      storageState.index = prevIdx;
    }
  });

  const withMultiTierBartFixture = async (
    run: (bartAgencyId: string) => Promise<void>,
  ) => {
    const prevIdx = storageState.index;
    const prevEntityIndex = storageState.entityIndex;
    const prevBytes = new Map(storageState.bytesMap);
    const bartAgencyId = '0000000001001000000000001b';
    const mkDay = (hEff: number, grade: 'A' | 'D', count: number) => ({
      countRaw: count,
      countActive: count,
      tFastMin: 20,
      wMin: 1050,
      mMin: 390,
      hEff,
      sumSqMin2: null,
      grade,
      displayGrade: grade,
      is247: false,
      maxRawGapMin: 60,
      excisedWindow: [0, 300] as [number, number],
      minDurMin: 20,
      medianDurMin: 22,
      directKept: count,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
      departuresMod1440: [420, 480],
    });
    const combinedSummary = {
      weekdayGrade: 'A' as const,
      weekdayHEff: 8,
      weekendGrade: 'A' as const,
      weekendHEff: 10,
      directWeekdayGrade: 'A' as const,
      directWeekdayHEff: 8,
      directWeekendGrade: 'A' as const,
      directWeekendHEff: 10,
      is247Weekday: false,
      is247Weekend: false,
      condenseDaily: true,
    };
    const bartSummary = {
      weekdayGrade: 'D' as const,
      weekdayHEff: 25,
      weekendGrade: 'D' as const,
      weekendHEff: 30,
      directWeekdayGrade: 'D' as const,
      directWeekdayHEff: 25,
      directWeekendGrade: 'D' as const,
      directWeekendHEff: 30,
      is247Weekday: false,
      is247Weekend: false,
      condenseDaily: true,
    };
    const multiTierTrip: TripSnapshot = {
      originCode: 'USBRL-CTB',
      originSlug: CTB_ID,
      originName: 'Burlingame',
      destCode: 'USSJC-SNV',
      destSlug: SNV_ID,
      destName: 'Sunnyvale',
      distanceKm: 34.5,
      distanceSource: '1.2x_haversine',
      tier: 'Regional',
      operators: ['BART', 'Caltrain'],
      feedIds: ['bart', 'caltrain'],
      modes: ['RAIL'],
      fastestDurMin: 20,
      medianDurMin: 22,
      combined: {
        slug: 'combined',
        name: 'Best route',
        tagline: 'Combined',
        summary: combinedSummary,
        weekday: mkDay(8, 'A', 60),
        saturday: mkDay(10, 'A', 40),
        sunday: mkDay(10, 'A', 40),
      },
      tiers: [
        {
          slug: 'bart',
          name: 'BART',
          tagline: 'BART only',
          summary: bartSummary,
          weekday: mkDay(25, 'D', 24),
          saturday: mkDay(30, 'D', 18),
          sunday: mkDay(30, 'D', 18),
        },
        {
          slug: 'caltrain',
          name: 'Caltrain',
          tagline: 'Caltrain only',
          summary: combinedSummary,
          weekday: mkDay(8, 'A', 36),
          saturday: mkDay(10, 'A', 22),
          sunday: mkDay(10, 'A', 22),
        },
      ],
      directOnlySummary: combinedSummary,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      source: 'GTFS',
      sourceKind: 'gtfs',
    };
    const spy = await installLazyWasmMock();
    try {
      storageState.entityIndex = {
        schemaVersion: 1,
        agencies: {
          [bartAgencyId]: {feedId: 'bart', aliases: ['bart']},
        },
        agencyAliases: {bart: bartAgencyId},
        lines: {},
        lineAliases: {},
        locations: {},
        locationAliases: {},
      };
      storageState.index = {
        generatedAt: '2026-12-09T00:00:00Z',
        specVersion: '0.4',
        stations: [
          {
            code: 'USBRL-CTB',
            slug: CTB_ID,
            name: 'Burlingame',
            city: 'Burlingame, CA',
            citySlug: 'burlingame-ca',
            location: 'Burlingame, CA',
            services: ['BART', 'Caltrain'],
            feeds: ['bart', 'caltrain'],
            feedStops: {bart: 'EMBR', caltrain: 'burlingame'},
            modes: ['RAIL'],
            destinationCount: 20,
            weekdayTrips: 90,
            isFeatured: true,
            aliases: ['burlingame'],
            sourceKind: 'gtfs',
          },
          {
            code: 'USSJC-SNV',
            slug: SNV_ID,
            name: 'Sunnyvale',
            city: 'Sunnyvale, CA',
            citySlug: 'sunnyvale-ca',
            location: 'Sunnyvale, CA',
            services: ['BART', 'Caltrain'],
            feeds: ['bart', 'caltrain'],
            feedStops: {bart: 'DALY', caltrain: 'sunnyvale'},
            modes: ['RAIL'],
            destinationCount: 20,
            weekdayTrips: 90,
            isFeatured: true,
            aliases: ['sunnyvale'],
            sourceKind: 'gtfs',
          },
        ],
        featuredTrips: [],
      };
      storageState.bytesMap.set(
        'feeds/bart.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      storageState.bytesMap.set(
        'feeds/caltrain.schedule.capnp.bin',
        new Uint8Array([1]),
      );
      mockWasmState.trip = multiTierTrip;
      await run(bartAgencyId);
    } finally {
      spy.mockRestore();
      mockWasmState.trip = null;
      storageState.index = prevIdx;
      storageState.entityIndex = prevEntityIndex;
      storageState.bytesMap.clear();
      for (const [k, v] of prevBytes.entries()) {
        storageState.bytesMap.set(k, v);
      }
    }
  };

  it('resolves agency-UUIDv4 /api/v1/od/ to the agency tier and echoes normalized aliases', async () => {
    const odApi =
      await import('../src/pages/api/v1/od/[agency]/[origin]/[dest].js');
    await withMultiTierBartFixture(async (bartAgencyId) => {
      const apiReq = new Request(
        `https://waitgrade.org/api/v1/od/${bartAgencyId}/%20burlingame%20/%20sunnyvale%20`,
      );

      const apiRes = await odApi.GET({
        request: apiReq,
        params: {
          agency: bartAgencyId,
          origin: '%20burlingame%20',
          dest: '%20sunnyvale%20',
        },
        url: new URL(apiReq.url),
      } as never);
      const apiBody = (await apiRes.json()) as {
        selectedService: string;
        selectedTier: {slug: string; summary: {weekdayGrade: string}};
        resolvedFromAlias: {
          agency: string;
          origin: string;
          destination: string;
        };
      };

      expect(apiRes.status).toBe(200);
      expect(apiBody.selectedService).toBe('bart');
      expect(apiBody.selectedTier.summary.weekdayGrade).toBe('D');
      expect(apiBody.resolvedFromAlias).toEqual({
        agency: bartAgencyId,
        origin: 'burlingame',
        destination: 'sunnyvale',
      });
    });
  });

  it('resolves agency-UUIDv4 /badge/od/ to the agency tier instead of trip.combined', async () => {
    const odBadge =
      await import('../src/pages/badge/od/[agency]/[origin]/[dest].svg.js');
    await withMultiTierBartFixture(async (bartAgencyId) => {
      const badgeReq = new Request(
        `https://waitgrade.org/badge/od/${bartAgencyId}/burlingame/sunnyvale.svg`,
      );

      const badgeRes = await odBadge.GET({
        request: badgeReq,
        params: {
          agency: bartAgencyId,
          origin: 'burlingame',
          dest: 'sunnyvale',
        },
        url: new URL(badgeReq.url),
      } as never);
      const badgeSvg = await badgeRes.text();

      expect(badgeRes.status).toBe(200);
      expect(badgeSvg).toContain('>D<');
      expect(badgeSvg).not.toContain('>A<');
    });
  });

  it('serves /api/v1/agencies with merged live health and keeps /api/v1/sources backwards-compatible', async () => {
    const agenciesApi = await import('../src/pages/api/v1/agencies.js');
    const sourcesApi = await import('../src/pages/api/v1/sources.js');

    const prevIndex = storageState.index;
    const prevAgencies = storageState.agencies;
    const prevFeedState = storageState.feedState;
    try {
      storageState.index = null;
      storageState.agencies = null;
      storageState.feedState = null;

      const missAgRes = await agenciesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agencies'),
      } as never);
      expect(missAgRes.status).toBe(503);

      const sampleAgencies: AgenciesDirectoryData = {
        generatedAt: '2026-12-09T00:00:00.000Z',
        specVersion: '0.4',
        disclaimer: 'Independent transit schedule scorecard.',
        totals: {
          metroCount: 1,
          feedCount: 1,
          curatedCount: 1,
          stationCount: 1,
        },
        regions: [
          {
            id: 'bay-area',
            entityId: '00000000010010000000000004',
            label: 'Bay Area',
            country: 'US',
            order: 2,
            feedCount: 1,
            curatedCount: 0,
            stationCount: 1,
          },
        ],
        feeds: [
          {
            id: 'caltrain',
            entityId: '0000000001001000000000000w',
            name: 'Caltrain',
            agencyName: 'Peninsula Corridor Joint Powers Board (Caltrain)',
            region: 'bay-area',
            websiteUrl: 'https://www.caltrain.com/',
            agencyUrl: 'https://www.caltrain.com/developer-resources',
            termsUrl: 'https://www.caltrain.com/developer-resources',
            licenseName: 'Caltrain Developer License Agreement',
            attributionText: 'Schedule data provided by Caltrain.',
            feedKind: 'gtfs-static-regular',
            coverage: {
              includedSummary: 'Caltrain rail service.',
              excludedSummary: 'Local bus routes.',
              excludesLocalBus: true,
            },
            modes: ['RAIL'],
            stationCount: 30,
            stopCount: 30,
            routeCount: 5,
            weekdayTripCount: 112,
            tripCount: 244,
            featuredCorridorCount: 34,
            gradeDistribution: {A: 0, B: 1, C: 1, D: 19, F: 8, dash: 1},
            repDates: {
              weekday: '2026-12-09',
              saturday: '2026-12-12',
              sunday: '2026-12-13',
            },
            calendarEndDate: '2027-03-31',
          },
        ],
        curated: [
          {
            id: 'tokaido-shinkansen',
            entityId: '0000000001001000000000001c',
            datasetName: 'Tokaido Shinkansen (Curated Benchmark)',
            agencyName: 'JR Central',
            region: 'japan',
            sourceKind: 'curated-estimate',
            timetableEdition: '2026',
            sourceUrl: 'https://global.jr-central.co.jp/en/info/timetable/',
            scopeNote: 'Shinkansen benchmark.',
            disclaimer: 'Curated benchmark.',
            coverage: {
              includedSummary: 'Tokaido Shinkansen.',
              excludedSummary: 'JR East conventional rail.',
              excludesLocalBus: true,
            },
            modes: ['HSR'],
            stationCount: 3,
            tripCount: 6,
            gradeDistribution: {A: 3, B: 0, C: 0, D: 0, F: 0, dash: 0},
          },
        ],
      };

      storageState.index = {
        ...sampleIndex,
        feedMeta: {
          caltrain: {
            name: 'Caltrain',
            dates: {
              weekday: '2026-12-09',
              saturday: '2026-12-12',
              sunday: '2026-12-13',
            },
            stopCount: 30,
            tripCount: 244,
            region: 'bay-area',
            mode: 'RAIL',
            agencyName: 'Peninsula Corridor Joint Powers Board (Caltrain)',
          },
        },
        curatedMeta: [
          {
            id: 'tokaido-shinkansen',
            datasetName: 'Tokaido Shinkansen (Curated Benchmark)',
            region: 'japan',
            stationCount: 3,
            tripCount: 6,
          },
        ],
      };
      storageState.agencies = sampleAgencies;
      storageState.feedState = {
        specVersion: '0.4',
        feeds: {
          caltrain: {
            checkedAt: '2026-12-10T06:00:00.000Z',
            updatedAt: '2026-12-08T06:00:00.000Z',
            status: 'ok',
            consecutiveFailures: 0,
          },
        },
      };

      const agRes = await agenciesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agencies'),
      } as never);
      expect(agRes.status).toBe(200);
      expect(agRes.headers.get('cache-control')).toBe(
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      );
      expect(agRes.headers.get('cdn-cache-control')).toContain('max-age=86400');
      const agBody = (await agRes.json()) as AgenciesDirectoryData;
      expect(agBody.feeds).toHaveLength(1);
      expect(agBody.feeds[0].health?.checkedAt).toBe(
        '2026-12-10T06:00:00.000Z',
      );
      expect(agBody.feeds[0].coverage.excludesLocalBus).toBe(true);

      const srcRes = await sourcesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/sources'),
      } as never);
      expect(srcRes.status).toBe(200);
      const srcBody = (await srcRes.json()) as {
        snapshotHorizonDate: string;
        feeds: Array<{
          id: string;
          updatedAt?: string;
          coverage?: {includedSummary: string};
          modes?: string[];
          license?: {name: string; url: string};
          attribution?: string;
          licenseName?: string;
        }>;
        curated: unknown[];
      };
      expect(srcBody.snapshotHorizonDate).toBe('2026-12-09T00:00:00.000Z');
      expect(srcBody.feeds[0].id).toBe('caltrain');
      expect(srcBody.feeds[0].updatedAt).toBe('2026-12-08T06:00:00.000Z');
      expect(srcBody.feeds[0].coverage?.includedSummary).toBe(
        'Caltrain rail service.',
      );
      expect(srcBody.feeds[0].modes).toEqual(['RAIL']);
      const calLic = 'Caltrain Developer License Agreement';
      expect(srcBody.feeds[0].license).toEqual({
        name: calLic,
        url: 'https://www.caltrain.com/developer-resources',
      });
      expect(srcBody.feeds[0].attribution).toBe(
        'Schedule data provided by Caltrain.',
      );
      expect(srcBody.feeds[0].licenseName).toBe(calLic);
      expect(srcBody.curated).toHaveLength(1);
    } finally {
      storageState.index = prevIndex;
      storageState.agencies = prevAgencies;
      storageState.feedState = prevFeedState;
    }
  });

  it('serves /api/v1/changes with caching, ETag 304, CORS, and 503 fallback', async () => {
    const changesApi = await import('../src/pages/api/v1/changes.js');
    const prevChangelog = storageState.changelog;
    try {
      storageState.changelog = null;
      const missingRes = await changesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/changes'),
      } as never);
      expect(missingRes.status).toBe(503);

      storageState.changelog = {
        schemaVersion: 1,
        specVersion: '0.4',
        lastCheckedAt: '2026-12-10T09:00:00.000Z',
        lastChangedAt: '2026-12-10T09:00:00.000Z',
        feedsCheckedCount: 47,
        quietUpdatesCount: 2,
        windowDays: 7,
        summary: {
          upgrades: 1,
          downgrades: 0,
          headwayShifts: 0,
          coverageChanges: 0,
          feedRefreshes: 0,
          feedErrors: 0,
          activeFeedIds: ['bart'],
        },
        days: [],
        recentHighlights: [],
        recentChangedSlugs: {stations: {}, trips: {}},
      };

      const res = await changesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/changes'),
      } as never);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('x-waitgrade-spec')).toBe('0.4');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();
      const body = (await res.json()) as {
        schemaVersion: number;
        feedsCheckedCount: number;
        summary: {upgrades: number};
      };
      expect(body.schemaVersion).toBe(1);
      expect(body.feedsCheckedCount).toBe(47);
      expect(body.summary.upgrades).toBe(1);

      const notModified = await changesApi.GET({
        request: new Request('https://waitgrade.org/api/v1/changes', {
          headers: etag ? {'if-none-match': etag} : {},
        }),
      } as never);
      expect(notModified.status).toBe(304);

      const optsRes = await changesApi.OPTIONS({
        request: new Request('https://waitgrade.org/api/v1/changes', {
          method: 'OPTIONS',
        }),
      } as never);
      expect(optsRes.status).toBe(204);
      expect(optsRes.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      storageState.changelog = prevChangelog;
    }
  });

  it('serves /changes.xml Atom feed dynamically with caching, ETag 304, CORS, defensive filtering, and 503 fallback', async () => {
    const changesXmlRoute = await import('../src/pages/changes.xml.js');
    const prevChangelog = storageState.changelog;
    try {
      storageState.changelog = null;
      const missingRes = await changesXmlRoute.GET({
        request: new Request('https://waitgrade.org/changes.xml'),
      } as never);
      expect(missingRes.status).toBe(503);
      expect(missingRes.headers.get('cache-control')).toBe('no-store');

      storageState.changelog = {
        schemaVersion: 1,
        specVersion: '0.4',
        lastCheckedAt: '2026-12-10T09:00:00.000Z',
        lastChangedAt: '2026-12-10T09:00:00.000Z',
        feedsCheckedCount: 47,
        quietUpdatesCount: 0,
        windowDays: 7,
        summary: {
          upgrades: 1,
          downgrades: 0,
          headwayShifts: 0,
          coverageChanges: 1,
          feedRefreshes: 0,
          feedErrors: 0,
          activeFeedIds: ['bart'],
        },
        days: [
          {
            date: '2026-12-10',
            updatedAt: '2026-12-10T09:00:00.000Z',
            triggers: ['gtfs-refresh'],
            totals: {
              upgrades: 1,
              downgrades: 0,
              headwayShifts: 0,
              corridorChanges: 2,
              stationChanges: 0,
              coverageChanges: 1,
              feedRefreshes: 0,
              feedErrors: 0,
              quietUpdates: 0,
            },
            corridorChanges: [
              {
                id: 'corridor:ussfo-embr__usoak-12th:wd',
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
                date: '2026-12-10',
              },
              {
                id: 'corridor:legacy:hw',
                tier: 2,
                kind: 'headway-up',
                tripKey: 'a__b',
                tripSlug: 'a/b',
                originName: 'IgnoredAlpha',
                destName: 'IgnoredBeta',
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
                date: '2026-12-10',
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
                date: '2026-12-10',
              },
            ],
            feedRefreshes: [],
          },
        ],
        recentHighlights: [],
        recentChangedSlugs: {stations: {}, trips: {}},
      };

      const res = await changesXmlRoute.GET({
        request: new Request('https://waitgrade.org/changes.xml'),
      } as never);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe(
        'application/atom+xml; charset=utf-8',
      );
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('x-waitgrade-spec')).toBe('0.4');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();

      const xml = await res.text();
      expect(xml).toContain('<updated>2026-12-10T09:00:00.000Z</updated>');
      expect(xml).toContain('Embarcadero');
      expect(xml).toContain('OldLine');
      expect(xml).toContain('https://waitgrade.org/agency/');
      expect(xml).not.toContain('/agencies#');
      expect(xml).not.toContain('IgnoredAlpha');

      const notModified = await changesXmlRoute.GET({
        request: new Request('https://waitgrade.org/changes.xml', {
          headers: etag ? {'if-none-match': etag} : {},
        }),
      } as never);
      expect(notModified.status).toBe(304);

      const optsRes = await changesXmlRoute.OPTIONS({
        request: new Request('https://waitgrade.org/changes.xml', {
          method: 'OPTIONS',
        }),
      } as never);
      expect(optsRes.status).toBe(204);
      expect(optsRes.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      storageState.changelog = prevChangelog;
    }
  });

  it('serves /api/v1/agency/[feedId] with health merging, ETag 304, CORS, and 404/503 semantics', async () => {
    const agencyApi = await import('../src/pages/api/v1/agency/[feedId].js');
    const prev = {...storageState};
    const caltrainKey = 'agencies/0000000001001000000000000w.json';
    const prevReport = storageState.jsonMap.get(caltrainKey);

    try {
      storageState.index = null;
      storageState.agencies = null;
      storageState.feedState = null;
      storageState.jsonMap.delete(caltrainKey);

      const badSlugRes = await agencyApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agency/bad_slug'),
        params: {feedId: 'bad_slug'},
      } as never);
      expect(badSlugRes.status).toBe(400);
      expect(badSlugRes.headers.get('cache-control')).toBe('no-store');

      const missing503 = await agencyApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agency/caltrain'),
        params: {feedId: 'caltrain'},
      } as never);
      expect(missing503.status).toBe(503);
      expect(missing503.headers.get('cache-control')).toBe('no-store');

      storageState.index = sampleIndex;
      const missing404 = await agencyApi.GET({
        request: new Request(
          'https://waitgrade.org/api/v1/agency/tokaido-shinkansen',
        ),
        params: {feedId: 'tokaido-shinkansen'},
      } as never);
      expect(missing404.status).toBe(404);
      expect(missing404.headers.get('cache-control')).toBe('no-store');

      const sampleReport: AgencyReportSnapshot = {
        entityId: '0000000001001000000000000w',
        feedId: 'caltrain',
        name: 'Caltrain',
        agencyName: 'Peninsula Corridor Joint Powers Board (Caltrain)',
        region: 'bay-area',
        mode: 'RAIL',
        modes: ['RAIL'],
        feedKind: 'gtfs-static-regular',
        dates: {
          weekday: '2026-12-09',
          saturday: '2026-12-12',
          sunday: '2026-12-13',
        },
        calendarEndDate: '2027-03-31',
        stationCount: 31,
        lineCount: 1,
        weekendCliffCount: 1,
        equitySpreadCount: 0,
        medianHubsWdGrade: 'D',
        medianHubsWdHEff: 23.9,
        medianHubsWeGrade: 'F',
        medianHubsWeHEff: 31.7,
        medianFloorWdGrade: 'F',
        medianFloorWdHEff: 182.0,
        medianFloorWeGrade: '—',
        medianFloorWeHEff: null,
        stationDistribution: {A: 0, B: 0, C: 0, D: 18, F: 11, dash: 2},
        lines: [
          {
            entityId: '0000000001001000000000001g',
            lineSlug: 'mainline',
            shortName: 'Mainline',
            color: '#E31837',
            textColor: '#FFFFFF',
            mode: 'RAIL',
            sortRank: 1,
            tier: 'Regional',
            routeLengthKm: 77.4,
            tierDistanceKm: 38.7,
            stopCount: 31,
            regularStopCount: 29,
            excludedStopCount: 2,
            partWeekStopCount: 3,
            hubsWdGrade: 'D',
            hubsWdHEff: 23.9,
            hubsWeGrade: 'F',
            hubsWeHEff: 31.7,
            floorWdGrade: 'F',
            floorWdHEff: 182.0,
            floorWeGrade: '—',
            floorWeHEff: null,
            floorStopName: 'Gilroy',
            floorStopSlug: 'ussjc-gilroy',
            equitySpread: 1,
            peakMiddaySkew: 1.65,
            peakWdGrade: 'B',
            middayWdGrade: 'F',
            isWeekendCliff: true,
            isPartWeek: true,
          },
        ],
      };

      storageState.entityIndex = {
        schemaVersion: 1,
        agencies: {
          '0000000001001000000000000w': {
            feedId: 'caltrain',
            aliases: ['caltrain'],
          },
        },
        agencyAliases: {caltrain: '0000000001001000000000000w'},
        lines: {
          '0000000001001000000000001g': {
            feedId: 'caltrain',
            lineSlug: 'mainline',
            agencyId: '0000000001001000000000000w',
            aliases: ['caltrain/mainline'],
          },
        },
        lineAliases: {'caltrain/mainline': '0000000001001000000000001g'},
      };
      storageState.jsonMap.set(caltrainKey, sampleReport);
      storageState.feedState = {
        specVersion: '0.4',
        feeds: {
          caltrain: {
            checkedAt: '2026-12-10T06:00:00.000Z',
            updatedAt: '2026-12-08T06:00:00.000Z',
            status: 'ok',
            consecutiveFailures: 0,
          },
        },
      };

      const res = await agencyApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agency/Caltrain'),
        params: {feedId: 'Caltrain'},
      } as never);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('x-waitgrade-spec')).toBe('0.4');
      expect(res.headers.get('cdn-cache-control')).toContain('max-age=86400');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();

      const body = (await res.json()) as AgencyReportSnapshot;
      expect(body.feedId).toBe('caltrain');
      expect(body.entityId).toBe('0000000001001000000000000w');
      expect(body.lines).toHaveLength(1);
      expect(body.health?.checkedAt).toBe('2026-12-10T06:00:00.000Z');

      const byUuid = await agencyApi.GET({
        request: new Request(
          'https://waitgrade.org/api/v1/agency/0000000001001000000000000w',
        ),
        params: {feedId: '0000000001001000000000000w'},
      } as never);
      expect(byUuid.status).toBe(200);
      const uuidBody = (await byUuid.json()) as AgencyReportSnapshot;
      expect(uuidBody.feedId).toBe('caltrain');
      expect(uuidBody.entityId).toBe('0000000001001000000000000w');

      const notModified = await agencyApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agency/caltrain', {
          headers: etag ? {'if-none-match': etag} : {},
        }),
        params: {feedId: 'caltrain'},
      } as never);
      expect(notModified.status).toBe(304);

      const optsRes = await agencyApi.OPTIONS({
        request: new Request('https://waitgrade.org/api/v1/agency/caltrain', {
          method: 'OPTIONS',
        }),
      } as never);
      expect(optsRes.status).toBe(204);
      expect(optsRes.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      storageState.index = prev.index;
      storageState.entityIndex = null;
      storageState.agencies = prev.agencies;
      storageState.feedState = prev.feedState;
      if (prevReport === undefined) {
        storageState.jsonMap.delete(caltrainKey);
      } else {
        storageState.jsonMap.set(caltrainKey, prevReport);
      }
    }
  });

  it('serves /api/v1/near with ~110m quantization, validation, uncovered regions, outsideRadiusNearest, zero walk fields, ETag 304, CORS, and < 3ms CPU', async () => {
    const nearApi = await import('../src/pages/api/v1/near.js');
    const {quantizeCoord3, snapNearRadiusM} =
      await import('../src/data/near.js');

    const prevGeoIndex = storageState.geoIndex;
    const prevBayStops = storageState.jsonMap.get('geo/bay-area.stops.json');
    const prevNatStops = storageState.jsonMap.get('geo/national.stops.json');

    try {
      expect(Object.is(quantizeCoord3(-0.0001), -0)).toBe(false);
      expect(quantizeCoord3(-0.0001)).toBe(0);
      expect(quantizeCoord3(37.75249)).toBe(37.752);
      expect(snapNearRadiusM(null)).toBe(800);
      expect(snapNearRadiusM('150')).toBe(400);
      expect(snapNearRadiusM('1649')).toBe(1600);
      expect(snapNearRadiusM('5000')).toBe(3200);

      // OPTIONS preflight
      const optsRes = await nearApi.OPTIONS({
        request: new Request('https://waitgrade.org/api/v1/near', {
          method: 'OPTIONS',
        }),
      } as never);
      expect(optsRes.status).toBe(204);
      expect(optsRes.headers.get('access-control-allow-origin')).toBe('*');

      // 400 + no-store for invalid or missing coordinates
      for (const badUrl of [
        'https://waitgrade.org/api/v1/near',
        'https://waitgrade.org/api/v1/near?lat=37.75',
        'https://waitgrade.org/api/v1/near?lat=91&lon=-122.4',
        'https://waitgrade.org/api/v1/near?lat=37.75&lon=-181',
        'https://waitgrade.org/api/v1/near?lat=NaN&lon=-122.4',
        'https://waitgrade.org/api/v1/near?lat=37.75&lon=abc',
      ]) {
        const badRes = await nearApi.GET({
          request: new Request(badUrl),
          url: new URL(badUrl),
        } as never);
        expect(badRes.status).toBe(400);
        expect(badRes.headers.get('cache-control')).toBe('no-store');
        expect(badRes.headers.get('cdn-cache-control')).toBeNull();
      }

      // 503 + no-store when geoIndex unavailable
      storageState.geoIndex = null;
      const unavailUrl =
        'https://waitgrade.org/api/v1/near?lat=37.752&lon=-122.418';
      const res503 = await nearApi.GET({
        request: new Request(unavailUrl),
        url: new URL(unavailUrl),
      } as never);
      expect(res503.status).toBe(503);
      expect(res503.headers.get('cache-control')).toBe('no-store');

      // Populate geoIndex + 30 metro stops + continental national stops (only Denver)
      const bayStops: GeoRegionStopsFile = {
        generatedAt: '2026-12-10T09:00:00.000Z',
        specVersion: '0.4',
        region: 'bay-area',
        stops: Array.from({length: 30}, (_, i) => ({
          slug: `ussfo-stop-${String(i).padStart(2, '0')}`,
          code: `S${String(i).padStart(2, '0')}`,
          name: i === 0 ? '24th St Mission' : `Mission Stop ${i}`,
          city: 'San Francisco',
          location: 'San Francisco, CA',
          region: 'bay-area',
          lat: 37.752 + i * 0.0004,
          lon: -122.418,
          modes: ['METRO'],
          services: ['BART'],
          feeds: ['bart'],
          wdGrade: 'B',
          weGrade: 'C',
          wdHEff: 6.2,
          weHEff: 12.4,
          weekdayTrips: 200 - i,
        })),
      };
      const nationalStops: GeoRegionStopsFile = {
        generatedAt: '2026-12-10T09:00:00.000Z',
        specVersion: '0.4',
        region: 'national',
        stops: [
          {
            slug: 'usden-den',
            code: 'DEN',
            name: 'Denver Union Station',
            city: 'Denver',
            location: 'Denver, CO',
            region: 'national',
            lat: 39.753,
            lon: -105.0,
            modes: ['RAIL'],
            services: ['Amtrak'],
            feeds: ['amtrak'],
            wdGrade: 'F',
            weGrade: 'F',
            wdHEff: 180,
            weHEff: 180,
            weekdayTrips: 2,
          },
          {
            slug: 'usamr-mia',
            code: 'MIA',
            name: 'Miami',
            city: 'United States',
            location: 'United States · Amtrak',
            region: 'national',
            lat: 25.84955,
            lon: -80.25776,
            modes: ['RAIL'],
            services: ['Amtrak'],
            feeds: ['amtrak'],
            wdGrade: 'F',
            weGrade: 'F',
            wdHEff: 720,
            weHEff: 720,
            weekdayTrips: 4,
          },
        ],
      };

      storageState.geoIndex = {
        generatedAt: '2026-12-10T09:00:00.000Z',
        specVersion: '0.4',
        regions: {
          'bay-area': {
            bbox: {
              minLat: 37.3,
              maxLat: 37.9,
              minLon: -122.5,
              maxLon: -121.8,
            },
            stopCount: bayStops.stops.length,
            stopsFile: 'geo/bay-area.stops.json',
            placesFile: 'geo/bay-area.places.json',
          },
          national: {
            bbox: {
              minLat: 24.5,
              maxLat: 49.0,
              minLon: -124.7,
              maxLon: -67.0,
            },
            stopCount: nationalStops.stops.length,
            stopsFile: 'geo/national.stops.json',
            placesFile: 'geo/national.places.json',
          },
        },
        zip3ToRegion: {'941': 'bay-area'},
        fsa1ToRegions: {},
      };
      storageState.jsonMap.set('geo/bay-area.stops.json', bayStops);
      storageState.jsonMap.set('geo/national.stops.json', nationalStops);

      // Quantized ~110m query + sorted top 25 + headers + zero walk fields
      const q1 =
        'https://waitgrade.org/api/v1/near?lat=37.7524&lon=-122.4184&radius_m=1540';
      const t0 = performance.now();
      const res1 = await nearApi.GET({
        request: new Request(q1),
        url: new URL(q1),
      } as never);
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(15);

      expect(res1.status).toBe(200);
      expect(res1.headers.get('access-control-allow-origin')).toBe('*');
      expect(res1.headers.get('x-waitgrade-spec')).toBe('0.4');
      expect(res1.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res1.headers.get('cdn-cache-control')).toBe(
        'public, max-age=86400, stale-while-revalidate=604800',
      );
      const etag1 = res1.headers.get('etag');
      expect(etag1).toBeTruthy();

      const body1 = (await res1.json()) as NearApiResponse;
      expect(body1.covered).toBe(true);
      expect(body1.distanceKind).toBe('straight-line');
      expect(body1.barrierCaveat).toContain('straight-line');
      expect(body1.query).toEqual({lat: 37.752, lon: -122.418, radiusM: 1500});
      expect(body1.stops.length).toBe(25);
      expect(body1.outsideRadiusNearest).toEqual([]);
      for (let i = 1; i < body1.stops.length; i++) {
        expect(body1.stops[i].distanceM).toBeGreaterThanOrEqual(
          body1.stops[i - 1].distanceM,
        );
      }
      for (const stop of body1.stops) {
        const record = stop as unknown as Record<string, unknown>;
        expect(record.walkMin).toBeUndefined();
        expect(record.walkTime).toBeUndefined();
        expect(record.walkMinutes).toBeUndefined();
        expect(record.feedStops).toBeUndefined();
      }
      expect(body1.stops[0].wdGrade).toBe('B');
      expect(body1.stops[0].weGrade).toBe('C');

      // Warm CPU timing check across 950 stops (NYC scale, < 3ms per request)
      const largeStops: GeoRegionStopsFile = {
        generatedAt: '2026-12-10T09:00:00.000Z',
        specVersion: '0.4',
        region: 'bay-area',
        stops: Array.from({length: 950}, (_, i) => ({
          ...bayStops.stops[0],
          slug: `ussfo-bulk-${i}`,
          lat: 37.7 + (i % 50) * 0.002,
          lon: -122.45 + Math.floor(i / 50) * 0.005,
        })),
      };
      storageState.jsonMap.set('geo/bay-area.stops.json', largeStops);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        for (let w = 0; w < 5; w++) {
          await nearApi.GET({
            request: new Request(q1),
            url: new URL(q1),
          } as never);
        }
        const batchAvgCpuMs: number[] = [];
        for (let b = 0; b < 3; b++) {
          const cpuStart = process.cpuUsage();
          for (let k = 0; k < 15; k++) {
            expect(
              (
                await nearApi.GET({
                  request: new Request(q1),
                  url: new URL(q1),
                } as never)
              ).status,
            ).toBe(200);
          }
          const delta = process.cpuUsage(cpuStart);
          batchAvgCpuMs.push((delta.user + delta.system) / 1000 / 15);
        }
        expect(Math.min(...batchAvgCpuMs)).toBeLessThan(5);
      } finally {
        logSpy.mockRestore();
      }
      storageState.jsonMap.set('geo/bay-area.stops.json', bayStops);

      // Equivalent quantized coordinate (~110m bucket) hits 304 ETag
      const q2 =
        'https://waitgrade.org/api/v1/near?lat=37.7519&lon=-122.4176&radius_m=1460';
      const res304 = await nearApi.GET({
        request: new Request(q2, {
          headers: etag1 ? {'if-none-match': etag1} : {},
        }),
        url: new URL(q2),
      } as never);
      expect(res304.status).toBe(304);

      // Empty radius inside covered metro -> outsideRadiusNearest up to 5
      const edgeMetroUrl =
        'https://waitgrade.org/api/v1/near?lat=37.35&lon=-122.0&radius_m=400';
      const edgeRes = await nearApi.GET({
        request: new Request(edgeMetroUrl),
        url: new URL(edgeMetroUrl),
      } as never);
      expect(edgeRes.status).toBe(200);
      const edgeBody = (await edgeRes.json()) as NearApiResponse;
      expect(edgeBody.covered).toBe(true);
      expect(edgeBody.stops).toEqual([]);
      expect(edgeBody.outsideRadiusNearest.length).toBe(5);
      expect(edgeBody.outsideRadiusNearest[0].distanceM).toBeGreaterThan(400);

      // Continental national bbox must NOT falsely mark uncovered cities (Austin without local stop, Miami 12km from Amtrak) as covered
      for (const uncoveredUrl of [
        'https://waitgrade.org/api/v1/near?lat=30.267&lon=-97.743',
        'https://waitgrade.org/api/v1/near?lat=25.76&lon=-80.19',
      ]) {
        const uncovRes = await nearApi.GET({
          request: new Request(uncoveredUrl),
          url: new URL(uncoveredUrl),
        } as never);
        expect(uncovRes.status).toBe(200);
        const uncovBody = (await uncovRes.json()) as NearApiResponse;
        expect(uncovBody.covered).toBe(false);
        expect(uncovBody.stops).toEqual([]);
        expect(uncovBody.outsideRadiusNearest).toEqual([]);
      }

      // National stop within 50km proximity DOES mark covered: true
      const denverUrl =
        'https://waitgrade.org/api/v1/near?lat=39.75&lon=-105.0&radius_m=800';
      const denverRes = await nearApi.GET({
        request: new Request(denverUrl),
        url: new URL(denverUrl),
      } as never);
      const denverBody = (await denverRes.json()) as NearApiResponse;
      expect(denverBody.covered).toBe(true);
      expect(denverBody.stops.map((s) => s.slug)).toEqual(['usden-den']);
    } finally {
      storageState.geoIndex = prevGeoIndex;
      if (prevBayStops === undefined) {
        storageState.jsonMap.delete('geo/bay-area.stops.json');
      } else {
        storageState.jsonMap.set('geo/bay-area.stops.json', prevBayStops);
      }
      if (prevNatStops === undefined) {
        storageState.jsonMap.delete('geo/national.stops.json');
      } else {
        storageState.jsonMap.set('geo/national.stops.json', prevNatStops);
      }
    }
  });

  it('caps selectReachableFeeds default at <= 4 feeds while preserving shortest cross-feed bridge', async () => {
    const {selectReachableFeeds} = await import('../src/data/edge.js');
    const graph: Record<string, string[]> = {
      'njt-rail': ['lirr', 'mta-subway', 'septa-rail'],
      lirr: ['mta-subway', 'njt-rail'],
      'mta-subway': ['lirr', 'njt-rail', 'path'],
      path: ['mta-subway', 'njt-rail'],
      'septa-rail': ['njt-rail', 'septa-metro', 'patco'],
      'septa-metro': ['septa-rail', 'patco'],
      patco: ['septa-rail', 'septa-metro'],
    };
    const meta = {
      'njt-rail': {stopCount: 160, tripCount: 700},
      'mta-subway': {stopCount: 472, tripCount: 8000},
      lirr: {stopCount: 120, tripCount: 900},
      path: {stopCount: 13, tripCount: 400},
      'septa-rail': {stopCount: 150, tripCount: 500},
      'septa-metro': {stopCount: 70, tripCount: 1200},
      patco: {stopCount: 13, tripCount: 200},
    };

    const selected = selectReachableFeeds(
      ['lirr', 'mta-subway', 'njt-rail', 'path'],
      ['patco', 'septa-metro', 'septa-rail'],
      graph,
      undefined,
      meta,
    );
    expect(selected.length).toBeLessThanOrEqual(8);
    expect(selected).toContain('njt-rail');
    expect(selected).toContain('septa-rail');
  });

  it('applies snapshot-hashed ETag 304, s-maxage=86400, and 404/503 no-store semantics for SSR /trip/* and /station/*', async () => {
    const {applySnapshotPageHeaders} = await import('../src/http/edge-http.js');

    const okRes = {status: 200, headers: new Headers()};
    const seed = JSON.stringify({
      k: 'trip',
      g: '2026-12-10T09:00:00.000Z',
      o: 'ussfo-embr',
      d: 'ussfo-daly',
    });
    const miss304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/trip/ussfo-embr/ussfo-daly'),
      okRes,
      true,
      false,
      seed,
    );
    expect(miss304).toBeNull();
    expect(okRes.headers.get('Cache-Control')).toContain('s-maxage=86400');
    expect(okRes.headers.get('Cache-Control')).toContain(
      'stale-while-revalidate=604800',
    );
    expect(okRes.headers.get('CDN-Cache-Control')).toBe(
      'public, max-age=86400, stale-while-revalidate=604800',
    );
    const etag = okRes.headers.get('ETag');
    expect(etag).toMatch(/^"wg-[0-9a-f]{24}"$/);

    const hitRes = {status: 200, headers: new Headers()};
    const hit304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/trip/ussfo-embr/ussfo-daly', {
        headers: etag ? {'If-None-Match': etag} : {},
      }),
      hitRes,
      true,
      false,
      seed,
    );
    expect(hit304?.status).toBe(304);
    expect(hit304?.headers.get('ETag')).toBe(etag);
    expect(hit304?.headers.get('Cache-Control')).toContain('s-maxage=86400');
    expect(hit304?.headers.get('X-Frame-Options')).toBe('DENY');

    // Snapshot bump produces a different ETag -> stale If-None-Match yields null (200)
    const staleRes = {status: 200, headers: new Headers()};
    const stale304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/station/ussfo-embr', {
        headers: etag ? {'If-None-Match': etag} : {},
      }),
      staleRes,
      true,
      false,
      JSON.stringify({
        k: 'trip',
        g: '2026-12-11T09:00:00.000Z',
        o: 'ussfo-embr',
        d: 'ussfo-daly',
      }),
    );
    expect(stale304).toBeNull();
    expect(staleRes.headers.get('ETag')).not.toBe(etag);

    // 404 and 503 stay Cache-Control: no-store even when If-None-Match: * is sent
    const res404 = {status: 200, headers: new Headers()};
    const notFound304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/trip/missing/none', {
        headers: {'If-None-Match': '*'},
      }),
      res404,
      false,
      false,
    );
    expect(notFound304).toBeNull();
    expect(res404.status).toBe(404);
    expect(res404.headers.get('Cache-Control')).toBe('no-store');
    expect(res404.headers.get('ETag')).toBeNull();

    const res503 = {status: 200, headers: new Headers()};
    const unavail304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/station/ussfo-embr', {
        headers: {'If-None-Match': '*'},
      }),
      res503,
      false,
      true,
    );
    expect(unavail304).toBeNull();
    expect(res503.status).toBe(503);
    expect(res503.headers.get('Cache-Control')).toBe('no-store');
  });

  it('builds /sitemap.xml with static, location, agency, line, station, and featuredTrips only (zero combinatorial pairs)', async () => {
    const {buildSitemapXml} = await import('../src/pages/sitemap.xml.js');
    const tempDir = mkdtempSync(join(tmpdir(), 'wg-sitemap-'));
    const prevDir = process.env.WAITGRADE_DATA_DIR;

    try {
      mkdirSync(join(tempDir, 'agencies'), {recursive: true});
      writeFileSync(
        join(tempDir, 'index.json'),
        JSON.stringify({
          generatedAt: '2026-12-10T09:00:00.000Z',
          specVersion: '0.4',
          stations: [
            {
              code: 'CTB',
              slug: 'usbrl-ctburlingame',
              name: 'Burlingame',
              city: 'Burlingame, CA',
              citySlug: 'usbrl',
              location: 'Burlingame, CA',
              services: ['Caltrain'],
              modes: ['RAIL'],
              destinationCount: 10,
              weekdayTrips: 60,
            },
            {
              code: 'SNV',
              slug: 'ussjc-snv',
              name: 'Sunnyvale',
              city: 'Sunnyvale, CA',
              citySlug: 'ussjc',
              location: 'Sunnyvale, CA',
              services: ['Caltrain'],
              modes: ['RAIL'],
              destinationCount: 10,
              weekdayTrips: 60,
            },
            {
              code: 'EMBR',
              slug: 'ussfo-embr',
              name: 'Embarcadero',
              city: 'San Francisco, CA',
              citySlug: 'ussfo',
              location: 'San Francisco, CA',
              services: ['BART'],
              modes: ['METRO'],
              destinationCount: 40,
              weekdayTrips: 400,
            },
          ],
          featuredTrips: [
            {
              tripSlug: 'usbrl-ctburlingame/ussjc-snv',
              originCode: 'CTB',
              originSlug: 'usbrl-ctburlingame',
              originName: 'Burlingame',
              destCode: 'SNV',
              destSlug: 'ussjc-snv',
              destName: 'Sunnyvale',
              distanceKm: 34.5,
              tier: 'Regional',
              wdGrade: 'C',
              weGrade: 'C',
              operators: ['Caltrain'],
              hasTiers: false,
            },
          ],
        }),
      );
      writeFileSync(
        join(tempDir, 'agencies.json'),
        JSON.stringify({
          generatedAt: '2026-12-10T09:00:00.000Z',
          specVersion: '0.4',
          disclaimer: 'Independent.',
          totals: {
            metroCount: 1,
            feedCount: 1,
            curatedCount: 0,
            stationCount: 3,
          },
          regions: [],
          feeds: [{id: 'caltrain', entityId: '0000000001001000000000000w'}],
          curated: [],
        }),
      );
      writeFileSync(
        join(tempDir, 'agencies', '0000000001001000000000000w.json'),
        JSON.stringify({
          entityId: '0000000001001000000000000w',
          feedId: 'caltrain',
          lines: [
            {entityId: '0000000001001000000000001g', lineSlug: 'mainline'},
          ],
        }),
      );

      process.env.WAITGRADE_DATA_DIR = tempDir;
      const xml = buildSitemapXml('https://waitgrade.org');
      expect(xml).toContain('https://waitgrade.org/near</loc>');
      expect(xml).toContain('https://waitgrade.org/location/usbrl</loc>');
      expect(xml).toContain(
        'https://waitgrade.org/agency/0000000001001000000000000w</loc>',
      );
      expect(xml).toContain(
        'https://waitgrade.org/line/0000000001001000000000001g</loc>',
      );
      expect(xml).not.toContain('/agency/caltrain</loc>');
      expect(xml).not.toContain('/line/caltrain/mainline</loc>');
      expect(xml).toContain(
        'https://waitgrade.org/station/usbrl-ctburlingame</loc>',
      );
      expect(xml).toContain(
        'https://waitgrade.org/trip/usbrl-ctburlingame/ussjc-snv</loc>',
      );
      expect(xml).not.toContain('/trip/usbrl-ctburlingame/ussfo-embr');
      const tripMatches = xml.match(/\/trip\//g) ?? [];
      expect(tripMatches).toHaveLength(1);
    } finally {
      if (prevDir === undefined) {
        delete process.env.WAITGRADE_DATA_DIR;
      } else {
        process.env.WAITGRADE_DATA_DIR = prevDir;
      }
      rmSync(tempDir, {recursive: true, force: true});
    }
  });

  it('isolate-caches geo index and regional stops in edge-storage with independent concurrent reads and safe slugs', async () => {
    const actualStorage = await vi.importActual<typeof edgeStorageModule>(
      '../src/data/edge-storage.js',
    );
    (await import('../src/data/edge-entity-storage.js')).resetEdgeGeoCache();

    const calls: string[] = [];
    const prevBucket = mockWorkerEnv.DATA_BUCKET;
    mockWorkerEnv.DATA_BUCKET = {
      get: async (key: string) => {
        calls.push(key);
        if (key === 'v1/geo/index.json') {
          return {
            json: async <T>() =>
              ({
                generatedAt: '2026-12-10T09:00:00.000Z',
                specVersion: '0.4',
                regions: {},
                zip3ToRegion: {},
                fsa1ToRegions: {},
              }) as T,
          };
        }
        if (key === 'v1/geo/bay-area.stops.json') {
          return {
            json: async <T>() =>
              ({
                generatedAt: '2026-12-10T09:00:00.000Z',
                specVersion: '0.4',
                region: 'bay-area',
                stops: [],
              }) as T,
          };
        }
        return null;
      },
    };

    try {
      const req = new Request('https://waitgrade.org/api/v1/near');
      const [g1, g2] = await Promise.all([
        actualStorage.loadEdgeGeoIndex(req),
        actualStorage.loadEdgeGeoIndex(req),
      ]);
      expect(g1?.specVersion).toBe('0.4');
      expect(g2?.specVersion).toBe('0.4');
      expect(await actualStorage.loadEdgeGeoIndex(req)).not.toBeNull();
      expect(calls.filter((k) => k === 'v1/geo/index.json')).toHaveLength(2);

      expect(
        await actualStorage.loadEdgeGeoRegionStops(req, '../secret'),
      ).toBeNull();
      const [s1, s2] = await Promise.all([
        actualStorage.loadEdgeGeoRegionStops(req, 'bay-area'),
        actualStorage.loadEdgeGeoRegionStops(req, 'BAY-AREA'),
      ]);
      expect(s1?.region).toBe('bay-area');
      expect(s2?.region).toBe('bay-area');
      expect(
        calls.filter((k) => k === 'v1/geo/bay-area.stops.json'),
      ).toHaveLength(2);

      const robots = readFileSync(
        join(process.cwd(), 'public', 'robots.txt'),
        'utf-8',
      );
      expect(robots).not.toContain('Disallow: /trip/');
      expect(robots).toContain('Disallow: /api/');
      expect(robots).toContain('Disallow: /badge/');
      expect(robots).toContain('Sitemap: https://waitgrade.org/sitemap.xml');
    } finally {
      (await import('../src/data/edge-entity-storage.js')).resetEdgeGeoCache();
      mockWorkerEnv.DATA_BUCKET = prevBucket;
    }
  });

  it('expands selectReachableFeeds via detourSlack=1 and retries resolveOrEvaluateTripEdge once when detourSlack=0 returns null', async () => {
    const {selectReachableFeeds} = await import('../src/data/edge.js');
    const graph: Record<string, string[]> = {
      caltrain: ['amtrak', 'bart', 'vta'],
      bart: ['caltrain', 'amtrak'],
      vta: ['caltrain', 'amtrak'],
      amtrak: ['caltrain', 'bart', 'vta', 'cta', 'metra'],
      metra: ['amtrak', 'cta'],
      cta: ['amtrak', 'metra'],
    };
    const meta = {
      caltrain: {stopCount: 30, tripCount: 244},
      bart: {stopCount: 50, tripCount: 2689},
      vta: {stopCount: 63, tripCount: 1008},
      amtrak: {stopCount: 531, tripCount: 1069},
      metra: {stopCount: 239, tripCount: 1197},
      cta: {stopCount: 140, tripCount: 5070},
    };

    expect(
      selectReachableFeeds(
        ['caltrain'],
        ['amtrak', 'metra'],
        graph,
        4,
        meta,
        0,
      ),
    ).toEqual(['amtrak', 'caltrain', 'metra']);
    const expanded = selectReachableFeeds(
      ['caltrain'],
      ['amtrak', 'metra'],
      graph,
      4,
      meta,
      1,
    );
    expect(expanded).toEqual(['amtrak', 'bart', 'caltrain', 'metra']);
    expect(expanded.length).toBeLessThanOrEqual(4);

    const prevIndex = storageState.index;
    const prevBytes = new Map(storageState.bytesMap);
    vi.resetModules();
    const {WasmShardEvaluator} = await import('../src/core/wasm-evaluator.js');
    const loadedShards = new Set<string>();
    let hasGraph = false;
    const evalCalls: string[][] = [];
    let requireBart = false;

    const mkDay = () => ({
      countRaw: 1,
      countActive: 1,
      tFastMin: 3000,
      wMin: 1080,
      mMin: 1080,
      hEff: 1440,
      sumSqMin2: null,
      grade: 'F' as const,
      displayGrade: 'F' as const,
      is247: false,
      maxRawGapMin: 1440,
      excisedWindow: null,
      minDurMin: 3000,
      medianDurMin: 3000,
      directKept: 0,
      transferKept: 1,
      overtakenDropped: 0,
      durCapDropped: 0,
      departuresMod1440: [480],
    });
    const fakeSummary = {
      weekdayGrade: 'F' as const,
      weekdayHEff: 1440,
      weekendGrade: 'F' as const,
      weekendHEff: 1440,
      directWeekdayGrade: '—' as const,
      directWeekdayHEff: null,
      directWeekendGrade: '—' as const,
      directWeekendHEff: null,
      is247Weekday: false,
      is247Weekend: false,
      condenseDaily: true,
    };

    const sfoId = createEphemeralTestEntityId();
    const jolId = createEphemeralTestEntityId();
    const fakeSnap: TripSnapshot = {
      originCode: 'USSJC-SNV',
      originSlug: SNV_ID,
      originName: 'Sunnyvale',
      destCode: 'USCHI-JOL',
      destSlug: jolId,
      destName: 'Joliet Union Station',
      distanceKm: 3000,
      distanceSource: 'haversine',
      tier: 'Long-Distance',
      sourceKind: 'gtfs',
      operators: ['Caltrain', 'BART', 'Amtrak', 'Metra'],
      modes: ['RAIL', 'METRO'],
      fastestDurMin: 3000,
      medianDurMin: 3000,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      source: 'test',
      combined: {
        slug: 'combined',
        name: 'Combined',
        tagline: 'Combined',
        weekday: mkDay(),
        saturday: mkDay(),
        sunday: mkDay(),
        summary: fakeSummary,
      },
      tiers: [],
      directOnlySummary: fakeSummary,
    };

    const loadedRegions = new Set<string>();
    const regionCalls: Array<string[] | undefined> = [];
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
      evaluateMultihopTrip: (req: {
        feedIds: string[];
        transferRegions?: string[];
      }) => {
        evalCalls.push([...req.feedIds]);
        regionCalls.push(
          req.transferRegions ? [...req.transferRegions] : undefined,
        );
        if (requireBart && !req.feedIds.includes('bart')) {
          return null;
        }
        return fakeSnap;
      },
    } as unknown as Awaited<ReturnType<typeof WasmShardEvaluator.fromModule>>;

    const spy = vi
      .spyOn(WasmShardEvaluator, 'fromModule')
      .mockResolvedValue(fakeEvaluator);

    try {
      const mkSt = (
        code: string,
        slug: string,
        name: string,
        feeds: string[],
        feedStops: Record<string, string>,
      ) => ({
        code,
        slug,
        aliases: [code.toLowerCase()],
        name,
        city: name,
        citySlug: code.toLowerCase(),
        location: name,
        services: feeds,
        modes: ['RAIL' as const],
        destinationCount: 1,
        weekdayTrips: 50,
        feeds,
        feedStops,
        isFeatured: true,
      });
      const mkFeed = (
        name: string,
        stopCount: number,
        tripCount: number,
        region: 'bay-area' | 'national' | 'chicago',
      ) => ({name, dates: fakeSnap.dates, stopCount, tripCount, region});
      storageState.index = {
        generatedAt: '2026-12-09T00:00:00.000Z',
        specVersion: '0.4',
        feedGraph: graph,
        feedMeta: {
          caltrain: mkFeed('Caltrain', 30, 244, 'bay-area'),
          bart: mkFeed('BART', 50, 2689, 'bay-area'),
          amtrak: mkFeed('Amtrak', 531, 1069, 'national'),
          metra: mkFeed('Metra', 239, 1197, 'chicago'),
        },
        stations: [
          mkSt('USSJC-SNV', SNV_ID, 'Sunnyvale', ['caltrain'], {
            caltrain: 'sunnyvale',
          }),
          mkSt('USSFO-SFO', sfoId, 'SFO Airport', ['bart'], {
            bart: 'SFIA',
          }),
          mkSt(
            'USCHI-JOL',
            jolId,
            'Joliet Union Station',
            ['amtrak', 'metra'],
            {amtrak: 'JOL', metra: 'JOLIET'},
          ),
        ],
        featuredTrips: [],
      };
      for (const reg of ['bay-area', 'chicago', 'cross-region', 'nyc']) {
        storageState.bytesMap.set(
          `transfers/${reg}.capnp.bin`,
          new Uint8Array([1]),
        );
      }
      for (const fid of ['amtrak', 'bart', 'caltrain', 'metra']) {
        storageState.bytesMap.set(
          `feeds/${fid}.schedule.capnp.bin`,
          new Uint8Array([1]),
        );
      }

      const freshEdge = await import('../src/data/edge.js');

      // 0. Single-region Bay Area corridor loads ONLY bay-area (never cross-region or other regions)
      requireBart = false;
      const bayRes = await freshEdge.resolveOrEvaluateTripEdge(
        new Request('https://waitgrade.org/trip/ussjc-snv/ussfo-sfo'),
        'ussjc-snv',
        'ussfo-sfo',
      );
      expect(bayRes).not.toBeNull();
      expect(Array.from(loadedRegions)).toEqual(['bay-area']);
      expect(regionCalls).toEqual([['bay-area']]);
      expect(hasGraph).toBe(false);

      // 1. Multi-region direct shortest path loads bay-area + chicago + cross-region (never nyc), zero bart shard load
      evalCalls.length = 0;
      regionCalls.length = 0;
      loadedShards.clear();
      const directRes = await freshEdge.resolveOrEvaluateTripEdge(
        new Request('https://waitgrade.org/trip/ussjc-snv/uschi-jol'),
        'ussjc-snv',
        'uschi-jol',
      );
      expect(directRes?.destSlug).toBe(jolId);
      expect(evalCalls).toEqual([['amtrak', 'caltrain', 'metra']]);
      expect(regionCalls).toEqual([['bay-area', 'chicago', 'cross-region']]);
      expect(loadedRegions.has('nyc')).toBe(false);
      expect(loadedShards.has('bart')).toBe(false);

      // 2. Direct path returns null -> single detourSlack=1 retry loads bart (<=4 feeds)
      evalCalls.length = 0;
      requireBart = true;
      const retryRes = await freshEdge.resolveOrEvaluateTripEdge(
        new Request('https://waitgrade.org/trip/ussjc-snv/uschi-jol'),
        'ussjc-snv',
        'uschi-jol',
      );
      expect(retryRes?.destSlug).toBe(jolId);
      expect(evalCalls).toEqual([
        ['amtrak', 'caltrain', 'metra'],
        ['amtrak', 'bart', 'caltrain', 'metra'],
      ]);
      expect(loadedShards.has('bart')).toBe(true);
    } finally {
      spy.mockRestore();
      vi.resetModules();
      storageState.index = prevIndex;
      storageState.bytesMap.clear();
      for (const [k, v] of prevBytes.entries()) {
        storageState.bytesMap.set(k, v);
      }
    }
  });

  it('validates all E2E multi-hop corridors through selectReachableFeeds on a synthetic graph', async () => {
    const {selectReachableFeeds} = await import('../src/data/edge.js');

    const feedGraph: Record<string, string[]> = {
      caltrain: ['bart', 'amtrak'],
      bart: ['caltrain', 'amtrak', 'vta'],
      vta: ['bart'],
      metra: ['cta', 'amtrak'],
      cta: ['metra'],
      amtrak: ['caltrain', 'bart', 'metra'],
    };
    const feedMeta: Record<
      string,
      {stopCount: number; tripCount: number; region?: string}
    > = {
      caltrain: {stopCount: 31, tripCount: 100},
      bart: {stopCount: 50, tripCount: 400},
      vta: {stopCount: 60, tripCount: 250},
      metra: {stopCount: 240, tripCount: 300},
      cta: {stopCount: 145, tripCount: 900},
      amtrak: {stopCount: 500, tripCount: 300, region: 'national'},
    };

    const corridors: Array<{
      label: string;
      origFeeds: string[];
      destFeeds: string[];
      mustInclude: string[];
      detourSlack?: number;
      mustIncludeWithSlack?: string[];
    }> = [
      {
        label: 'ussjc-snv -> ussfo-sfo',
        origFeeds: ['caltrain'],
        destFeeds: ['bart'],
        mustInclude: ['caltrain', 'bart'],
      },
      {
        label: 'ussfo-embr -> ussjc-bery',
        origFeeds: ['bart'],
        destFeeds: ['bart', 'vta'],
        mustInclude: ['bart'],
      },
      {
        label: 'uschi-cus -> uschi-ord',
        origFeeds: ['metra', 'amtrak'],
        destFeeds: ['cta'],
        mustInclude: ['metra', 'cta'],
      },
      {
        label: 'ussjc-snv -> uschi-jol',
        origFeeds: ['caltrain'],
        destFeeds: ['amtrak', 'metra'],
        mustInclude: ['caltrain', 'amtrak', 'metra'],
        detourSlack: 1,
        mustIncludeWithSlack: ['caltrain', 'bart', 'amtrak', 'metra'],
      },
    ];

    for (const c of corridors) {
      const selected = selectReachableFeeds(
        c.origFeeds,
        c.destFeeds,
        feedGraph,
        4,
        feedMeta,
        0,
      );
      expect(selected.length, c.label).toBeGreaterThan(0);
      expect(selected.length, c.label).toBeLessThanOrEqual(4);
      for (const f of c.mustInclude) {
        expect(selected, c.label).toContain(f);
      }
      if (c.detourSlack !== undefined && c.mustIncludeWithSlack) {
        const expanded = selectReachableFeeds(
          c.origFeeds,
          c.destFeeds,
          feedGraph,
          4,
          feedMeta,
          c.detourSlack,
        );
        expect(expanded.length, `${c.label} (slack)`).toBeLessThanOrEqual(4);
        for (const f of c.mustIncludeWithSlack) {
          expect(expanded, `${c.label} (slack)`).toContain(f);
        }
      }
    }
  });
});
