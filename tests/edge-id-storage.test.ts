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
      const match = /^v1\/ids\/([0-9a-f]{2,3})\.json$/.exec(key);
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

describe('Wave 2 multi-feed agency consolidation contracts', () => {
  const mtaUuid = makeEntityId(0x10, 100);
  const oldLirrUuid = makeEntityId(0x11, 101);
  const lirrLineUuid = makeEntityId(0x12, 102);
  const mnrLineUuid = makeEntityId(0x13, 103);

  const multiFeedIndex: EntityIndex = {
    schemaVersion: 1,
    agencies: {
      [mtaUuid]: {
        feedId: 'mta-subway',
        feedIds: ['mta-subway', 'lirr', 'mnr'],
        aliases: ['mta-subway', 'lirr', 'mnr', oldLirrUuid],
      } as EntityIndex['agencies'][string],
    },
    agencyAliases: {
      'mta-subway': mtaUuid,
      lirr: mtaUuid,
      mnr: mtaUuid,
      [oldLirrUuid]: mtaUuid,
    },
    lines: {
      [lirrLineUuid]: {
        feedId: 'lirr',
        lineSlug: 'mainline',
        agencyId: mtaUuid,
        aliases: ['lirr/mainline'],
      },
      [mnrLineUuid]: {
        feedId: 'mnr',
        lineSlug: 'mainline',
        agencyId: mtaUuid,
        aliases: ['mnr/mainline'],
      },
    },
    lineAliases: {
      'lirr/mainline': lirrLineUuid,
      'mnr/mainline': mnrLineUuid,
    },
  };
  const multiBuckets = buildIdBuckets(multiFeedIndex);

  beforeEach(() => {
    resetEdgeIdLookupCache();
    resetEdgeEntityIndexCache();
    mockDataBucket.get.mockReset();
    mockDataBucket.get.mockImplementation(async (key: string) => {
      const match = /^v1\/ids\/([0-9a-f]{2,3})\.json$/.exec(key);
      if (!match) {
        return null;
      }
      const bucket = multiBuckets.get(match[1]);
      return bucket ? makeR2Object(bucket) : null;
    });
  });

  it('resolves retired agency UUID to surviving agency with isCanonicalMatch false', async () => {
    const {resolveEdgeAgency} = await import('../src/data/edge-id-storage.js');

    const resolved = await resolveEdgeAgency(REQUEST, oldLirrUuid);

    expect(resolved).toMatchObject({
      entityId: mtaUuid,
      feedId: 'mta-subway',
      feedIds: ['mta-subway', 'lirr', 'mnr'],
      isCanonicalMatch: false,
    });
  });

  it('resolves constituent feed slug to surviving agency with isCanonicalMatch false', async () => {
    const {resolveEdgeAgency} = await import('../src/data/edge-id-storage.js');

    const resolved = await resolveEdgeAgency(REQUEST, 'lirr');

    expect(resolved).toMatchObject({
      entityId: mtaUuid,
      feedId: 'mta-subway',
      feedIds: ['mta-subway', 'lirr', 'mnr'],
      isCanonicalMatch: false,
    });
  });

  it('probes all resolvedAgency.feedIds for 2-arg /line/<agencyUuid>/<lineSlug>', async () => {
    const resolved = await resolveEdgeLine(REQUEST, mtaUuid, 'mainline');

    expect(resolved).toEqual({
      entityId: lirrLineUuid,
      feedId: 'lirr',
      lineSlug: 'mainline',
      agencyId: mtaUuid,
      aliases: ['lirr/mainline'],
      isCanonicalMatch: false,
    });
  });

  it('prefers entry.feedId === opNorm before agencyId fallback on lineSlug collisions', async () => {
    const {resolveStationLineEntityId} =
      await import('../src/core/entity-links.js');
    const reversedLinesIndex: EntityIndex = {
      ...multiFeedIndex,
      lines: {
        [mnrLineUuid]: multiFeedIndex.lines[mnrLineUuid],
        [lirrLineUuid]: multiFeedIndex.lines[lirrLineUuid],
      },
      lineAliases: {},
    };

    const resolved = resolveStationLineEntityId(reversedLinesIndex, 'lirr', {
      id: 'unmatched-route-id',
      shortName: 'Mainline',
    });

    expect(resolved).toBe(lirrLineUuid);
  });

  it('accepts multi-feed agency report JSON when ag.feedIds includes the feed', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const {verifyBuildData} = await import('../scripts/verify-build-data.js');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-w2-verify-'));
    const dataRoot = path.join(tmp, 'v1');
    const locUuid = makeEntityId(0x20, 200);
    for (const dir of [
      dataRoot,
      path.join(dataRoot, 'agencies'),
      path.join(dataRoot, 'locations'),
      path.join(dataRoot, 'feeds'),
      path.join(dataRoot, 'ids'),
      path.join(dataRoot, 'geo'),
      path.join(dataRoot, 'regions'),
      path.join(dataRoot, 'transfers'),
    ]) {
      fs.mkdirSync(dir, {recursive: true});
    }
    const write = (rel: string, payload: unknown) =>
      fs.writeFileSync(path.join(dataRoot, rel), JSON.stringify(payload));
    const writeRaw = (rel: string, bytes: string) =>
      fs.writeFileSync(path.join(dataRoot, rel), bytes);

    write('changelog.json', {schemaVersion: 1, days: []});
    write('agencies.json', {
      feeds: [
        {id: 'mta-subway', entityId: mtaUuid},
        {id: 'lirr', entityId: mtaUuid},
      ],
      curated: [],
      regions: [{id: 'nyc'}],
    });
    write('index.json', {
      stations: [],
      feedMeta: {'mta-subway': {}, lirr: {}},
    });
    write('client-index.json', {
      totalStationCount: 0,
      stations: [],
      regions: {},
    });
    write('entity-index.json', {
      schemaVersion: 1,
      agencies: multiFeedIndex.agencies,
      lines: multiFeedIndex.lines,
      locations: {[locUuid]: {city: 'New York', aliases: ['usnyc']}},
      locationAliases: {usnyc: locUuid},
    });
    writeRaw('registry.capnp.bin', 'reg');
    write('meta.json', {
      metaSchemaVersion: 1,
      schemaVersion: 3,
      idBucketCount: 64,
      idBucketPrefixBits: 6,
      transferRegions: ['nyc'],
    });
    write('station-importance.json', {schemaVersion: 1, stations: {}});
    write('featured-trips.json', {schemaVersion: 1, keys: []});
    writeRaw('transfers/nyc.capnp.bin', 'tx');
    write(`locations/${locUuid}.json`, {city: 'New York'});
    for (let b = 0; b < 64; b++) {
      write(`ids/${b.toString(16).padStart(2, '0')}.json`, {bucket: b});
    }
    write('geo/index.json', {
      regions: {},
      zip3ToRegion: {},
      fsa1ToRegions: {},
      postalPrefixToRegions: {},
    });
    writeRaw('feeds/mta-subway.schedule.capnp.bin', 's1');
    writeRaw('feeds/lirr.schedule.capnp.bin', 's2');
    write(`agencies/${mtaUuid}.json`, {
      entityId: mtaUuid,
      feedId: 'mta-subway',
      feedIds: ['mta-subway', 'lirr'],
      lines: [
        {
          entityId: lirrLineUuid,
          feedId: 'lirr',
          lineSlug: 'mainline',
          shortName: 'Main',
          mode: 'RAIL',
          tier: 'regional',
          hubsWdGrade: 'B',
          hubsWeGrade: 'B',
          floorWdGrade: 'C',
          floorWeGrade: 'C',
          peakWdGrade: 'B',
          middayWdGrade: 'C',
          equitySpread: 0.5,
        },
      ],
    });
    const files: Record<string, {sha256: string; bytes: number}> = {};
    const addManifest = (rel: string) => {
      const size = fs.statSync(path.join(dataRoot, rel)).size;
      files[rel] = {sha256: '0'.repeat(64), bytes: size};
    };
    addManifest('client-index.json');
    addManifest('entity-index.json');
    addManifest('registry.capnp.bin');
    addManifest('meta.json');
    addManifest('station-importance.json');
    addManifest('featured-trips.json');
    addManifest('transfers/nyc.capnp.bin');
    addManifest(`locations/${locUuid}.json`);
    for (let b = 0; b < 64; b++) {
      addManifest(`ids/${b.toString(16).padStart(2, '0')}.json`);
    }
    addManifest('geo/index.json');
    addManifest('feeds/mta-subway.schedule.capnp.bin');
    addManifest('feeds/lirr.schedule.capnp.bin');
    addManifest(`agencies/${mtaUuid}.json`);
    write('manifest.json', {files});

    try {
      const result = verifyBuildData(dataRoot, {
        feeds: [{id: 'mta-subway'}, {id: 'lirr'}],
        curated: [],
        regionMeta: {nyc: {}},
      });
      expect(result.feedCount).toBe(2);
    } finally {
      fs.rmSync(tmp, {recursive: true, force: true});
    }
  });
});
