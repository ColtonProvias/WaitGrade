import {afterEach, describe, expect, it, vi} from 'vitest';
import {computeIdBucketHex} from '../src/core/id-buckets.js';

const {mockObjects, mockGet} = vi.hoisted(() => {
  const objects = new Map<string, string>();
  const get = vi.fn(async (key: string) => {
    const raw = objects.get(key);
    if (raw === undefined) {
      return null;
    }
    return {
      text: async () => raw,
      json: async () => JSON.parse(raw),
      arrayBuffer: async () => new TextEncoder().encode(raw).buffer,
    };
  });
  return {mockObjects: objects, mockGet: get};
});

vi.mock('cloudflare:workers', () => ({
  env: {
    DATA_BUCKET: {
      get: mockGet,
    },
  },
}));

import {
  resetEdgeIdLookupCache,
  resolveEdgeFeaturedTripKeys,
  resolveEdgeStationContext,
  resolveEdgeTripContext,
} from '../src/data/edge-storage.js';

const REQUEST = new Request('https://waitgrade.org/');

function makeStation(slug: string, name: string) {
  return {
    code: slug.toUpperCase(),
    slug,
    name,
    city: 'Bay Area',
    citySlug: 'usbay',
    location: 'Bay Area, CA',
    services: ['BART', 'Caltrain'],
    sourceKind: 'gtfs' as const,
    modes: ['rail' as const],
    destinationCount: 1,
    weekdayTrips: 100,
    weekendTrips: 80,
    feeds: ['bart', 'caltrain'],
    isFeatured: true,
  };
}

function seedBucket(slug: string, bucketHex: string): void {
  const st = makeStation(slug, slug);
  mockObjects.set(
    `v1/ids/${bucketHex}.json`,
    JSON.stringify({
      schemaVersion: 1,
      bucket: bucketHex,
      stations: {[slug]: st},
      stationAliases: {},
      agencies: {},
      agencyAliases: {},
      lines: {},
      lineAliases: {},
    }),
  );
}

function makeBaseMeta(overrides: Record<string, unknown> = {}) {
  return {
    metaSchemaVersion: 1,
    schemaVersion: 3,
    transferGraphSchemaVersion: 2,
    specVersion: '0.1',
    generatedAt: '2026-12-27T00:00:00Z',
    contentSha256: 'epoch-1',
    idBucketCount: 256,
    idBucketPrefixBits: 8,
    stationCount: 2,
    feedMeta: {},
    feedGraph: {},
    transferRegions: ['bay-area'],
    ...overrides,
  };
}

