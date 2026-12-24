import {afterEach, describe, expect, it, vi} from 'vitest';
import type {StationsSearchResponse} from '../src/core/stations-search.js';
import type {
  ClientSiteIndex,
  GeoIndex,
  GeoPlaceEntry,
  GeoRegionPlacesFile,
  RegionSearchFile,
} from '../src/core/types.js';
import * as clientIndexMod from '../src/islands/client-index.js';
import {
  formatPlaceOptionKind,
  inferGeoRegionsForQuery,
  isPostalCodeQuery,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  looksLikeStreetAddress,
  quantizeCoord,
  resetClientSiteIndexCache,
  resolveBestGeoPlace,
  searchStationsApi,
  snapNearRadiusM,
} from '../src/islands/client-index.js';

afterEach(() => {
  resetClientSiteIndexCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeClientIndex(): ClientSiteIndex {
  return {
    generatedAt: '2026-12-15T00:00:00.000Z',
    specVersion: '0.4',
    totalStationCount: 3,
    regions: {
      'bay-area': {
        stationCount: 2,
        searchFile: 'regions/bay-area.search.json',
      },
      nyc: {
        stationCount: 1,
        searchFile: 'regions/nyc.search.json',
      },
    },
    stations: [
      {
        code: 'USSFO-MLBR',
        slug: 'ussfo-mlbr',
        name: 'Millbrae',
        city: 'Millbrae',
        citySlug: 'usmlb',
        location: 'Millbrae, CA',
        region: 'bay-area',
        services: ['BART'],
        modes: ['METRO'],
        destinationCount: 10,
        weekdayTrips: 200,
        isFeatured: true,
      },
    ],
    featuredTrips: [],
  };
}

describe('client-index cache resilience', () => {
  it('returns null without fetching when window is undefined (SSR) and does not export loadAllRegionSearchStations', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect('loadAllRegionSearchStations' in clientIndexMod).toBe(false);
    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadRegionSearchStations('bay-area')).toBeNull();
    expect(await searchStationsApi({q: 'Millbrae'})).toBeNull();
    expect(await loadGeoIndex()).toBeNull();
    expect(await loadGeoPlaces('bay-area')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches /data/v1/client-index.json and clears cache after network rejection so the next call retries and succeeds', async () => {
    const validIndex = makeClientIndex();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validIndex), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      );
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadClientSiteIndex()).toEqual(validIndex);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/data/v1/client-index.json');
  });

  it('clears cache on HTTP errors and invalid payloads, and memoizes valid responses', async () => {
    const validIndex = makeClientIndex();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Server Error', {status: 500}))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({invalid: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(validIndex), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
      );
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadClientSiteIndex()).toBeNull();

    const firstValid = await loadClientSiteIndex();
    const secondValid = await loadClientSiteIndex();
    expect(firstValid).toEqual(validIndex);
    expect(secondValid).toEqual(validIndex);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('regional search shard and paginated API loaders', () => {
  it('memoizes regional search shards per region and clears only failed regions on retry', async () => {
    const baySearch: RegionSearchFile = {
      generatedAt: '2026-12-15T00:00:00.000Z',
      specVersion: '0.4',
      region: 'bay-area',
      stations: [
        {
          code: 'USSFO-BWAY',
          slug: 'ussfo-bway',
          name: 'Broadway',
          city: 'Burlingame',
          citySlug: 'usbrl',
          location: 'Burlingame, CA',
          region: 'bay-area',
          services: ['Caltrain'],
          modes: ['RAIL'],
          destinationCount: 10,
          weekdayTrips: 0,
        },
      ],
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/data/v1/regions/bay-area.search.json') {
        if (fetchMock.mock.calls.length === 1) {
          return new Response('down', {status: 503});
        }
        return new Response(JSON.stringify(baySearch), {status: 200});
      }
      return new Response('bad', {status: 404});
    });

    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadRegionSearchStations('../etc/passwd')).toBeNull();
    expect(await loadRegionSearchStations('bay-area')).toBeNull();

    const firstOk = await loadRegionSearchStations('bay-area');
    const secondOk = await loadRegionSearchStations('bay-area');
    expect(firstOk).toEqual(baySearch.stations);
    expect(secondOk).toEqual(baySearch.stations);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('queries /api/v1/stations with bounded params and returns null on HTTP/invalid errors', async () => {
    const apiPayload: StationsSearchResponse = {
      specVersion: '0.4',
      generatedAt: '2026-12-15T00:00:00.000Z',
      region: 'bay-area',
      query: 'Broadway',
      mode: 'RAIL',
      agency: 'caltrain',
      total: 1,
      limit: 24,
      offset: 0,
      hasMore: false,
      nextCursor: null,
      feedMeta: {},
      curatedMeta: [],
      stations: makeClientIndex().stations,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(apiPayload), {status: 200}),
      )
      .mockResolvedValueOnce(new Response('bad request', {status: 400}))
      .mockResolvedValueOnce(new Response(JSON.stringify({}), {status: 200}));

    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    const res = await searchStationsApi({
      region: 'bay-area',
      q: 'Broadway',
      mode: 'rail',
      agency: 'caltrain',
      sort: 'alpha',
      dir: 'asc',
      limit: 24,
      cursor: 'o:24',
    });
    expect(res).toEqual(apiPayload);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v1/stations?region=bay-area&q=Broadway&mode=RAIL&agency=caltrain&sort=alpha&dir=asc&limit=24&cursor=o%3A24',
      undefined,
    );
    expect(await searchStationsApi({limit: 999})).toBeNull();
    expect(await searchStationsApi({q: 'bad-shape'})).toBeNull();
  });
});

