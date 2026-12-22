import {afterEach, describe, expect, it, vi} from 'vitest';
import type {
  ClientSiteIndex,
  GeoIndex,
  GeoPlaceEntry,
  GeoRegionPlacesFile,
  RegionSearchFile,
} from '../src/core/types.js';
import {
  formatPlaceOptionKind,
  inferGeoRegionsForQuery,
  isPostalCodeQuery,
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  looksLikeStreetAddress,
  quantizeCoord,
  resetClientSiteIndexCache,
  resolveBestGeoPlace,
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
        citySlug: 'millbrae-ca',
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
  it('returns null without fetching when window is undefined (SSR)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await loadClientSiteIndex()).toBeNull();
    expect(await loadRegionSearchStations('bay-area')).toBeNull();
    expect(await loadAllRegionSearchStations()).toBeNull();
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

describe('regional search shard loaders', () => {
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
          citySlug: 'burlingame-ca',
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

  it('loads all regional search shards cleanly and retries only failed shards', async () => {
    const idx = makeClientIndex();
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
          citySlug: 'burlingame-ca',
          location: 'Burlingame, CA',
          region: 'bay-area',
          services: ['Caltrain'],
          modes: ['RAIL'],
          destinationCount: 10,
          weekdayTrips: 0,
        },
      ],
    };
    const nycSearch: RegionSearchFile = {
      generatedAt: '2026-12-15T00:00:00.000Z',
      specVersion: '0.4',
      region: 'nyc',
      stations: [
        {
          code: 'USNYC-NYP',
          slug: 'usnyc-nyp',
          name: 'NY Moynihan Train Hall',
          city: 'New York',
          citySlug: 'new-york-ny',
          location: 'New York, NY',
          region: 'nyc',
          services: ['Amtrak'],
          modes: ['RAIL'],
          destinationCount: 40,
          weekdayTrips: 900,
          isFeatured: true,
        },
      ],
    };

    let nycFail = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/data/v1/client-index.json') {
        return new Response(JSON.stringify(idx), {status: 200});
      }
      if (url === '/data/v1/regions/bay-area.search.json') {
        return new Response(JSON.stringify(baySearch), {status: 200});
      }
      if (url === '/data/v1/regions/nyc.search.json') {
        if (nycFail) {
          nycFail = false;
          return new Response('error', {status: 500});
        }
        return new Response(JSON.stringify(nycSearch), {status: 200});
      }
      return new Response('missing', {status: 404});
    });

    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);

    // First attempt fails because nyc shard returns 500
    expect(await loadAllRegionSearchStations()).toBeNull();

    // Retry reuses cached client-index + bay-area shard and only fetches nyc again
    const merged = await loadAllRegionSearchStations();
    expect(merged?.map((s) => s.slug).sort()).toEqual([
      'usnyc-nyp',
      'ussfo-bway',
      'ussfo-mlbr',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(
      fetchMock.mock.calls.filter(
        ([u]) => u === '/data/v1/regions/bay-area.search.json',
      ),
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(
        ([u]) => u === '/data/v1/regions/nyc.search.json',
      ),
    ).toHaveLength(2);
  });
});

describe('geo index, geo places loaders, and gazetteer resolution', () => {
  const sampleGeoIndex: GeoIndex = {
    generatedAt: '2026-12-15T00:00:00.000Z',
    specVersion: '0.4',
    regions: {
      'bay-area': {
        bbox: {minLat: 37.2, maxLat: 38.0, minLon: -122.6, maxLon: -121.8},
        stopCount: 120,
        stopsFile: 'geo/bay-area.stops.json',
        placesFile: 'geo/bay-area.places.json',
      },
      toronto: {
        bbox: {minLat: 43.5, maxLat: 43.9, minLon: -79.7, maxLon: -79.1},
        stopCount: 75,
        stopsFile: 'geo/toronto.stops.json',
        placesFile: 'geo/toronto.places.json',
      },
    },
    zip3ToRegion: {
      '941': 'bay-area',
    },
    fsa1ToRegions: {
      M: ['toronto'],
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

  it('quantizes coordinates, snaps radius_m, infers regions, and resolves places', () => {
    expect(quantizeCoord(37.75249)).toBe(37.752);
    expect(quantizeCoord(-122.41561)).toBe(-122.416);
    expect(quantizeCoord(-0.0001)).toBe(0);

    expect(snapNearRadiusM(undefined)).toBe(800);
    expect(snapNearRadiusM(150)).toBe(400);
    expect(snapNearRadiusM(840)).toBe(800);
    expect(snapNearRadiusM(5000)).toBe(3200);

    expect(inferGeoRegionsForQuery('94110', sampleGeoIndex)).toEqual([
      'bay-area',
    ]);
    expect(
      inferGeoRegionsForQuery('SF Mission (94110)', sampleGeoIndex),
    ).toEqual(['bay-area']);
    expect(inferGeoRegionsForQuery('M5V', sampleGeoIndex)).toEqual(['toronto']);
    expect(inferGeoRegionsForQuery('99999', sampleGeoIndex)).toEqual([]);
    expect(inferGeoRegionsForQuery('Mission', sampleGeoIndex)).toEqual([
      'bay-area',
      'toronto',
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

  it('detects street addresses and postal codes, formats kind badges without raw slugs, and ranks metro cities above national lookalikes', () => {
    expect(looksLikeStreetAddress('123 Valencia St')).toBe(true);
    expect(looksLikeStreetAddress('750 Valencia St')).toBe(true);
    expect(looksLikeStreetAddress('1440 Broadway, Oakland')).toBe(true);
    expect(looksLikeStreetAddress('94110')).toBe(false);
    expect(looksLikeStreetAddress('Ferry Building')).toBe(false);
    expect(looksLikeStreetAddress('Mission District')).toBe(false);

    expect(isPostalCodeQuery('94110')).toBe(true);
    expect(isPostalCodeQuery('M5V')).toBe(true);
    expect(isPostalCodeQuery('Ferry Building')).toBe(false);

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
        kind: 'neighborhood',
        key: 'midtown-manhattan',
        label: 'Midtown · New York, NY',
        region: 'nyc',
        lat: 40.75,
        lon: -73.99,
      }),
    ).toBe('Neighborhood');

    const oaklandPlaces: GeoPlaceEntry[] = [
      {
        kind: 'city',
        key: 'oakland-park-fl',
        label: 'Oakland Park, FL',
        region: 'national',
        lat: 26.172,
        lon: -80.132,
      },
      {
        kind: 'city',
        key: 'oakland-ca',
        label: 'Oakland, CA',
        region: 'bay-area',
        lat: 37.804,
        lon: -122.271,
      },
      {
        kind: 'zip',
        key: '94612',
        label: '94612 · Oakland, CA',
        region: 'bay-area',
        lat: 37.805,
        lon: -122.271,
      },
    ];
    expect(resolveBestGeoPlace(oaklandPlaces, 'Oakland')?.key).toBe(
      'oakland-ca',
    );
  });
});
