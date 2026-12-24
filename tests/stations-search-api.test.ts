import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  type StationsSearchResponse,
  decodeStationsCursor,
  encodeStationsCursor,
  parseStationsSearchParams,
} from '../src/core/stations-search.js';
import type {
  ClientSiteIndex,
  ClientSiteStation,
  FeedMetaEntry,
  RegionSearchFile,
} from '../src/core/types.js';
import type * as edgeMod from '../src/data/edge.js';

const mockState = vi.hoisted(() => ({
  clientIndex: null as ClientSiteIndex | null,
  regionShards: new Map<string, RegionSearchFile>(),
  loadEdgeIndexCalls: 0,
  regionCalls: [] as string[],
}));

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('../src/data/edge.js', async (importOriginal) => {
  const actual = await importOriginal<typeof edgeMod>();
  return {
    ...actual,
    loadEdgeIndex: vi.fn(async () => {
      mockState.loadEdgeIndexCalls += 1;
      throw new Error('loadEdgeIndex must never be called by /api/v1/stations');
    }),
    loadEdgeClientIndex: vi.fn(async () => mockState.clientIndex),
    loadEdgeRegionSearch: vi.fn(async (_req: Request, region: string) => {
      mockState.regionCalls.push(region);
      return mockState.regionShards.get(region) ?? null;
    }),
  };
});

import {GET, OPTIONS} from '../src/pages/api/v1/stations.js';

const SAMPLE_DATES = {
  weekday: '2026-12-16',
  saturday: '2026-12-19',
  sunday: '2026-12-20',
};

function makeFeed(
  name: string,
  region: string,
  mode: FeedMetaEntry['mode'],
): FeedMetaEntry {
  return {
    name,
    dates: SAMPLE_DATES,
    stopCount: 30,
    tripCount: 400,
    region,
    mode,
  };
}

function makeStation(
  partial: Partial<ClientSiteStation> & {slug: string; name: string},
): ClientSiteStation {
  return {
    code: partial.slug.toUpperCase(),
    city: 'Sample City',
    citySlug: 'ussmp',
    location: 'Sample City, CA',
    region: 'bay-area',
    services: ['Caltrain'],
    modes: ['RAIL'],
    destinationCount: 15,
    weekdayTrips: 100,
    weekendTrips: 60,
    feeds: ['caltrain'],
    wdGrade: 'B',
    weGrade: 'C',
    ...partial,
  };
}

function seedFixture(): void {
  const bayStations: ClientSiteStation[] = [
    makeStation({
      slug: 'ussfo-embr',
      name: 'Embarcadero',
      city: 'San Francisco',
      citySlug: 'ussfo',
      services: ['BART', 'Muni'],
      modes: ['METRO'],
      feeds: ['bart'],
      weekdayTrips: 900,
      destinationCount: 45,
      wdGrade: 'A★',
      weGrade: 'A',
      isFeatured: true,
    }),
    makeStation({
      slug: 'ussfo-mlbr',
      name: 'Millbrae',
      city: 'Millbrae',
      citySlug: 'usmlb',
      services: ['BART', 'Caltrain'],
      modes: ['METRO', 'RAIL'],
      feeds: ['bart', 'caltrain'],
      weekdayTrips: 420,
      destinationCount: 30,
      wdGrade: 'A',
      weGrade: 'B',
      isFeatured: true,
    }),
    makeStation({
      slug: 'usbrl-bway',
      name: 'Broadway',
      city: 'Burlingame',
      citySlug: 'usbrl',
      weekdayTrips: 0,
      weekendTrips: 36,
      destinationCount: 20,
      wdGrade: '—',
    }),
  ];
  const nycBase = {
    city: 'New York',
    citySlug: 'usnyc',
    location: 'New York, NY',
    region: 'nyc',
    weGrade: 'A' as const,
    isFeatured: true,
  };
  const nycStations: ClientSiteStation[] = [
    makeStation({
      ...nycBase,
      slug: 'usnyc-gct',
      name: 'Grand Central Terminal',
      services: ['Metro-North'],
      feeds: ['mnr'],
      weekdayTrips: 1200,
      destinationCount: 60,
      wdGrade: 'A★',
    }),
    makeStation({
      ...nycBase,
      slug: 'usnyc-nyp',
      name: 'NY Moynihan Train Hall',
      services: ['Amtrak', 'LIRR'],
      modes: ['HSR', 'RAIL'],
      feeds: ['amtrak', 'lirr'],
      weekdayTrips: 850,
      destinationCount: 55,
      wdGrade: 'A',
    }),
  ];
  mockState.clientIndex = {
    specVersion: '0.4',
    generatedAt: '2026-12-20T00:00:00.000Z',
    totalStationCount: 5,
    feedMeta: {
      bart: makeFeed('BART', 'bay-area', 'METRO'),
      caltrain: makeFeed('Caltrain', 'bay-area', 'RAIL'),
      amtrak: makeFeed('Amtrak', 'national', 'RAIL'),
    },
    curatedMeta: [],
    regions: {
      'bay-area': {stationCount: 3, searchFile: 'regions/bay-area.search.json'},
      nyc: {stationCount: 2, searchFile: 'regions/nyc.search.json'},
    },
    stations: [nycStations[0], bayStations[0], nycStations[1], bayStations[1]],
    featuredTrips: [],
  };
  for (const [region, stations] of [
    ['bay-area', bayStations],
    ['nyc', nycStations],
  ] as const) {
    mockState.regionShards.set(region, {
      specVersion: '0.4',
      generatedAt: '2026-12-20T00:00:00.000Z',
      region,
      stations: [...stations],
    });
  }
}

