import {describe, expect, it, vi} from 'vitest';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  LineReportSnapshot,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import type {EdgeFeedState} from '../src/data/edge-storage.js';
import * as tripApi from '../src/pages/api/v1/trip/[originSlug]/[destSlug].js';
import * as stationOgPng from '../src/pages/og/station/[stationSlug].png.js';
import * as tripOgPng from '../src/pages/og/trip/[originSlug]/[destSlug].png.js';

const storageState = {
  index: null as SiteIndex | null,
  agencies: null as AgenciesDirectoryData | null,
  feedState: null as EdgeFeedState | null,
  changelog: null as ChangelogData | null,
  jsonMap: new Map<string, unknown>(),
};

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('@astrojs/cloudflare/handler', () => ({
  handle: async () => new Response('astro-ssr-ok', {status: 200}),
}));
vi.mock('../src/data/edge-storage.js', () => ({
  ISOLATE_TTL_MS: 300_000,
  loadEdgeIndex: async () => storageState.index,
  loadEdgeIndexWithMeta: async () =>
    storageState.index ? {value: storageState.index, loadedAt: 1} : null,
  loadEdgeAgencies: async () => storageState.agencies,
  loadEdgeFeedState: async () => storageState.feedState,
  loadEdgeChangelog: async () => storageState.changelog,
  loadEdgeBytes: async () => null,
  loadEdgeJson: async (_req: Request, rel: string) =>
    storageState.jsonMap.get(rel) ?? null,
  loadEdgeAgencyReport: async (_req: Request, feedId: string) => {
    const clean = feedId.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(clean) || clean.length > 128) {
      return null;
    }
    return (
      (storageState.jsonMap.get(`agencies/${clean}.json`) as
        AgencyReportSnapshot | undefined) ?? null
    );
  },
  loadEdgeLineReport: async (
    _req: Request,
    feedId: string,
    lineSlug: string,
  ) => {
    const cleanFeed = feedId.trim().toLowerCase();
    const cleanLine = lineSlug.trim().toLowerCase();
    if (
      !/^[a-z0-9-]+$/.test(cleanFeed) ||
      !/^[a-z0-9-]+$/.test(cleanLine) ||
      cleanFeed.length > 128 ||
      cleanLine.length > 128
    ) {
      return null;
    }
    return (
      (storageState.jsonMap.get(`lines/${cleanFeed}/${cleanLine}.json`) as
        LineReportSnapshot | undefined) ?? null
    );
  },
}));

