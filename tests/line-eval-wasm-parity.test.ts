import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {
  AgenciesDirectoryData,
  AgencyLineSummary,
  AgencyReportSnapshot,
} from '../src/core/types.js';
import {WasmShardEvaluator} from '../src/core/wasm-evaluator.js';

const DATA_ROOT = join(process.cwd(), 'public', 'data', 'v1');
const WASM_PATH = join(
  process.cwd(),
  'src',
  'core',
  'wasm',
  'waitgrade_wasm.wasm',
);
const AGENCIES_PATH = join(DATA_ROOT, 'agencies.json');

const HAS_FIXTURES = existsSync(WASM_PATH) && existsSync(AGENCIES_PATH);

interface CandidateLine {
  label: string;
  agency: AgencyReportSnapshot;
  summary: AgencyLineSummary;
}

function selectParityCandidates(dir: AgenciesDirectoryData): CandidateLine[] {
  const picked: CandidateLine[] = [];
  const seenLabels = new Set<string>();

  const tryPick = (
    label: string,
    agency: AgencyReportSnapshot,
    predicate: (l: AgencyLineSummary) => boolean,
  ): void => {
    if (seenLabels.has(label)) {
      return;
    }
    const match = agency.lines.find(predicate);
    if (match) {
      seenLabels.add(label);
      picked.push({label, agency, summary: match});
    }
  };

  for (const feed of dir.feeds) {
    const agencyPath = join(DATA_ROOT, 'agencies', `${feed.entityId}.json`);
    const shardPath = join(DATA_ROOT, 'feeds', `${feed.id}.schedule.capnp.bin`);
    if (!existsSync(agencyPath) || !existsSync(shardPath)) {
      continue;
    }
    const agency = JSON.parse(
      readFileSync(agencyPath, 'utf8'),
    ) as AgencyReportSnapshot;
    tryPick('rail', agency, (l) => l.mode === 'RAIL' && l.stopCount >= 3);
    tryPick('skip-stop', agency, (l) => l.excludedStopCount > 0);
    tryPick(
      'part-week',
      agency,
      (l) => l.isPartWeek || l.partWeekStopCount > 0,
    );
    tryPick('bus', agency, (l) => l.mode === 'BUS' && l.stopCount >= 3);
    if (seenLabels.size === 4) {
      break;
    }
  }
  return picked;
}

describe.skipIf(!HAS_FIXTURES)('WASM evaluateLineReport parity', () => {
  it('matches compiled agency line summaries across rail, skip-stop, part-week, and bus lines', async () => {
    const dir = JSON.parse(
      readFileSync(AGENCIES_PATH, 'utf8'),
    ) as AgenciesDirectoryData;
    const candidates = selectParityCandidates(dir);
    expect(candidates.length).toBeGreaterThanOrEqual(2);

    const evaluator = await WasmShardEvaluator.fromBytes(
      readFileSync(WASM_PATH),
    );
    const loadedFeeds = new Set<string>();

    for (const {label, agency, summary} of candidates) {
      if (!loadedFeeds.has(agency.feedId)) {
        const shardBytes = readFileSync(
          join(DATA_ROOT, 'feeds', `${agency.feedId}.schedule.capnp.bin`),
        );
        evaluator.loadShard(agency.feedId, shardBytes);
        loadedFeeds.add(agency.feedId);
      }

      const report = evaluator.evaluateLineReport({
        feedId: agency.feedId,
        lineSlug: summary.lineSlug,
        entityId: summary.entityId,
        agencyEntityId: agency.entityId,
        agencyName: agency.agencyName,
        region: agency.region,
        feedKind: agency.feedKind,
      });

      expect(
        report,
        `${label}: ${agency.feedId}/${summary.lineSlug}`,
      ).not.toBeNull();
      if (!report) {
        continue;
      }
      expect(report.entityId, label).toBe(summary.entityId);
      expect(report.agencyEntityId, label).toBe(agency.entityId);
      expect(report.feedId, label).toBe(agency.feedId);
      expect(report.lineSlug, label).toBe(summary.lineSlug);
      expect(report.shortName, label).toBe(summary.shortName);
      expect(report.mode, label).toBe(summary.mode);
      expect(report.tier, label).toBe(summary.tier);
      expect(report.stopCount, label).toBe(summary.stopCount);
      expect(report.regularStopCount, label).toBe(summary.regularStopCount);
      expect(report.excludedStopCount, label).toBe(summary.excludedStopCount);
      expect(report.partWeekStopCount, label).toBe(summary.partWeekStopCount);
      expect(report.hubsWdGrade, label).toBe(summary.hubsWdGrade);
      expect(report.hubsWdHEff, label).toBe(summary.hubsWdHEff);
      expect(report.hubsWeGrade, label).toBe(summary.hubsWeGrade);
      expect(report.hubsWeHEff, label).toBe(summary.hubsWeHEff);
      expect(report.floorWdGrade, label).toBe(summary.floorWdGrade);
      expect(report.floorWdHEff, label).toBe(summary.floorWdHEff);
      expect(report.floorWeGrade, label).toBe(summary.floorWeGrade);
      expect(report.floorWeHEff, label).toBe(summary.floorWeHEff);
      expect(report.equitySpread, label).toBe(summary.equitySpread);
      expect(report.peakMiddaySkew, label).toBe(summary.peakMiddaySkew);
      expect(report.peakWdGrade, label).toBe(summary.peakWdGrade);
      expect(report.middayWdGrade, label).toBe(summary.middayWdGrade);
      expect(report.isWeekendCliff, label).toBe(summary.isWeekendCliff);
      expect(report.stops.length, label).toBe(summary.stopCount);
    }
  });

  it('returns null for an unknown lineSlug on a loaded shard', async () => {
    const dir = JSON.parse(
      readFileSync(AGENCIES_PATH, 'utf8'),
    ) as AgenciesDirectoryData;
    const firstFeed = dir.feeds.find(
      (f) =>
        existsSync(join(DATA_ROOT, 'feeds', `${f.id}.schedule.capnp.bin`)) &&
        existsSync(join(DATA_ROOT, 'agencies', `${f.entityId}.json`)),
    );
    if (!firstFeed) {
      return;
    }
    const evaluator = await WasmShardEvaluator.fromBytes(
      readFileSync(WASM_PATH),
    );
    evaluator.loadShard(
      firstFeed.id,
      readFileSync(
        join(DATA_ROOT, 'feeds', `${firstFeed.id}.schedule.capnp.bin`),
      ),
    );
    const result = evaluator.evaluateLineReport({
      feedId: firstFeed.id,
      lineSlug: 'does-not-exist-xyz',
      entityId: '00000000000000000000000000',
      agencyEntityId: firstFeed.entityId,
      agencyName: firstFeed.agencyName,
      region: firstFeed.region,
      feedKind: firstFeed.feedKind,
    });
    expect(result).toBeNull();
  });
});
