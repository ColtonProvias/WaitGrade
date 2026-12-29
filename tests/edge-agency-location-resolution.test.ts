import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  ALL_ID_BUCKETS,
  computeIdBucketHex,
  computeIdBucketIndex,
} from '../src/core/id-buckets.js';
import {formatUuidAsEntityId} from '../src/core/ids.js';
import type {IdBucketFile} from '../src/core/snapshot-schemas.js';
import type {EntityIndex} from '../src/core/types.js';

const mockDataBucket = vi.hoisted(() => ({
  get: vi.fn<
    (key: string) => Promise<{
      json: () => Promise<unknown>;
      text: () => Promise<string>;
      arrayBuffer: () => Promise<ArrayBuffer>;
    } | null>
  >(async () => null),
}));

vi.mock('cloudflare:workers', () => ({env: {DATA_BUCKET: mockDataBucket}}));

import {
  resolveAgencyInEntityIndex,
  resolveLocationInEntityIndex,
} from '../src/data/edge-aliases.js';
import {resetEdgeEntityIndexCache} from '../src/data/edge-entity-storage.js';
import {resolveBucketedEntityWith} from '../src/data/edge-id-bucket-resolution.js';
import {
  resetEdgeIdLookupCache,
  resolveEdgeAgency,
  resolveEdgeLocation,
} from '../src/data/edge-id-storage.js';

function makeEntityId(bucketIndex: number, suffix: number): string {
  const firstByte = (bucketIndex & 0xff).toString(16).padStart(2, '0');
  const tail = suffix.toString(16).padStart(12, '0');
  return formatUuidAsEntityId(`${firstByte}abcdef-1234-4abc-8def-${tail}`);
}

function makeR2Object(payload: unknown) {
  const raw = JSON.stringify(payload);
  return {
    json: async () => payload,
    text: async () => raw,
    arrayBuffer: async () => new TextEncoder().encode(raw).buffer,
  };
}

function buildBuckets(entityIndex: EntityIndex): Map<string, IdBucketFile> {
  const buckets = new Map<string, IdBucketFile>();
  for (const hex of ALL_ID_BUCKETS) {
    buckets.set(hex, {
      schemaVersion: 1,
      bucket: hex,
      stations: {},
      stationAliases: {},
      agencies: {},
      agencyAliases: {},
      lines: {},
      lineAliases: {},
      locations: {},
      locationAliases: {},
    });
  }
  const bucketFor = (key: string): IdBucketFile => {
    const file = buckets.get(computeIdBucketHex(key));
    if (!file) {
      throw new Error(`Missing bucket for key: ${key}`);
    }
    return file;
  };
  for (const [alias, id] of Object.entries(entityIndex.agencyAliases)) {
    const clean = alias.trim().toLowerCase();
    if (clean) {
      bucketFor(clean).agencyAliases[clean] ??= id;
    }
  }
  for (const [id, agency] of Object.entries(entityIndex.agencies)) {
    bucketFor(id).agencies[id] = agency;
    const feedAlias = agency.feedId.trim().toLowerCase();
    if (feedAlias) {
      bucketFor(feedAlias).agencyAliases[feedAlias] ??= id;
    }
  }
  for (const [alias, id] of Object.entries(entityIndex.locationAliases ?? {})) {
    const clean = alias.trim().toLowerCase();
    if (clean) {
      const target = bucketFor(clean);
      target.locationAliases ??= {};
      target.locationAliases[clean] ??= id;
    }
  }
  for (const [id, loc] of Object.entries(entityIndex.locations ?? {})) {
    const target = bucketFor(id);
    target.locations ??= {};
    target.locations[id] = loc;
    const locode = loc.locode?.trim().toLowerCase();
    if (locode) {
      const aliasBucket = bucketFor(locode);
      aliasBucket.locationAliases ??= {};
      aliasBucket.locationAliases[locode] ??= id;
    }
  }
  return buckets;
}

function createFixture() {
  const feedId = 'us-ca-caltrain';
  const agencyUuid = makeEntityId((computeIdBucketIndex(feedId) + 1) % 256, 1);
  const sameFeedId = 'us-ny-mta';
  const sameAgencyUuid = makeEntityId(computeIdBucketIndex(sameFeedId), 2);
  const mixedAgencyId = 'AliasTarget';

  const locode = 'usoak';
  const citySlug = 'oakland-ca';
  const locationUuid = makeEntityId(
    (computeIdBucketIndex(locode) + 1) % 256,
    3,
  );
  const mixedLocationId = 'MixedLocTarget';

  const entityIndex: EntityIndex = {
    schemaVersion: 1,
    agencies: {
      [agencyUuid]: {feedId, aliases: [feedId, 'jpb']},
      [sameAgencyUuid]: {feedId: sameFeedId, aliases: [sameFeedId]},
      [mixedAgencyId]: {
        feedId: 'alias-agency-feed',
        aliases: ['alias-agency-feed'],
      },
    },
    agencyAliases: {
      jpb: agencyUuid,
      [mixedAgencyId.toLowerCase()]: mixedAgencyId,
    },
    lines: {},
    lineAliases: {},
    locations: {
      [locationUuid]: {
        city: 'Oakland, CA',
        locode,
        region: 'bay-area',
        aliases: [locode, citySlug],
      },
      [mixedLocationId]: {
        city: 'Alias City',
        locode: 'xxalc',
        aliases: ['xxalc', 'alias-city'],
      },
    },
    locationAliases: {
      [citySlug]: locationUuid,
      [mixedLocationId.toLowerCase()]: mixedLocationId,
    },
  };

  return {
    entityIndex,
    agencyUuid,
    feedId,
    sameAgencyUuid,
    sameFeedId,
    mixedAgencyId,
    locationUuid,
    locode,
    citySlug,
    mixedLocationId,
  };
}

