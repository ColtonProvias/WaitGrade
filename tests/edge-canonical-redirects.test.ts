import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import type {SiteIndex} from '../src/core/types.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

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
});