async function callStationsApi(
  pathAndQuery: string,
  headers?: Record<string, string>,
): Promise<Response> {
  const request = new Request(`https://waitgrade.org${pathAndQuery}`, {
    headers,
  });
  return GET({request} as Parameters<typeof GET>[0]);
}

beforeEach(() => {
  mockState.clientIndex = null;
  mockState.regionShards.clear();
  mockState.loadEdgeIndexCalls = 0;
  mockState.regionCalls = [];
  seedFixture();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('parseStationsSearchParams & cursor codec', () => {
  it('encodes/decodes cursors and validates query params strictly', () => {
    expect(encodeStationsCursor(50)).toBe('o:50');
    expect(decodeStationsCursor('o:50')).toBe(50);
    expect(decodeStationsCursor('invalid')).toBeNull();
    expect(decodeStationsCursor('o:-1')).toBeNull();

    const ok = parseStationsSearchParams(
      new URL(
        'https://waitgrade.org/api/v1/stations?region=bay-area&q=Millbrae&mode=rail&agency=caltrain&sort=alpha&limit=25&cursor=o:25',
      ),
    );
    expect(ok).toEqual({
      ok: true,
      region: 'bay-area',
      q: 'Millbrae',
      mode: 'RAIL',
      agency: 'caltrain',
      sort: 'alpha',
      sortExplicit: true,
      dir: 'asc',
      limit: 25,
      offset: 25,
    });

    for (const bad of [
      '?limit=0',
      '?limit=999',
      '?limit=abc',
      '?offset=-1',
      '?cursor=not-a-cursor',
      '?region=../etc',
      '?agency=bad/slug',
      '?mode=spaceship',
      '?sort=bogus',
      '?dir=sideways',
      `?q=${'a'.repeat(129)}`,
      '?q=hello%00world',
    ]) {
      expect(
        parseStationsSearchParams(
          new URL(`https://waitgrade.org/api/v1/stations${bad}`),
        ).ok,
      ).toBe(false);
    }
  });
});

describe('GET /api/v1/stations paginated bounded search API', () => {
  it('handles CORS OPTIONS, 400 on bad params, and 503 when snapshot missing', async () => {
    const optRes = await OPTIONS({} as Parameters<typeof OPTIONS>[0]);
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const badRes = await callStationsApi('/api/v1/stations?limit=999');
    expect(badRes.status).toBe(400);
    expect(badRes.headers.get('Cache-Control')).toBe('no-store');

    mockState.clientIndex = null;
    const unavailRes = await callStationsApi('/api/v1/stations');
    expect(unavailRes.status).toBe(503);
    expect(unavailRes.headers.get('Cache-Control')).toBe('no-store');
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('serves bounded page 1 with 0 shard reads, negotiates 304 ETag, and paginates via cursor', async () => {
    const res1 = await callStationsApi('/api/v1/stations?limit=2');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-WaitGrade-Spec')).toBe('0.4');
    const page1 = (await res1.json()) as StationsSearchResponse;
    expect(page1.total).toBe(5);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe('o:2');
    expect(page1.stations.map((s) => s.slug)).toEqual([
      'usnyc-gct',
      'ussfo-embr',
    ]);
    expect(mockState.regionCalls).toEqual([]);

    const etag = res1.headers.get('ETag');
    expect(etag).toBeTruthy();
    const res304 = await callStationsApi('/api/v1/stations?limit=2', {
      'If-None-Match': etag ?? '',
    });
    expect(res304.status).toBe(304);

    const res2 = await callStationsApi(
      `/api/v1/stations?limit=2&cursor=${page1.nextCursor}`,
    );
    const page2 = (await res2.json()) as StationsSearchResponse;
    expect(page2.nextCursor).toBe('o:4');
    expect(page2.stations.map((s) => s.slug)).toEqual([
      'usnyc-nyp',
      'ussfo-mlbr',
    ]);

    const res3 = await callStationsApi(
      `/api/v1/stations?limit=2&cursor=${page2.nextCursor}`,
    );
    const page3 = (await res3.json()) as StationsSearchResponse;
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();
    expect(page3.stations.map((s) => s.slug)).toEqual(['usbrl-bway']);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('loads ONLY the requested region shard for ?region= and non-national ?agency=', async () => {
    const regRes = await callStationsApi(
      '/api/v1/stations?region=bay-area&sort=alpha&dir=asc',
    );
    const regData = (await regRes.json()) as StationsSearchResponse;
    expect(regData.region).toBe('bay-area');
    expect(regData.total).toBe(3);
    expect(regData.stations.map((s) => s.slug)).toEqual([
      'usbrl-bway',
      'ussfo-embr',
      'ussfo-mlbr',
    ]);
    expect(mockState.regionCalls).toEqual(['bay-area']);

    mockState.regionCalls = [];
    const agRes = await callStationsApi('/api/v1/stations?agency=caltrain');
    const agData = (await agRes.json()) as StationsSearchResponse;
    expect(agData.agency).toBe('caltrain');
    expect(agData.stations.map((s) => s.slug)).toEqual([
      'ussfo-mlbr',
      'usbrl-bway',
    ]);
    expect(mockState.regionCalls).toEqual(['bay-area']);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('supports ?q= relevance search, ?mode= filtering, and ?sort=grade/destinations', async () => {
    const qData = (await (
      await callStationsApi('/api/v1/stations?q=broadway')
    ).json()) as StationsSearchResponse;
    expect(qData.stations.map((s) => s.slug)).toEqual(['usbrl-bway']);

    const railData = (await (
      await callStationsApi(
        '/api/v1/stations?mode=rail&sort=destinations&dir=desc',
      )
    ).json()) as StationsSearchResponse;
    expect(railData.mode).toBe('RAIL');
    expect(railData.stations.map((s) => s.slug)).toEqual([
      'usnyc-gct',
      'usnyc-nyp',
      'ussfo-mlbr',
      'usbrl-bway',
    ]);

    const hsrData = (await (
      await callStationsApi('/api/v1/stations?mode=HSR')
    ).json()) as StationsSearchResponse;
    expect(hsrData.stations.map((s) => s.slug)).toEqual(['usnyc-nyp']);

    const gradeData = (await (
      await callStationsApi(
        '/api/v1/stations?region=bay-area&sort=grade&dir=desc',
      )
    ).json()) as StationsSearchResponse;
    expect(gradeData.stations.map((s) => s.slug)).toEqual([
      'ussfo-embr',
      'ussfo-mlbr',
      'usbrl-bway',
    ]);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });
});