const REQUEST = new Request('https://waitgrade.test/');

describe('resolveBucketedEntityWith isDirect semantics', () => {
  const fixture = createFixture();
  const buckets = buildBuckets(fixture.entityIndex);
  const loadBucket = async (hex: string) => buckets.get(hex) ?? null;

  it('sets isDirect true on direct hit and false on same-bucket or cross-bucket alias hits', async () => {
    expect(computeIdBucketHex('jpb')).not.toBe(
      computeIdBucketHex(fixture.agencyUuid),
    );
    expect(computeIdBucketHex(fixture.sameFeedId)).toBe(
      computeIdBucketHex(fixture.sameAgencyUuid),
    );

    const direct = await resolveBucketedEntityWith(
      loadBucket,
      fixture.agencyUuid,
      256,
      (b) => b.agencies,
      (b) => b.agencyAliases,
    );
    expect(direct.id).toBe(fixture.agencyUuid);
    expect(direct.isDirect).toBe(true);

    const sameBucketAlias = await resolveBucketedEntityWith(
      loadBucket,
      fixture.sameFeedId,
      256,
      (b) => b.agencies,
      (b) => b.agencyAliases,
    );
    expect(sameBucketAlias.id).toBe(fixture.sameAgencyUuid);
    expect(sameBucketAlias.isDirect).toBe(false);

    const crossBucketAlias = await resolveBucketedEntityWith(
      loadBucket,
      'jpb',
      256,
      (b) => b.agencies,
      (b) => b.agencyAliases,
    );
    expect(crossBucketAlias.id).toBe(fixture.agencyUuid);
    expect(crossBucketAlias.isDirect).toBe(false);

    const miss = await resolveBucketedEntityWith(
      loadBucket,
      'no-such-agency',
      256,
      (b) => b.agencies,
      (b) => b.agencyAliases,
    );
    expect(miss.bucket).not.toBeNull();
    expect(miss.entry).toBeUndefined();
    expect(miss.isDirect).toBeUndefined();

    const absent = await resolveBucketedEntityWith(
      async () => null,
      fixture.agencyUuid,
      256,
      (b) => b.agencies,
      (b) => b.agencyAliases,
    );
    expect(absent).toEqual({bucket: null});
  });
});

describe('resolveEdgeAgency and resolveEdgeLocation parity with entity-index', () => {
  const fixture = createFixture();
  const buckets = buildBuckets(fixture.entityIndex);

  function serveBucketsOnly(): string[] {
    const requested: string[] = [];
    mockDataBucket.get.mockImplementation(async (key: string) => {
      requested.push(key);
      const match = /^v1\/ids\/([0-9a-f]{2,3})\.json$/.exec(key);
      if (!match) {
        return null;
      }
      const bucket = buckets.get(match[1]);
      return bucket ? makeR2Object(bucket) : null;
    });
    return requested;
  }

  beforeEach(() => {
    resetEdgeIdLookupCache();
    resetEdgeEntityIndexCache();
    mockDataBucket.get.mockReset();
    mockDataBucket.get.mockImplementation(async () => null);
  });

  it('matches resolveAgencyInEntityIndex including mixed-case alias target matching raw input', async () => {
    const requested = serveBucketsOnly();
    const cases: ReadonlyArray<{query: string; expectedCanonical: boolean}> = [
      {query: fixture.agencyUuid, expectedCanonical: true},
      {query: fixture.agencyUuid.toUpperCase(), expectedCanonical: false},
      {query: 'jpb', expectedCanonical: false},
      {query: fixture.feedId, expectedCanonical: false},
      {query: fixture.sameFeedId, expectedCanonical: false},
      {query: fixture.mixedAgencyId, expectedCanonical: false},
    ];

    for (const {query, expectedCanonical} of cases) {
      const fromBuckets = await resolveEdgeAgency(REQUEST, query);
      const fromIndex = resolveAgencyInEntityIndex(fixture.entityIndex, query);
      expect(fromBuckets, `agency mismatch for ${query}`).toEqual(fromIndex);
      expect(fromBuckets?.isCanonicalMatch, `agency canonical ${query}`).toBe(
        expectedCanonical,
      );
    }
    expect(requested).not.toContain('v1/entity-index.json');
  });

  it('matches resolveLocationInEntityIndex including mixed-case alias target matching raw input', async () => {
    const requested = serveBucketsOnly();
    const cases: ReadonlyArray<{query: string; expectedCanonical: boolean}> = [
      {query: fixture.locationUuid, expectedCanonical: true},
      {query: fixture.locationUuid.toUpperCase(), expectedCanonical: false},
      {query: fixture.locode, expectedCanonical: false},
      {query: fixture.citySlug, expectedCanonical: false},
      {query: fixture.mixedLocationId, expectedCanonical: false},
    ];

    for (const {query, expectedCanonical} of cases) {
      const fromBuckets = await resolveEdgeLocation(REQUEST, query);
      const fromIndex = resolveLocationInEntityIndex(
        fixture.entityIndex,
        query,
      );
      expect(fromBuckets, `location mismatch for ${query}`).toEqual(fromIndex);
      expect(fromBuckets?.isCanonicalMatch, `location canonical ${query}`).toBe(
        expectedCanonical,
      );
    }
    expect(requested).not.toContain('v1/entity-index.json');
  });
});