const sampleStation: StationHubSnapshot = {
  code: 'CTB',
  slug: 'usbrl-ctburlingame',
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
      destSlug: 'ussfo-sf',
      destName: 'San Francisco',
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

const sampleIndex: SiteIndex = {
  generatedAt: '2026-12-09T00:00:00.000Z',
  specVersion: '0.3',
  stations: [
    {
      code: 'CTB',
      slug: 'usbrl-ctburlingame',
      name: 'Burlingame',
      city: 'Burlingame',
      citySlug: 'burlingame-ca',
      location: 'Burlingame, CA',
      services: ['Caltrain'],
      modes: ['RAIL'],
      destinationCount: 1,
      weekdayTrips: 60,
      feeds: ['caltrain'],
      isFeatured: true,
    },
  ],
  featuredTrips: [],
};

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

    // 2. Index & station loaded -> valid service returns 200; unknown ?service=bogus returns 404 no-store
    storageState.index = sampleIndex;
    storageState.jsonMap.set('stations/usbrl-ctburlingame.json', sampleStation);

    const api200 = await callRoute(
      stationApi.GET,
      'https://waitgrade.org/api/v1/station/usbrl-ctburlingame?service=caltrain',
      {stationSlug: 'usbrl-ctburlingame'},
    );
    expect(api200.status).toBe(200);
    expect(api200.headers.get('CDN-Cache-Control')).toContain('max-age=86400');

    const apiBogus = await callRoute(
      stationApi.GET,
      'https://waitgrade.org/api/v1/station/usbrl-ctburlingame?service=bogus',
      {stationSlug: 'usbrl-ctburlingame'},
    );
    expect(apiBogus.status).toBe(404);
    expect(apiBogus.headers.get('Cache-Control')).toBe('no-store');

    const badgeBogus = await callRoute(
      stationBadge.GET,
      'https://waitgrade.org/badge/station/usbrl-ctburlingame.svg?service=bogus',
      {stationSlug: 'usbrl-ctburlingame'},
    );
    expect(badgeBogus.status).toBe(404);
    expect(badgeBogus.headers.get('Cache-Control')).toBe('no-store');
    expect(badgeBogus.headers.get('Content-Security-Policy')).toContain(
      'sandbox',
    );
  });

  it('serves edge-cached 1200x630 PNG OG cards with ETag 304 and trip weekdayPeriods.evening', async () => {
    const prevIdx = storageState.index;
    const prevTrip = storageState.jsonMap.get(
      'trips/usbrl-ctburlingame__ussjc-snv.json',
    );
    const prevStation = storageState.jsonMap.get(
      'stations/usbrl-ctburlingame.json',
    );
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

    try {
      storageState.index = {
        specVersion: '0.3',
        generatedAt: '2026-12-09T00:00:00Z',
        stations: [
          {
            code: 'CTB',
            slug: 'usbrl-ctburlingame',
            name: 'Burlingame',
            city: 'Burlingame',
            citySlug: 'burlingame',
            location: 'Burlingame, CA',
            region: 'bay-area',
            services: ['Caltrain'],
            modes: ['RAIL'],
            destinationCount: 25,
            weekdayTrips: 90,
            isFeatured: true,
            wdGrade: 'C',
            weGrade: 'C',
          },
          {
            code: 'SNV',
            slug: 'ussjc-snv',
            name: 'Sunnyvale',
            city: 'Sunnyvale',
            citySlug: 'sunnyvale',
            location: 'Sunnyvale, CA',
            region: 'bay-area',
            services: ['Caltrain'],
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
      storageState.jsonMap.set(
        'stations/usbrl-ctburlingame.json',
        sampleStation,
      );
      storageState.jsonMap.set(
        'trips/usbrl-ctburlingame__ussjc-snv.json',
        tripFixture,
      );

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
      storageState.index = prevIdx;
      if (prevTrip === undefined) {
        storageState.jsonMap.delete('trips/usbrl-ctburlingame__ussjc-snv.json');
      } else {
        storageState.jsonMap.set(
          'trips/usbrl-ctburlingame__ussjc-snv.json',
          prevTrip,
        );
      }
      if (prevStation === undefined) {
        storageState.jsonMap.delete('stations/usbrl-ctburlingame.json');
      } else {
        storageState.jsonMap.set(
          'stations/usbrl-ctburlingame.json',
          prevStation,
        );
      }
    }
  });

  it('scopes /api/v1/od/* via CUE aliases and feedIds/feedStops without global -<suffix> fallback', async () => {
    const odApi =
      await import('../src/pages/api/v1/od/[agency]/[origin]/[dest].js');
    const prevIdx = storageState.index;
    const prevTrip = storageState.jsonMap.get(
      'trips/usbrl-ctburlingame__ussjc-snv.json',
    );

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

    try {
      storageState.index = {
        generatedAt: '2026-12-09T00:00:00Z',
        specVersion: '0.3',
        stations: [
          {
            code: 'USBRL-CTB',
            slug: 'usbrl-ctburlingame',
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
            aliases: ['burlingame'],
            sourceKind: 'gtfs',
          },
          {
            code: 'USSJC-SNV',
            slug: 'ussjc-snv',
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
            aliases: ['sunnyvale'],
            sourceKind: 'gtfs',
          },
        ],
        featuredTrips: [
          {
            tripSlug: 'usbrl-ctburlingame__ussjc-snv',
            originCode: 'USBRL-CTB',
            originSlug: 'usbrl-ctburlingame',
            originName: 'Burlingame',
            destCode: 'USSJC-SNV',
            destSlug: 'ussjc-snv',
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
      storageState.jsonMap.set(
        'trips/usbrl-ctburlingame__ussjc-snv.json',
        caltrainTrip,
      );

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
      storageState.index = prevIdx;
      if (prevTrip === undefined) {
        storageState.jsonMap.delete('trips/usbrl-ctburlingame__ussjc-snv.json');
      } else {
        storageState.jsonMap.set(
          'trips/usbrl-ctburlingame__ussjc-snv.json',
          prevTrip,
        );
      }
    }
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
        specVersion: '0.3',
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
        specVersion: '0.3',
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
        'public, max-age=3600, stale-while-revalidate=86400',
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
          name: string;
          updatedAt?: string;
          coverage?: {includedSummary: string};
          modes?: string[];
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
        specVersion: '0.3',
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
      expect(res.headers.get('x-waitgrade-spec')).toBe('0.3');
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

  it('serves /api/v1/agency/[feedId] with health merging, ETag 304, CORS, and 404/503 semantics', async () => {
    const agencyApi = await import('../src/pages/api/v1/agency/[feedId].js');
    const prevIndex = storageState.index;
    const prevAgencies = storageState.agencies;
    const prevFeedState = storageState.feedState;
    const prevReport = storageState.jsonMap.get('agencies/caltrain.json');

    try {
      storageState.index = null;
      storageState.agencies = null;
      storageState.feedState = null;
      storageState.jsonMap.delete('agencies/caltrain.json');

      const badSlugRes = await agencyApi.GET({
        request: new Request('https://waitgrade.org/api/v1/agency/bad_slug'),
        params: {feedId: 'bad_slug'},
      } as never);
      expect(badSlugRes.status).toBe(404);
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

      storageState.jsonMap.set('agencies/caltrain.json', sampleReport);
      storageState.feedState = {
        specVersion: '0.3',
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
      expect(res.headers.get('x-waitgrade-spec')).toBe('0.3');
      expect(res.headers.get('cdn-cache-control')).toContain('max-age=86400');
      const etag = res.headers.get('etag');
      expect(etag).toBeTruthy();

      const body = (await res.json()) as AgencyReportSnapshot;
      expect(body.feedId).toBe('caltrain');
      expect(body.lines).toHaveLength(1);
      expect(body.health?.checkedAt).toBe('2026-12-10T06:00:00.000Z');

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
      storageState.index = prevIndex;
      storageState.agencies = prevAgencies;
      storageState.feedState = prevFeedState;
      if (prevReport === undefined) {
        storageState.jsonMap.delete('agencies/caltrain.json');
      } else {
        storageState.jsonMap.set('agencies/caltrain.json', prevReport);
      }
    }
  });
});
