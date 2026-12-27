import {readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  parseAgencyApiParams,
  parseOdApiParams,
  parseStationApiParams,
  parseTripApiParams,
} from '../src/core/api-param-schemas.js';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  agenciesDirectorySchema,
  agencyReportSchema,
  changelogSchema,
  clientIndexSchema,
  edgeMetaSchema,
  entityIndexSchema,
  feedStateSchema,
  geoIndexSchema,
  geoRegionStopsSchema,
  idBucketSchema,
  lineReportSchema,
  siteIndexSchema,
  snapshotManifestSchema,
} from '../src/core/snapshot-schemas.js';

const SRC_ROOT = resolve(import.meta.dirname, '..', 'src');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (/\.(ts|tsx|mjs|astro)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('api-param-schemas (zod/mini)', () => {
  it('accepts valid station, trip, od, and agency parameters', () => {
    expect(parseStationApiParams('USSFO-MLBR', 'Caltrain')).toEqual({
      ok: true,
      stationSlug: 'ussfo-mlbr',
      service: 'caltrain',
    });
    expect(parseTripApiParams('ussfo-4thk', 'ussjc-snv')).toEqual({
      ok: true,
      originSlug: 'ussfo-4thk',
      destSlug: 'ussjc-snv',
      service: '',
    });
    expect(parseOdApiParams('Caltrain', '70011', '70021', 'local')).toEqual({
      ok: true,
      agency: 'caltrain',
      origin: '70011',
      dest: '70021',
      service: 'local',
    });
    expect(parseAgencyApiParams('CALTRAIN')).toEqual({
      ok: true,
      feedId: 'caltrain',
    });
  });

  it('rejects malformed encoding, traversal, control chars, underscores in slugs, and oversize inputs', () => {
    expect(parseAgencyApiParams('bad_slug').ok).toBe(false);
    expect(parseAgencyApiParams('').ok).toBe(false);
    expect(parseAgencyApiParams('a'.repeat(129)).ok).toBe(false);
    expect(parseAgencyApiParams('%E0%A4%A').ok).toBe(false);

    expect(parseStationApiParams('../secret').ok).toBe(false);
    expect(parseStationApiParams('foo/bar').ok).toBe(false);
    expect(parseStationApiParams('bad\u0000id').ok).toBe(false);
    expect(parseStationApiParams('ussfo-mlbr', 'svc\n').ok).toBe(false);

    expect(parseTripApiParams('a', 'b\\c').ok).toBe(false);
    expect(parseTripApiParams('%E0%A4%A', 'b').ok).toBe(false);

    expect(parseOdApiParams('bad_agency', 'o', 'd').ok).toBe(false);
    expect(parseOdApiParams('caltrain', '', 'd').ok).toBe(false);
    expect(parseOdApiParams('caltrain', 'o', '..').ok).toBe(false);
  });
});

describe('snapshot-schemas (zod/mini)', () => {
  it('accepts valid payloads and rejects malformed ones', () => {
    expect(
      edgeMetaSchema.safeParse({
        metaSchemaVersion: 1,
        schemaVersion: 3,
        transferGraphSchemaVersion: 2,
        specVersion: SPEC_VERSION,
        generatedAt: '2026-12-24T00:00:00Z',
        idBucketCount: 256,
        idBucketPrefixBits: 8,
        stationCount: 10,
        feedMeta: {},
      }).success,
    ).toBe(true);
    expect(edgeMetaSchema.safeParse({schemaVersion: 'bad'}).success).toBe(
      false,
    );

    expect(
      idBucketSchema.safeParse({
        schemaVersion: 1,
        bucket: '2a',
        stations: {},
        stationAliases: {},
        agencies: {},
        agencyAliases: {},
        lines: {},
        lineAliases: {},
      }).success,
    ).toBe(true);
    expect(
      idBucketSchema.safeParse({schemaVersion: 1, bucket: 'zz'}).success,
    ).toBe(false);

    expect(
      snapshotManifestSchema.safeParse({
        specVersion: SPEC_VERSION,
        generatedAt: '2026-12-24T00:00:00Z',
        files: {'meta.json': {sha256: 'abc', bytes: 123}},
      }).success,
    ).toBe(true);
    expect(entityIndexSchema.safeParse({schemaVersion: 2}).success).toBe(false);
    expect(
      agenciesDirectorySchema.safeParse({feeds: [], regions: [], curated: []})
        .success,
    ).toBe(true);
    expect(
      changelogSchema.safeParse({schemaVersion: 1, days: []}).success,
    ).toBe(true);
    expect(feedStateSchema.safeParse({feeds: {}}).success).toBe(true);
    expect(
      geoIndexSchema.safeParse({
        regions: {},
        zip3ToRegion: {},
        fsa1ToRegions: {},
      }).success,
    ).toBe(true);
    expect(
      geoRegionStopsSchema.safeParse({region: 'bay-area', stops: []}).success,
    ).toBe(true);
    expect(
      agencyReportSchema.safeParse({feedId: 'caltrain', lines: []}).success,
    ).toBe(true);
    expect(
      lineReportSchema.safeParse({
        feedId: 'caltrain',
        lineSlug: 'mainline',
        stops: [],
      }).success,
    ).toBe(true);
    expect(
      clientIndexSchema.safeParse({
        specVersion: SPEC_VERSION,
        generatedAt: '2026-12-24T00:00:00Z',
        totalStationCount: 0,
        regions: {},
        stations: [],
        featuredTrips: [],
      }).success,
    ).toBe(true);
    expect(
      siteIndexSchema.safeParse({
        specVersion: SPEC_VERSION,
        generatedAt: '2026-12-24T00:00:00Z',
        stations: [],
        featuredTrips: [],
      }).success,
    ).toBe(true);
  });

  it('never imports full zod package anywhere in src/', () => {
    const offenders: string[] = [];
    for (const file of walkFiles(SRC_ROOT)) {
      const text = readFileSync(file, 'utf8');
      if (/from\s+['"]zod['"]|import\s+['"]zod['"]/.test(text)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
