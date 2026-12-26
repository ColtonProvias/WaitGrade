import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import type {SiteIndex} from '../src/core/types.js';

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

describe('Canonical station resolution & reachable feed corridors', () => {
  it('validates all E2E multi-hop corridors through selectReachableFeeds on compiled public/data/v1/index.json', async () => {
    const indexPath = join(process.cwd(), 'public', 'data', 'v1', 'index.json');
    const requireSnapshots =
      process.env.WAITGRADE_REQUIRE_SNAPSHOTS === '1' ||
      process.env.CI === 'true';
    if (!existsSync(indexPath)) {
      expect(
        requireSnapshots,
        `Missing compiled snapshot at ${indexPath} under CI/WAITGRADE_REQUIRE_SNAPSHOTS`,
      ).toBe(false);
      return;
    }

    const {resolveStationInIndex, selectReachableFeeds} =
      await import('../src/data/edge.js');
    const indexData = JSON.parse(readFileSync(indexPath, 'utf8')) as SiteIndex;
    const e2eCorridors: ReadonlyArray<readonly [string, string]> = [
      ['ussjc-snv', 'ussfo-sfo'],
      ['ussfo-embr', 'ussjc-bery'],
      ['uschi-cus', 'uschi-ord'],
      ['ussjc-snv', 'uschi-jol'],
    ];

    for (const [origAlias, destAlias] of e2eCorridors) {
      const orig = resolveStationInIndex(indexData, origAlias);
      const dest = resolveStationInIndex(indexData, destAlias);
      expect(orig, `missing origin station ${origAlias}`).not.toBeNull();
      expect(dest, `missing dest station ${destAlias}`).not.toBeNull();
      const origFeeds = Object.keys(orig?.feedStops ?? {});
      const destFeeds = Object.keys(dest?.feedStops ?? {});
      const fallbackOrig =
        origFeeds.length > 0 ? origFeeds : (orig?.feeds ?? []);
      const fallbackDest =
        destFeeds.length > 0 ? destFeeds : (dest?.feeds ?? []);
      const direct = selectReachableFeeds(
        fallbackOrig,
        fallbackDest,
        indexData.feedGraph,
        4,
        indexData.feedMeta,
        0,
      );
      const resolved =
        direct.length > 0
          ? direct
          : selectReachableFeeds(
              fallbackOrig,
              fallbackDest,
              indexData.feedGraph,
              4,
              indexData.feedMeta,
              1,
            );
      expect(
        resolved.length,
        `selectReachableFeeds returned empty for ${origAlias} -> ${destAlias}`,
      ).toBeGreaterThan(0);
      expect(
        resolved.length,
        `selectReachableFeeds exceeded cap for ${origAlias} -> ${destAlias}`,
      ).toBeLessThanOrEqual(4);
    }
  });

  it('resolves a retired duplicate station UUID via bucket.stationAliases to the canonical station', async () => {
    const {computeIdBucketHex} = await import('../src/core/id-buckets.js');
    const {resolveEdgeStation} = await import('../src/data/edge-id-storage.js');

    const canonicalSlug = '96gr8rstz17b7cjx5mxhm3memm';
    const retiredSlug = 'herpcpn5n953f93syr8yb53z6r';
    const canonicalHex = computeIdBucketHex(canonicalSlug);
    const retiredHex = computeIdBucketHex(retiredSlug);

    const canonicalStation = {
      id: canonicalSlug,
      code: 'CHZRH-HB',
      slug: canonicalSlug,
      name: 'Zürich HB',
      city: 'Zurich, Switzerland',
      citySlug: 'chzrh',
      location: 'Zurich, Switzerland',
      region: 'switzerland',
      services: ['SBB', 'SNCF'],
      sourceKind: 'gtfs',
      modes: ['rail', 'hsr'],
      destinationCount: 10,
      weekdayTrips: 100,
      weekendTrips: 80,
      feeds: ['ch-sbb', 'fr-sncf'],
      isFeatured: true,
    };

    const buckets = new Map<string, Record<string, unknown>>();
    if (canonicalHex === retiredHex) {
      buckets.set(canonicalHex, {
        schemaVersion: 1,
        bucket: canonicalHex,
        stations: {[canonicalSlug]: canonicalStation},
        stationAliases: {[retiredSlug]: canonicalSlug},
        agencies: {},
        agencyAliases: {},
        lines: {},
        lineAliases: {},
      });
    } else {
      buckets.set(retiredHex, {
        schemaVersion: 1,
        bucket: retiredHex,
        stations: {},
        stationAliases: {[retiredSlug]: canonicalSlug},
        agencies: {},
        agencyAliases: {},
        lines: {},
        lineAliases: {},
      });
      buckets.set(canonicalHex, {
        schemaVersion: 1,
        bucket: canonicalHex,
        stations: {[canonicalSlug]: canonicalStation},
        stationAliases: {},
        agencies: {},
        agencyAliases: {},
        lines: {},
        lineAliases: {},
      });
    }

    mockDataBucket.get.mockImplementation(async (key: string) => {
      const m = key.match(/ids\/([0-3][0-9a-f])\.json$/);
      const body = m ? buckets.get(m[1]) : undefined;
      if (!body) {
        return null;
      }
      const raw = JSON.stringify(body);
      const buf = new TextEncoder().encode(raw).buffer;
      return {
        json: async () => body,
        text: async () => raw,
        arrayBuffer: async () => buf,
      };
    });

    const req = new Request('https://waitgrade.test/station/' + retiredSlug);
    const resolved = await resolveEdgeStation(req, retiredSlug);
    expect(resolved?.slug).toBe(canonicalSlug);
    expect(resolved?.code).toBe('CHZRH-HB');
    expect(resolved?.region).toBe('switzerland');

    const indexPath = join(process.cwd(), 'public', 'data', 'v1', 'index.json');
    if (existsSync(indexPath)) {
      const indexData = JSON.parse(
        readFileSync(indexPath, 'utf8'),
      ) as SiteIndex;
      const zrhStations = indexData.stations.filter(
        (s) => s.code === 'CHZRH-HB',
      );
      expect(zrhStations).toHaveLength(1);
      expect(zrhStations[0]?.region).toBe('switzerland');
      expect(zrhStations[0]?.feeds).toEqual(
        expect.arrayContaining(['ch-sbb', 'fr-sncf', 'de-fernverkehr']),
      );
    }
  });
});
