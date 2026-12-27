import {existsSync, readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {isCanonicalEntityId} from '../src/core/ids.js';
import {rankGradeWithDash} from '../src/core/scorecard.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  EntityIndex,
  LineReportSnapshot,
  SiteIndex,
} from '../src/core/types.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DATA_V1_ROOT = join(REPO_ROOT, 'public', 'data', 'v1');

describe.skipIf(
  !existsSync(join(DATA_V1_ROOT, 'entity-index.json')) ||
    !existsSync(join(DATA_V1_ROOT, 'agencies.json')),
)('Compiled agency & line report card snapshot parity', () => {
  it('emits bounded UUID-keyed JSON report cards for all compiled GTFS feeds and zero curated feeds', () => {
    const agencies = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'agencies.json'), 'utf-8'),
    ) as AgenciesDirectoryData;
    expect(agencies.feeds.length).toBe(agencies.totals.feedCount);
    expect(agencies.curated).toHaveLength(0);

    for (const curated of agencies.curated) {
      expect(
        existsSync(join(DATA_V1_ROOT, 'agencies', `${curated.id}.json`)),
      ).toBe(false);
    }

    for (const feed of agencies.feeds) {
      expect(isCanonicalEntityId(feed.entityId)).toBe(true);
      const agencyPath = join(
        DATA_V1_ROOT,
        'agencies',
        `${feed.entityId}.json`,
      );
      expect(existsSync(agencyPath)).toBe(true);
      expect(statSync(agencyPath).size).toBeLessThanOrEqual(1024 * 1024);

      const report = JSON.parse(
        readFileSync(agencyPath, 'utf-8'),
      ) as AgencyReportSnapshot;
      expect(report.entityId).toBe(feed.entityId);
      expect(report.feedId).toBe(feed.id);
      expect(report.lineCount).toBe(report.lines.length);

      for (const lineSummary of report.lines) {
        expect(isCanonicalEntityId(lineSummary.entityId)).toBe(true);
        const linePath = join(
          DATA_V1_ROOT,
          'lines',
          `${lineSummary.entityId}.json`,
        );
        expect(existsSync(linePath)).toBe(true);
        expect(statSync(linePath).size).toBeLessThanOrEqual(120 * 1024);
      }
    }
  });

  it('validates Caltrain mainline stop spine, exclusion rules, and Hubs >= Floor invariant', () => {
    const entityIndex = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'entity-index.json'), 'utf-8'),
    ) as EntityIndex;
    const mainlineId = entityIndex.lineAliases['caltrain/mainline'];
    expect(mainlineId).toBeDefined();
    const mainline = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'lines', `${mainlineId}.json`), 'utf-8'),
    ) as LineReportSnapshot;
    expect(mainline.entityId).toBe(mainlineId);
    expect(mainline.feedId).toBe('caltrain');
    expect(mainline.lineSlug).toBe('mainline');
    expect(mainline.stops.map((s) => s.order)).toEqual(
      mainline.stops.map((_, idx) => idx),
    );
    const stopSlugSet = new Set(mainline.stops.map((s) => s.stopSlug));
    for (const dir of mainline.directions) {
      for (const slug of dir.stopSlugs) {
        expect(stopSlugSet.has(slug)).toBe(true);
      }
    }
    expect(rankGradeWithDash(mainline.hubsWdGrade)).toBeGreaterThanOrEqual(
      rankGradeWithDash(mainline.floorWdGrade),
    );
    const index = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'index.json'), 'utf-8'),
    ) as SiteIndex;
    const bwaySlug =
      index.stations.find(
        (s) => s.slug === 'ussfo-bway' || s.aliases?.includes('ussfo-bway'),
      )?.slug ?? 'ussfo-bway';
    const gilroySlug =
      index.stations.find(
        (s) => s.slug === 'ussjc-gilroy' || s.aliases?.includes('ussjc-gilroy'),
      )?.slug ?? 'ussjc-gilroy';
    const broadway = mainline.stops.find((s) => s.stopSlug === bwaySlug);
    expect(broadway?.wdGrade).toBe('—');
    expect(broadway?.excludedFromWdFloor).toBe(true);
    expect(broadway?.isPartWeek).toBe(true);
    const gilroy = mainline.stops.find((s) => s.stopSlug === gilroySlug);
    if (gilroy) {
      expect(gilroy.weGrade).toBe('—');
      expect(gilroy.isPartWeek).toBe(true);
    }
  });
});
