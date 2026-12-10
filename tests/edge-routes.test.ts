import {describe, expect, it, vi} from 'vitest';
import type {SiteIndex, StationHubSnapshot} from '../src/core/types.js';

const storageState = {
  index: null as SiteIndex | null,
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
  loadEdgeFeedState: async () => null,
  loadEdgeShard: async () => null,
  loadEdgeBytes: async () => null,
  loadEdgeJson: async (_req: Request, rel: string) =>
    storageState.jsonMap.get(rel) ?? null,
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
    expect(wwwRedir.headers.get('CDN-Cache-Control')).toContain(
      'max-age=86400',
    );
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
});