describe('edge meta sidecars', () => {
  afterEach(() => {
    resetEdgeIdLookupCache();
    mockObjects.clear();
    mockGet.mockClear();
  });

  it('lazily loads station-importance.json and featured-trips.json when omitted from meta.json', async () => {
    const aHex = computeIdBucketHex('hub-a');
    const bHex = computeIdBucketHex('hub-b');
    seedBucket('hub-a', aHex);
    if (bHex === aHex) {
      const existing = JSON.parse(
        mockObjects.get(`v1/ids/${aHex}.json`) ?? '{}',
      );
      existing.stations['hub-b'] = makeStation('hub-b', 'hub-b');
      mockObjects.set(`v1/ids/${aHex}.json`, JSON.stringify(existing));
    } else {
      seedBucket('hub-b', bHex);
    }

    mockObjects.set('v1/meta.json', JSON.stringify(makeBaseMeta()));
    mockObjects.set(
      'v1/station-importance.json',
      JSON.stringify({
        schemaVersion: 1,
        stations: {'hub-a': {isFeatured: true, serviceCount: 3}},
      }),
    );
    mockObjects.set(
      'v1/featured-trips.json',
      JSON.stringify({
        schemaVersion: 1,
        keys: ['hub-a__hub-b'],
      }),
    );

    const stCtx = await resolveEdgeStationContext(REQUEST, 'hub-a');
    expect(stCtx?.importance).toEqual({
      'hub-a': {isFeatured: true, serviceCount: 3},
    });
    expect(stCtx?.loadedAt).toBeGreaterThan(0);

    const tripCtx = await resolveEdgeTripContext(REQUEST, 'hub-a', 'hub-b');
    expect(tripCtx?.featuredKeys.has('hub-a__hub-b')).toBe(true);
    expect(mockGet).toHaveBeenCalledWith('v1/station-importance.json');
    expect(mockGet).toHaveBeenCalledWith('v1/featured-trips.json');
  });

  it('uses inline legacy fields with zero R2 sidecar reads when present in meta.json', async () => {
    seedBucket('hub-a', computeIdBucketHex('hub-a'));
    mockObjects.set(
      'v1/meta.json',
      JSON.stringify(
        makeBaseMeta({
          stationImportance: {'hub-a': {isFeatured: true, serviceCount: 4}},
          featuredTripKeys: ['hub-a__hub-b'],
        }),
      ),
    );

    const stCtx = await resolveEdgeStationContext(REQUEST, 'hub-a');
    expect(stCtx?.importance).toEqual({
      'hub-a': {isFeatured: true, serviceCount: 4},
    });
    const keys = await resolveEdgeFeaturedTripKeys(
      REQUEST,
      makeBaseMeta({featuredTripKeys: ['hub-a__hub-b']}),
    );
    expect(keys.has('hub-a__hub-b')).toBe(true);
    expect(mockGet).not.toHaveBeenCalledWith('v1/station-importance.json');
    expect(mockGet).not.toHaveBeenCalledWith('v1/featured-trips.json');
  });

  it('resets both sidecar caches when meta.json epoch changes', async () => {
    vi.useFakeTimers();
    try {
      seedBucket('hub-a', computeIdBucketHex('hub-a'));
      mockObjects.set(
        'v1/meta.json',
        JSON.stringify(makeBaseMeta({contentSha256: 'epoch-1'})),
      );
      mockObjects.set(
        'v1/station-importance.json',
        JSON.stringify({
          schemaVersion: 1,
          stations: {'hub-a': {serviceCount: 3}},
        }),
      );
      mockObjects.set(
        'v1/featured-trips.json',
        JSON.stringify({schemaVersion: 1, keys: ['old__trip']}),
      );

      expect(
        (await resolveEdgeStationContext(REQUEST, 'hub-a'))?.importance,
      ).toEqual({'hub-a': {serviceCount: 3}});
      expect(
        (await resolveEdgeFeaturedTripKeys(REQUEST)).has('old__trip'),
      ).toBe(true);

      // Update snapshot epoch and advance past meta TTL so meta reloads.
      mockObjects.set(
        'v1/meta.json',
        JSON.stringify(makeBaseMeta({contentSha256: 'epoch-2'})),
      );
      mockObjects.set(
        'v1/station-importance.json',
        JSON.stringify({
          schemaVersion: 1,
          stations: {'hub-a': {isFeatured: true, serviceCount: 5}},
        }),
      );
      mockObjects.set(
        'v1/featured-trips.json',
        JSON.stringify({schemaVersion: 1, keys: ['new__trip']}),
      );

      vi.advanceTimersByTime(6 * 60 * 1000);
      expect(
        (await resolveEdgeStationContext(REQUEST, 'hub-a'))?.importance,
      ).toEqual({'hub-a': {isFeatured: true, serviceCount: 5}});
      const updatedKeys = await resolveEdgeFeaturedTripKeys(REQUEST);
      expect(updatedKeys.has('new__trip')).toBe(true);
      expect(updatedKeys.has('old__trip')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('degrades gracefully with loadedAt: 0 when sidecars are absent or invalid', async () => {
    seedBucket('hub-a', computeIdBucketHex('hub-a'));
    mockObjects.set('v1/meta.json', JSON.stringify(makeBaseMeta()));
    mockObjects.set(
      'v1/station-importance.json',
      JSON.stringify({schemaVersion: 99, stations: {}}),
    );

    const stCtx = await resolveEdgeStationContext(REQUEST, 'hub-a');
    expect(stCtx?.loadedAt).toBe(0);
    expect(stCtx?.importance).toEqual({});
    expect((await resolveEdgeFeaturedTripKeys(REQUEST)).size).toBe(0);
  });
});
