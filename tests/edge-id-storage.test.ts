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

import {resolveLineInEntityIndex} from '../src/data/edge-aliases.js';
import {resetEdgeEntityIndexCache} from '../src/data/edge-entity-storage.js';
import {
  resetEdgeIdLookupCache,
  resolveEdgeLine,
} from '../src/data/edge-id-storage.js';

function makeEntityId(bucketIndex: number, suffix: number): string {
  const firstByte = ((bucketIndex & 0x3f) << 2).toString(16).padStart(2, '0');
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

/**
 * Partitions an `EntityIndex` into all 64 `ids/<00..3f>.json` buckets,
 * mirroring `tools/gtfs-compiler/src/id_buckets.rs`.
 */
function buildIdBuckets(entityIndex: EntityIndex): Map<string, IdBucketFile> {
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
    });
  }
  const bucketFor = (key: string): IdBucketFile => {
    const file = buckets.get(computeIdBucketHex(key));
    if (!file) {
      throw new Error(`Missing bucket for key: ${key}`);
    }
    return file;
  };

  for (const [rawAlias, entityId] of Object.entries(
    entityIndex.agencyAliases,
  )) {
    const alias = rawAlias.trim().toLowerCase();
    if (!alias) {
      continue;
    }
    const target = bucketFor(alias);
    target.agencyAliases[alias] ??= entityId;
  }
  for (const [entityId, agency] of Object.entries(entityIndex.agencies)) {
    bucketFor(entityId).agencies[entityId] = agency;
    const feedAlias = agency.feedId.trim().toLowerCase();
    if (feedAlias) {
      bucketFor(feedAlias).agencyAliases[feedAlias] ??= entityId;
    }
  }
  for (const [rawAlias, entityId] of Object.entries(entityIndex.lineAliases)) {
    const alias = rawAlias.trim().toLowerCase();
    if (!alias) {
      continue;
    }
    bucketFor(alias).lineAliases[alias] ??= entityId;
  }
  for (const [entityId, line] of Object.entries(entityIndex.lines)) {
    bucketFor(entityId).lines[entityId] = line;
    const lineAlias = `${line.feedId}/${line.lineSlug}`.trim().toLowerCase();
    if (lineAlias) {
      bucketFor(lineAlias).lineAliases[lineAlias] ??= entityId;
    }
  }
  return buckets;
}

function createFixture(): EntityIndex {
  const feedId = 'us-ca-caltrain';
  const lineSlug = 'express';
  const feedLineBucket = computeIdBucketIndex(`${feedId}/${lineSlug}`);
  const agencyUuid = makeEntityId((feedLineBucket + 1) % 64, 1);
  const lineUuid = makeEntityId((feedLineBucket + 2) % 64, 2);

  const sameFeedId = 'us-ny-mta';
  const sameLineSlug = 'q-train';
  const sameBucket = computeIdBucketIndex(`${sameFeedId}/${sameLineSlug}`);
  const sameAgencyUuid = makeEntityId(sameBucket, 3);
  const sameLineUuid = makeEntityId(sameBucket, 4);

  return {
    schemaVersion: 1,
    agencies: {
      [agencyUuid]: {feedId, aliases: [feedId, 'jpb']},
      [sameAgencyUuid]: {feedId: sameFeedId, aliases: [sameFeedId]},
    },
    agencyAliases: {jpb: agencyUuid},
    lines: {
      [lineUuid]: {
        feedId,
        lineSlug,
        agencyId: agencyUuid,
        aliases: [`${feedId}/${lineSlug}`, 'caltrain-express'],
      },
      [sameLineUuid]: {
        feedId: sameFeedId,
        lineSlug: sameLineSlug,
        agencyId: sameAgencyUuid,
        aliases: [`${sameFeedId}/${sameLineSlug}`],
      },
    },
    lineAliases: {'caltrain-express': lineUuid},
  };
}

const REQUEST = new Request('https://waitgrade.test/');