function makeGeoRegion(id: string) {
  return {
    bbox: {minLat: 37.2, maxLat: 38.0, minLon: -122.6, maxLon: -121.8},
    stopCount: 100,
    stopsFile: `geo/${id}.stops.json`,
    placesFile: `geo/${id}.places.json`,
  };
}

describe('geo index, geo places loaders, and international postal resolution', () => {
  const sampleGeoIndex: GeoIndex = {
    generatedAt: '2026-12-15T00:00:00.000Z',
    specVersion: '0.4',
    regions: {
      'bay-area': makeGeoRegion('bay-area'),
      toronto: makeGeoRegion('toronto'),
      japan: makeGeoRegion('japan'),
      london: makeGeoRegion('london'),
      berlin: makeGeoRegion('berlin'),
      paris: makeGeoRegion('paris'),
      amsterdam: makeGeoRegion('amsterdam'),
    },
    zip3ToRegion: {'941': 'bay-area'},
    fsa1ToRegions: {M: ['toronto']},
    postalPrefixToRegions: {
      '150-': ['japan'],
      SW1: ['london'],
      EC1A: ['london'],
      '101': ['berlin'],
      '750': ['paris'],
      '1012': ['amsterdam'],
      '800': ['zurich'],
    },
  };

  const samplePlaces: GeoRegionPlacesFile = {
    generatedAt: '2026-12-15T00:00:00.000Z',
    specVersion: '0.4',
    region: 'bay-area',
    places: [
      {
        kind: 'zip',
        key: '94110',
        label: '94110 (Mission District)',
        region: 'bay-area',
        lat: 37.752,
        lon: -122.415,
        aliases: ['Mission', 'SF Mission'],
      },
      {
        kind: 'neighborhood',
        key: 'mission-district',
        label: 'Mission District, San Francisco',
        region: 'bay-area',
        lat: 37.759,
        lon: -122.419,
        aliases: ['Mission'],
      },
    ],
  };

  it('loads and retries geo index and regional places safely', async () => {
    let failGeoIndex = true;
    let failPlaces = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/data/v1/geo/index.json') {
        if (failGeoIndex) {
          failGeoIndex = false;
          return new Response(JSON.stringify({bad: true}), {status: 200});
        }
        return new Response(JSON.stringify(sampleGeoIndex), {status: 200});
      }
      if (url === '/data/v1/geo/bay-area.places.json') {
        if (failPlaces) {
          failPlaces = false;
          return new Response('err', {status: 500});
        }
        return new Response(JSON.stringify(samplePlaces), {status: 200});
      }
      return new Response('not found', {status: 404});
    });

    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadGeoIndex()).toBeNull();
    expect(await loadGeoIndex()).toEqual(sampleGeoIndex);
    expect(await loadGeoIndex()).toEqual(sampleGeoIndex);

    expect(await loadGeoPlaces('bay-area')).toBeNull();
    expect(await loadGeoPlaces('bay-area')).toEqual(samplePlaces.places);
    expect(await loadGeoPlaces('bay-area')).toEqual(samplePlaces.places);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('quantizes coordinates, snaps radius_m, infers global postal regions, and resolves places', () => {
    expect(quantizeCoord(37.75249)).toBe(37.752);
    expect(quantizeCoord(-122.41561)).toBe(-122.416);
    expect(quantizeCoord(-0.0001)).toBe(0);

    expect(snapNearRadiusM(undefined)).toBe(800);
    expect(snapNearRadiusM(150)).toBe(400);
    expect(snapNearRadiusM(840)).toBe(800);
    expect(snapNearRadiusM(5000)).toBe(3200);

    // US ZIP + CA FSA
    expect(inferGeoRegionsForQuery('94110', sampleGeoIndex)).toEqual([
      'bay-area',
    ]);
    expect(
      inferGeoRegionsForQuery('SF Mission (94110)', sampleGeoIndex),
    ).toEqual(['bay-area']);
    expect(inferGeoRegionsForQuery('M5V', sampleGeoIndex)).toEqual(['toronto']);
    expect(inferGeoRegionsForQuery('99999', sampleGeoIndex)).toEqual([]);

    // International postal codes via postalPrefixToRegions (JP, UK, DE, FR, NL, CH)
    expect(inferGeoRegionsForQuery('150-0002', sampleGeoIndex)).toEqual([
      'japan',
    ]);
    expect(inferGeoRegionsForQuery('SW1A 1AA', sampleGeoIndex)).toEqual([
      'london',
    ]);
    expect(inferGeoRegionsForQuery('SW1A', sampleGeoIndex)).toEqual(['london']);
    expect(inferGeoRegionsForQuery('EC1A 1BB', sampleGeoIndex)).toEqual([
      'london',
    ]);
    expect(inferGeoRegionsForQuery('10115', sampleGeoIndex)).toEqual([
      'berlin',
    ]);
    expect(inferGeoRegionsForQuery('75001', sampleGeoIndex)).toEqual(['paris']);
    expect(inferGeoRegionsForQuery('1012 AB', sampleGeoIndex)).toEqual([
      'amsterdam',
    ]);
    expect(inferGeoRegionsForQuery('8001', sampleGeoIndex)).toEqual(['zurich']);
    expect(inferGeoRegionsForQuery('Mission', sampleGeoIndex)).toEqual(
      Object.keys(sampleGeoIndex.regions),
    );

    // postalPrefixToRegions takes precedence over zip3ToRegion
    const overrideGeo: GeoIndex = {
      ...sampleGeoIndex,
      postalPrefixToRegions: {'941': ['custom-sf']},
    };
    expect(inferGeoRegionsForQuery('94110', overrideGeo)).toEqual([
      'custom-sf',
    ]);

    const places: GeoPlaceEntry[] = samplePlaces.places;
    expect(resolveBestGeoPlace(places, '94110')?.key).toBe('94110');
    expect(resolveBestGeoPlace(places, 'SF Mission (94110)')?.key).toBe(
      '94110',
    );
    expect(resolveBestGeoPlace(places, 'Mission District')?.key).toBe(
      'mission-district',
    );
    expect(resolveBestGeoPlace(places, '99999')).toBeNull();
  });

  it('detects street addresses and global postal codes, and formats kind badges cleanly', () => {
    expect(looksLikeStreetAddress('123 Valencia St')).toBe(true);
    expect(looksLikeStreetAddress('1440 Broadway, Oakland')).toBe(true);
    expect(looksLikeStreetAddress('94110')).toBe(false);
    expect(looksLikeStreetAddress('1012 AB')).toBe(false);
    expect(looksLikeStreetAddress('Ferry Building')).toBe(false);

    expect(isPostalCodeQuery('94110')).toBe(true);
    expect(isPostalCodeQuery('M5V')).toBe(true);
    expect(isPostalCodeQuery('M5V 3L9')).toBe(true);
    expect(isPostalCodeQuery('150-0002')).toBe(true);
    expect(isPostalCodeQuery('SW1A 1AA')).toBe(true);
    expect(isPostalCodeQuery('SW1A')).toBe(true);
    expect(isPostalCodeQuery('10115')).toBe(true);
    expect(isPostalCodeQuery('75001')).toBe(true);
    expect(isPostalCodeQuery('1012 AB')).toBe(true);
    expect(isPostalCodeQuery('8001')).toBe(true);
    expect(isPostalCodeQuery('Ferry Building')).toBe(false);
    expect(isPostalCodeQuery('123 Valencia St')).toBe(false);

    expect(
      formatPlaceOptionKind({
        kind: 'zip',
        key: '94110',
        label: '94110 · San Francisco, CA',
        region: 'bay-area',
        lat: 37.75,
        lon: -122.415,
      }),
    ).toBe('ZIP code');
    expect(
      formatPlaceOptionKind({
        kind: 'postal',
        key: '150-0002',
        label: '150-0002 · Shibuya, Tokyo',
        region: 'japan',
        lat: 35.658,
        lon: 139.701,
      }),
    ).toBe('Postal code');
    expect(
      formatPlaceOptionKind({
        kind: 'neighborhood',
        key: 'midtown-manhattan',
        label: 'Midtown · New York, NY',
        region: 'nyc',
        lat: 40.75,
        lon: -73.99,
      }),
    ).toBe('Neighborhood');
  });
});
