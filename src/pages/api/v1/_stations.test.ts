import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SPEC_VERSION} from '../../../core/constants.js';
import {
  type StationsSearchResponse,
  decodeStationsCursor,
  encodeStationsCursor,
  parseStationsSearchParams,
} from '../../../core/stations-search.js';
import type {
  ClientSiteIndex,
  ClientSiteStation,
  FeedMetaEntry,
  RegionSearchFile,
} from '../../../core/types.js';
import type * as edgeMod from '../../../data/edge.js';

const mockState = vi.hoisted(() => ({
  clientIndex: null as ClientSiteIndex | null,
  regionShards: new Map<string, RegionSearchFile>(),
  loadEdgeIndexCalls: 0,
  regionCalls: [] as string[],
}));

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('../../../data/edge.js', async (importOriginal) => {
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

import {resetStationsPoolCache} from '../../../data/stations-pool.js';
import {GET, OPTIONS} from './stations.js';

const SAMPLE_DATES = {
  weekday: '2026-12-16',
  saturday: '2026-12-19',
  sunday: '2026-12-20',
};
const ALL_REGIONS = ['bay-area', 'nyc', 'philadelphia'];

function makeFeed(
  name: string,
  region: string,
  mode: FeedMetaEntry['mode'],
  regions?: string[],
): FeedMetaEntry {
  return {
    name,
    dates: SAMPLE_DATES,
    stopCount: 30,
    tripCount: 400,
    region,
    ...(regions ? {regions} : {}),
    mode,
  };
}

function parseRow(spec: string): ClientSiteStation {
  const [
    slug,
    name,
    region,
    svcs,
    modes,
    feeds,
    trips,
    dests,
    grade,
    feat,
    we,
  ] = spec.split('|');
  return {
    slug,
    name,
    code: slug.toUpperCase(),
    city: name,
    citySlug: slug.split('-')[0],
    location: `${name}, US`,
    region,
    services: svcs.split(','),
    modes: modes.split(',') as ClientSiteStation['modes'],
    feeds: feeds.split(','),
    weekdayTrips: Number(trips),
    weekendTrips: Number(we ?? 60),
    destinationCount: Number(dests),
    wdGrade: grade as ClientSiteStation['wdGrade'],
    weGrade: grade === 'A' ? 'B' : 'C',
    isFeatured: feat === '1',
  };
}

function seedFixture(): void {
  const bay = [
    'ussfo-embr|Embarcadero|bay-area|BART,Muni|METRO|bart|900|45|A|1',
    'ussfo-mlbr|Millbrae|bay-area|BART,Caltrain|METRO,RAIL|bart,caltrain|420|30|A|1',
    'usbrl-bway|Broadway|bay-area|Caltrain|RAIL|caltrain|0|20|—|0|36',
  ].map(parseRow);
  const nyc = [
    'usnyc-gct|Grand Central Terminal|nyc|Metro-North|RAIL|mnr|1200|60|A|1',
    'usnyc-nyp|NY Moynihan Train Hall|nyc|Amtrak,LIRR|HSR,RAIL|amtrak,lirr|850|55|A|1',
  ].map(parseRow);
  const phl = [
    'uslin-lnd|Lindenwold|philadelphia|NJ Transit,PATCO|RAIL,METRO|njt-rail,patco|950|25|B|0',
  ].map(parseRow);
  mockState.clientIndex = {
    specVersion: SPEC_VERSION,
    generatedAt: '2026-12-20T00:00:00.000Z',
    totalStationCount: 6,
    curatedMeta: [],
    featuredTrips: [],
    feedMeta: {
      bart: makeFeed('BART', 'bay-area', 'METRO', ['bay-area']),
      caltrain: makeFeed('Caltrain', 'bay-area', 'RAIL', ['bay-area']),
      'njt-rail': makeFeed('NJ Transit', 'nyc', 'RAIL', [
        'nyc',
        'philadelphia',
      ]),
      amtrak: makeFeed('Amtrak', 'national', 'RAIL'),
    },
    regions: {
      'bay-area': {stationCount: 3, searchFile: 'regions/bay-area.search.json'},
      nyc: {stationCount: 2, searchFile: 'regions/nyc.search.json'},
      philadelphia: {
        stationCount: 1,
        searchFile: 'regions/philadelphia.search.json',
      },
    },
    stations: [nyc[0], bay[0], nyc[1], bay[1]],
  };
  for (const [region, stations] of Object.entries({
    'bay-area': bay,
    nyc,
    philadelphia: phl,
  })) {
    mockState.regionShards.set(region, {
      specVersion: SPEC_VERSION,
      generatedAt: '2026-12-20T00:00:00.000Z',
      region,
      stations,
    });
  }
}

async function callApi(
  pathAndQuery: string,
  headers?: Record<string, string>,
): Promise<Response> {
  const request = new Request(`https://waitgrade.org${pathAndQuery}`, {
    headers,
  });
  return GET({request} as Parameters<typeof GET>[0]);
}

async function getJson(pathAndQuery: string): Promise<StationsSearchResponse> {
  return (await (await callApi(pathAndQuery)).json()) as StationsSearchResponse;
}

function slugs(res: StationsSearchResponse): string[] {
  return res.stations.map((s) => s.slug);
}

beforeEach(() => {
  resetStationsPoolCache();
  mockState.clientIndex = null;
  mockState.regionShards.clear();
  mockState.loadEdgeIndexCalls = 0;
  mockState.regionCalls = [];
  seedFixture();
});

afterEach(() => vi.clearAllMocks());

describe('parseStationsSearchParams & cursor codec', () => {
  it('encodes/decodes cursors and validates query params strictly', () => {
    expect(encodeStationsCursor(50)).toBe('o:50');
    expect(decodeStationsCursor('o:50')).toBe(50);
    expect(decodeStationsCursor('invalid')).toBeNull();
    expect(decodeStationsCursor('o:-1')).toBeNull();
    const okUrl =
      'https://waitgrade.org/api/v1/stations?region=bay-area&q=Millbrae&mode=rail&agency=caltrain&sort=alpha&limit=25&cursor=o:25';
    expect(parseStationsSearchParams(new URL(okUrl))).toEqual({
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
    const invalid =
      '?limit=0 ?limit=999 ?limit=abc ?offset=-1 ?cursor=not-a-cursor ?region=../etc ?agency=bad/slug ?mode=spaceship ?sort=bogus ?dir=sideways ?q=hello%00world'.split(
        ' ',
      );
    for (const bad of [...invalid, `?q=${'a'.repeat(129)}`]) {
      const u = new URL(`https://waitgrade.org/api/v1/stations${bad}`);
      expect(parseStationsSearchParams(u).ok).toBe(false);
    }
  });
});

describe('GET /api/v1/stations paginated bounded search API', () => {
  it('handles CORS OPTIONS, 400 on bad params, and 503 when snapshot missing', async () => {
    const optRes = await OPTIONS({} as Parameters<typeof OPTIONS>[0]);
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const badRes = await callApi('/api/v1/stations?limit=999');
    expect(badRes.status).toBe(400);
    expect(badRes.headers.get('Cache-Control')).toBe('no-store');
    mockState.clientIndex = null;
    const unavailRes = await callApi('/api/v1/stations');
    expect(unavailRes.status).toBe(503);
    expect(unavailRes.headers.get('Cache-Control')).toBe('no-store');
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('paginates full merged pool consistently across featured boundary with 304 ETag (#185)', async () => {
    const res1 = await callApi('/api/v1/stations?limit=2');
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-WaitGrade-Spec')).toBe('0.4');
    const page1 = (await res1.json()) as StationsSearchResponse;
    expect(page1.total).toBe(6);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe('o:2');
    // Non-featured Lindenwold (950 trips) must precede featured Embarcadero (900).
    expect(slugs(page1)).toEqual(['usnyc-gct', 'uslin-lnd']);
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);
    const etag = res1.headers.get('ETag') ?? '';
    expect(etag).toBeTruthy();
    const res304 = await callApi('/api/v1/stations?limit=2', {
      'If-None-Match': etag,
    });
    expect(res304.status).toBe(304);

    mockState.regionCalls = [];
    const seen = slugs(page1);
    const trips = page1.stations.map((s) => s.weekdayTrips ?? 0);
    let cursor = page1.nextCursor;
    let pages = 1;
    while (cursor) {
      const page = await getJson(`/api/v1/stations?limit=2&cursor=${cursor}`);
      expect(page.total).toBe(6);
      seen.push(...slugs(page));
      trips.push(...page.stations.map((s) => s.weekdayTrips ?? 0));
      cursor = page.nextCursor;
      pages += 1;
    }
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(6);
    expect(seen).toEqual([
      'usnyc-gct',
      'uslin-lnd',
      'ussfo-embr',
      'usnyc-nyp',
      'ussfo-mlbr',
      'usbrl-bway',
    ]);
    for (let i = 1; i < trips.length; i++) {
      expect(trips[i]).toBeLessThanOrEqual(trips[i - 1]);
    }
    expect(mockState.regionCalls).toEqual([]);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('loads only listed region shards for agencies and falls back on legacy feedMeta (#186)', async () => {
    const reg = await getJson('/api/v1/stations?region=bay-area&sort=alpha');
    expect(reg.region).toBe('bay-area');
    expect(reg.total).toBe(3);
    expect(slugs(reg)).toEqual(['usbrl-bway', 'ussfo-embr', 'ussfo-mlbr']);
    expect(mockState.regionCalls).toEqual(['bay-area']);

    mockState.regionCalls = [];
    const caltrain = await getJson('/api/v1/stations?agency=caltrain');
    expect(caltrain.agency).toBe('caltrain');
    expect(slugs(caltrain)).toEqual(['ussfo-mlbr', 'usbrl-bway']);
    expect(mockState.regionCalls).toEqual(['bay-area']);

    mockState.regionCalls = [];
    const njt = await getJson('/api/v1/stations?agency=njt-rail&q=lindenwold');
    expect(slugs(njt)).toEqual(['uslin-lnd']);
    expect(mockState.regionCalls).toEqual(['nyc', 'philadelphia']);

    // Legacy snapshot without feedMeta.regions falls back to merged pool.
    delete mockState.clientIndex?.feedMeta?.['njt-rail']?.regions;
    mockState.regionCalls = [];
    const leg = await getJson('/api/v1/stations?agency=njt-rail&q=lindenwold');
    expect(slugs(leg)).toEqual(['uslin-lnd']);
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });

  it('reuses memoized pool, refreshes on reset/generatedAt change, and handles punctuation queries (#250)', async () => {
    expect(slugs(await getJson('/api/v1/stations?q=broadway'))).toEqual([
      'usbrl-bway',
    ]);
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);

    mockState.regionCalls = [];
    const punct = await getJson('/api/v1/stations?q=!!!');
    expect(punct.total).toBe(0);
    expect(punct.stations).toEqual([]);
    const rail = await getJson('/api/v1/stations?mode=rail&sort=destinations');
    expect(slugs(rail)).toEqual([
      'usnyc-gct',
      'usnyc-nyp',
      'ussfo-mlbr',
      'uslin-lnd',
      'usbrl-bway',
    ]);
    expect(slugs(await getJson('/api/v1/stations?mode=HSR'))).toEqual([
      'usnyc-nyp',
    ]);
    expect(mockState.regionCalls).toEqual([]);

    resetStationsPoolCache();
    await callApi('/api/v1/stations?limit=2');
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);

    mockState.regionCalls = [];
    if (mockState.clientIndex) {
      mockState.clientIndex = {
        ...mockState.clientIndex,
        generatedAt: '2026-12-21T00:00:00.000Z',
      };
    }
    await callApi('/api/v1/stations?limit=2');
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);

    const grade = await getJson('/api/v1/stations?region=bay-area&sort=grade');
    expect(slugs(grade)).toEqual(['ussfo-embr', 'ussfo-mlbr', 'usbrl-bway']);

    // Transient missing shard must not poison the isolate merged-pool cache.
    const savedPhl = mockState.regionShards.get('philadelphia');
    resetStationsPoolCache();
    mockState.regionShards.delete('philadelphia');
    mockState.regionCalls = [];
    expect((await getJson('/api/v1/stations?limit=2')).total).toBe(5);
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);
    if (savedPhl) {
      mockState.regionShards.set('philadelphia', savedPhl);
    }
    mockState.regionCalls = [];
    expect((await getJson('/api/v1/stations?limit=2')).total).toBe(6);
    expect(mockState.regionCalls).toEqual(ALL_REGIONS);
    expect(mockState.loadEdgeIndexCalls).toBe(0);
  });
});