describe('resolveEdgeLine with bucketed ID storage', () => {
  const entityIndex = createFixture();
  const buckets = buildIdBuckets(entityIndex);

  const [crossAgencyUuid, sameAgencyUuid] = Object.keys(entityIndex.agencies);
  const [crossLineUuid, sameLineUuid] = Object.keys(entityIndex.lines);
  const crossLine = entityIndex.lines[crossLineUuid];
  const sameLine = entityIndex.lines[sameLineUuid];

  function serveBucketsOnly(): string[] {
    const requested: string[] = [];
    mockDataBucket.get.mockImplementation(async (key: string) => {
      requested.push(key);
      const match = /^v1\/ids\/([0-3][0-9a-f])\.json$/.exec(key);
      if (!match) {
        return null;
      }
      const bucket = buckets.get(match[1]);
      return bucket ? makeR2Object(bucket) : null;
    });
    return requested;
  }

  function serveEntityIndexOnly(): void {
    mockDataBucket.get.mockImplementation(async (key: string) => {
      if (key === 'v1/entity-index.json') {
        return makeR2Object(entityIndex);
      }
      return null;
    });
  }

  beforeEach(() => {
    resetEdgeIdLookupCache();
    resetEdgeEntityIndexCache();
    mockDataBucket.get.mockReset();
    mockDataBucket.get.mockImplementation(async () => null);
  });

  it('resolves (agencyUuid, lineSlug) across distinct buckets with entity-index absent', async () => {
    const requested = serveBucketsOnly();
    const agencyHex = computeIdBucketHex(crossAgencyUuid);
    const feedLineHex = computeIdBucketHex(
      `${crossLine.feedId}/${crossLine.lineSlug}`,
    );
    const lineHex = computeIdBucketHex(crossLineUuid);
    expect(new Set([agencyHex, feedLineHex, lineHex]).size).toBe(3);

    const resolved = await resolveEdgeLine(
      REQUEST,
      crossAgencyUuid,
      crossLine.lineSlug,
    );

    expect(resolved).toEqual({
      entityId: crossLineUuid,
      feedId: crossLine.feedId,
      lineSlug: crossLine.lineSlug,
      agencyId: crossAgencyUuid,
      aliases: crossLine.aliases,
      isCanonicalMatch: false,
    });
    expect(requested).not.toContain('v1/entity-index.json');
  });

  it('resolves (agencyUuid, lineSlug) when agency, canonical alias, and line share a bucket', async () => {
    const requested = serveBucketsOnly();
    const sameHex = computeIdBucketHex(
      `${sameLine.feedId}/${sameLine.lineSlug}`,
    );
    expect(computeIdBucketHex(sameAgencyUuid)).toBe(sameHex);
    expect(computeIdBucketHex(sameLineUuid)).toBe(sameHex);

    const resolved = await resolveEdgeLine(
      REQUEST,
      sameAgencyUuid,
      sameLine.lineSlug,
    );

    expect(resolved).toEqual({
      entityId: sameLineUuid,
      feedId: sameLine.feedId,
      lineSlug: sameLine.lineSlug,
      agencyId: sameAgencyUuid,
      aliases: sameLine.aliases,
      isCanonicalMatch: false,
    });
    expect(requested).not.toContain('v1/entity-index.json');
  });

  it('resolves uppercase agencyUuid and mixed-case lineSlug with isCanonicalMatch false', async () => {
    serveBucketsOnly();

    const resolved = await resolveEdgeLine(
      REQUEST,
      crossAgencyUuid.toUpperCase(),
      'ExPrEsS',
    );

    expect(resolved?.entityId).toBe(crossLineUuid);
    expect(resolved?.isCanonicalMatch).toBe(false);
  });

  it('resolves agency alias + lineSlug through agencyAliases -> feedId -> lineAliases', async () => {
    serveBucketsOnly();

    const resolved = await resolveEdgeLine(REQUEST, 'jpb', crossLine.lineSlug);

    expect(resolved?.entityId).toBe(crossLineUuid);
    expect(resolved?.isCanonicalMatch).toBe(false);
  });

  it('resolves direct (feedId, lineSlug) on the fast path without fetching the agency bucket', async () => {
    const requested = serveBucketsOnly();
    const feedHex = computeIdBucketHex(crossLine.feedId);
    const feedLineHex = computeIdBucketHex(
      `${crossLine.feedId}/${crossLine.lineSlug}`,
    );
    expect(feedHex).not.toBe(feedLineHex);

    const resolved = await resolveEdgeLine(
      REQUEST,
      crossLine.feedId,
      crossLine.lineSlug,
    );

    expect(resolved?.entityId).toBe(crossLineUuid);
    expect(resolved?.isCanonicalMatch).toBe(false);
    expect(requested).not.toContain(`v1/ids/${feedHex}.json`);
    expect(requested).not.toContain('v1/entity-index.json');
  });

  it('resolves 1-arg lineUuid, uppercase lineUuid, and line alias', async () => {
    serveBucketsOnly();

    const canonical = await resolveEdgeLine(REQUEST, crossLineUuid);
    const upper = await resolveEdgeLine(REQUEST, crossLineUuid.toUpperCase());
    const alias = await resolveEdgeLine(REQUEST, 'caltrain-express');

    expect(canonical?.entityId).toBe(crossLineUuid);
    expect(canonical?.isCanonicalMatch).toBe(true);
    expect(upper?.entityId).toBe(crossLineUuid);
    expect(upper?.isCanonicalMatch).toBe(false);
    expect(alias?.entityId).toBe(crossLineUuid);
    expect(alias?.isCanonicalMatch).toBe(false);
  });

  it('returns null without bucket reads for empty or whitespace inputs', async () => {
    const requested = serveBucketsOnly();

    expect(await resolveEdgeLine(REQUEST, '')).toBeNull();
    expect(await resolveEdgeLine(REQUEST, '   ')).toBeNull();
    expect(await resolveEdgeLine(REQUEST, '', 'express')).toBeNull();
    expect(await resolveEdgeLine(REQUEST, '   ', 'express')).toBeNull();
    expect(await resolveEdgeLine(REQUEST, crossLine.feedId, '')).toBeNull();
    expect(await resolveEdgeLine(REQUEST, crossLine.feedId, '   ')).toBeNull();
    expect(requested).toHaveLength(0);
  });

  it('returns null for unknown agency, known agencyUuid + unknown line, and known feedId + unknown line', async () => {
    serveBucketsOnly();

    expect(
      await resolveEdgeLine(REQUEST, 'unknown-agency', 'express'),
    ).toBeNull();
    expect(
      await resolveEdgeLine(REQUEST, crossAgencyUuid, 'no-such-line'),
    ).toBeNull();
    expect(
      await resolveEdgeLine(REQUEST, crossLine.feedId, 'no-such-line'),
    ).toBeNull();
  });

  it('falls back to entity-index.json when bucket objects are absent', async () => {
    serveEntityIndexOnly();

    const resolved = await resolveEdgeLine(
      REQUEST,
      crossAgencyUuid,
      crossLine.lineSlug,
    );

    expect(resolved).toEqual({
      entityId: crossLineUuid,
      feedId: crossLine.feedId,
      lineSlug: crossLine.lineSlug,
      agencyId: crossAgencyUuid,
      aliases: crossLine.aliases,
      isCanonicalMatch: false,
    });
  });

  it('matches resolveLineInEntityIndex across valid and invalid inputs', async () => {
    serveBucketsOnly();
    const cases: ReadonlyArray<readonly [string, string?]> = [
      [crossAgencyUuid, crossLine.lineSlug],
      [crossAgencyUuid.toUpperCase(), 'ExPrEsS'],
      [sameAgencyUuid, sameLine.lineSlug],
      ['jpb', crossLine.lineSlug],
      [crossLine.feedId, crossLine.lineSlug],
      [crossLineUuid],
      [crossLineUuid.toUpperCase()],
      ['caltrain-express'],
      ['', 'express'],
      [crossLine.feedId, ''],
      ['   '],
      ['unknown-agency', 'express'],
      [crossAgencyUuid, 'no-such-line'],
      [crossLine.feedId, 'no-such-line'],
    ];

    for (const [feedOrLineId, lineSlug] of cases) {
      const fromBuckets = await resolveEdgeLine(
        REQUEST,
        feedOrLineId,
        lineSlug,
      );
      const fromIndex = resolveLineInEntityIndex(
        entityIndex,
        feedOrLineId,
        lineSlug,
      );
      expect(
        fromBuckets,
        `mismatch for (${JSON.stringify(feedOrLineId)}, ${JSON.stringify(lineSlug)})`,
      ).toEqual(fromIndex);
    }
  });
});
