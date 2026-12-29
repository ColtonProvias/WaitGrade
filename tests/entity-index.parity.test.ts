import {existsSync, readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {isCanonicalEntityId} from '../src/core/ids.js';
import {rankGradeWithDash} from '../src/core/scorecard.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  EntityIndex,
  SiteIndex,
} from '../src/core/types.js';
import {WasmShardEvaluator} from '../src/core/wasm-evaluator.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DATA_V1_ROOT = join(REPO_ROOT, 'public', 'data', 'v1');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');

describe.skipIf(
  !existsSync(join(DATA_V1_ROOT, 'entity-index.json')) ||
    !existsSync(join(DATA_V1_ROOT, 'agencies.json')),
)('Compiled agency & line snapshot parity', () => {
  it('emits bounded UUID-keyed agency JSON summaries with retired lines/ absent', () => {
    expect(existsSync(join(DATA_V1_ROOT, 'lines'))).toBe(false);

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
      expect(
        report.feedIds?.length ? report.feedIds : [report.feedId],
      ).toContain(feed.id);
      expect(report.lineCount).toBe(report.lines.length);

      for (const lineSummary of report.lines) {
        expect(isCanonicalEntityId(lineSummary.entityId)).toBe(true);
        expect(lineSummary.lineSlug.length).toBeGreaterThan(0);
      }
    }
  });

  it('validates the first rail line stop spine, direction membership, and Hubs >= Floor invariant via WASM', async () => {
    const entityIndex = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'entity-index.json'), 'utf-8'),
    ) as EntityIndex;
    const agencies = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'agencies.json'), 'utf-8'),
    ) as AgenciesDirectoryData;

    const preferredFeedIds = new Set(
      agencies.feeds.filter((f) => f.modes?.includes('RAIL')).map((f) => f.id),
    );
    const aliasEntries = Object.entries(entityIndex.lineAliases);
    const chosen =
      aliasEntries.find(([alias]) => {
        const feedId = alias.split('/')[0] ?? '';
        return preferredFeedIds.has(feedId);
      }) ?? aliasEntries[0];
    expect(chosen).toBeDefined();
    if (!chosen) {
      throw new Error('No line aliases found in entity-index.json');
    }
    const [lineAlias, lineId] = chosen;
    const slashIdx = lineAlias.indexOf('/');
    const feedId = lineAlias.slice(0, slashIdx);
    const lineSlug = lineAlias.slice(slashIdx + 1);
    const agencyId = entityIndex.agencyAliases[feedId];
    expect(lineId).toBeDefined();
    expect(agencyId).toBeDefined();

    const agency = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'agencies', `${agencyId}.json`), 'utf-8'),
    ) as AgencyReportSnapshot;
    const summary = agency.lines.find((l) => l.entityId === lineId);
    expect(summary).toBeDefined();
    if (!summary) {
      throw new Error(`Missing ${lineAlias} summary`);
    }
    expect(rankGradeWithDash(summary.hubsWdGrade)).toBeGreaterThanOrEqual(
      rankGradeWithDash(summary.floorWdGrade),
    );

    const shardPath = join(
      DATA_V1_ROOT,
      'feeds',
      `${feedId}.schedule.capnp.bin`,
    );
    if (!existsSync(WASM_PATH) || !existsSync(shardPath)) {
      return;
    }
    const evaluator = await WasmShardEvaluator.fromBytes(
      readFileSync(WASM_PATH),
    );
    evaluator.loadShard(feedId, readFileSync(shardPath));
    const report = evaluator.evaluateLineReport({
      feedId,
      lineSlug,
      entityId: lineId,
      agencyEntityId: agencyId,
      agencyName: agency.agencyName,
      region: agency.region,
      feedKind: agency.feedKind,
    });
    expect(report).not.toBeNull();
    if (!report) {
      throw new Error(`Expected non-null line report for ${lineAlias}`);
    }
    expect(report.entityId).toBe(lineId);
    expect(report.feedId).toBe(feedId);
    expect(report.lineSlug).toBe(lineSlug);
    expect(report.stops.map((s) => s.order)).toEqual(
      report.stops.map((_, idx) => idx),
    );
    const stopSlugSet = new Set(report.stops.map((s) => s.stopSlug));
    for (const dir of report.directions) {
      for (const slug of dir.stopSlugs) {
        expect(stopSlugSet.has(slug)).toBe(true);
      }
    }
    expect(rankGradeWithDash(report.hubsWdGrade)).toBeGreaterThanOrEqual(
      rankGradeWithDash(report.floorWdGrade),
    );
    if (feedId === 'caltrain' && lineSlug === 'mainline') {
      const index = JSON.parse(
        readFileSync(join(DATA_V1_ROOT, 'index.json'), 'utf-8'),
      ) as SiteIndex;
      const bwaySlug =
        index.stations.find(
          (s) => s.slug === 'ussfo-bway' || s.aliases?.includes('ussfo-bway'),
        )?.slug ?? 'ussfo-bway';
      const gilroySlug =
        index.stations.find(
          (s) =>
            s.slug === 'ussjc-gilroy' || s.aliases?.includes('ussjc-gilroy'),
        )?.slug ?? 'ussjc-gilroy';
      const broadway = report.stops.find((s) => s.stopSlug === bwaySlug);
      expect(broadway?.wdGrade).toBe('—');
      expect(broadway?.excludedFromWdFloor).toBe(true);
      expect(broadway?.isPartWeek).toBe(true);
      const gilroy = report.stops.find((s) => s.stopSlug === gilroySlug);
      if (gilroy) {
        expect(gilroy.weGrade).toBe('—');
        expect(gilroy.isPartWeek).toBe(true);
      }
    }
  });
});
