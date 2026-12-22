import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

import type {SiteIndex} from '../src/core/types.js';
import {
  WasmShardEvaluator,
  normalizeStopIdList,
} from '../src/core/wasm-evaluator.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');
const FIXTURE_CAPNP_PATH = join(
  REPO_ROOT,
  'tests',
  'fixtures',
  'caltrain.schedule.capnp.bin',
);

describe('WasmShardEvaluator offline CapnProto fixture tests', () => {
  it('loads CapnProto fixture, tracks state, and evaluates trip, raw OD, and station hub', async () => {
    const wasmBytes = readFileSync(WASM_PATH);
    const capnpBytes = new Uint8Array(readFileSync(FIXTURE_CAPNP_PATH));

    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(wasmBytes),
    );
    expect(evaluator.hasShard('caltrain')).toBe(false);

    evaluator.loadShard('caltrain', capnpBytes);
    expect(evaluator.hasShard('caltrain')).toBe(true);

    const wasmTrip = evaluator.evaluateTrip({
      originCode: 'USSJC-SNV',
      originSlug: 'ussjc-snv',
      originName: 'Sunnyvale',
      destCode: 'USSFO-4THK',
      destSlug: 'ussfo-4thk',
      destName: 'San Francisco 4th & King',
      shardEntries: [
        {
          feedId: 'caltrain',
          origStopIds: normalizeStopIdList('sunnyvale'),
          destStopIds: normalizeStopIdList('san_francisco'),
        },
      ],
    });
    expect(wasmTrip).not.toBeNull();
    expect(wasmTrip?.sourceKind).toBe('gtfs');
    expect(wasmTrip?.feedIds).toEqual(['caltrain']);
    expect(wasmTrip?.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(0);
    expect(wasmTrip?.combined.weekdayPeriods?.evening).toBeDefined();

    const rawOdTrip = evaluator.evaluateRawOd({
      feedId: 'caltrain',
      origRaw: 'sunnyvale',
      destRaw: 'san_francisco',
    });
    expect(rawOdTrip).not.toBeNull();
    expect(rawOdTrip?.sourceKind).toBe('gtfs');
    expect(rawOdTrip?.feedIds).toEqual(['caltrain']);
    expect(rawOdTrip?.combined.summary).toEqual(wasmTrip?.combined.summary);

    evaluator.setStationImportance({
      'ussfo-4thk': {isFeatured: true, serviceCount: 1},
      'ussjc-dir': {isFeatured: true, serviceCount: 3},
    });

    const wasmHub = evaluator.evaluateStationHub({
      code: 'USSJC-SNV',
      slug: 'ussjc-snv',
      name: 'Sunnyvale',
      location: 'Sunnyvale, CA · Caltrain',
      city: 'Sunnyvale, CA',
      citySlug: 'sunnyvale-ca',
      shardEntries: [{feedId: 'caltrain', stopIds: ['sunnyvale']}],
      transferUpgradeLimit: 8,
    });
    expect(wasmHub).not.toBeNull();
    expect(wasmHub?.sourceKind).toBe('gtfs');
    expect(wasmHub?.destinations.length).toBeGreaterThan(0);
    expect(wasmHub?.serviceLines?.length ?? 0).toBeGreaterThan(0);

    expect(evaluator.memoryByteLength()).toBeGreaterThan(0);
    evaluator.clearShards();
    expect(evaluator.hasShard('caltrain')).toBe(false);
  });

  it('loads compiled CapnProto transfer graph and evaluates multi-hop corridors under 250ms', async () => {
    const v1Dir = join(REPO_ROOT, 'public', 'data', 'v1');
    const tgPath = join(v1Dir, 'transfers.capnp.bin');
    const indexPath = join(v1Dir, 'index.json');
    if (!existsSync(tgPath) || !existsSync(indexPath)) {
      return;
    }

    const wasmBytes = readFileSync(WASM_PATH);
    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(wasmBytes),
    );
    evaluator.loadTransferGraph(new Uint8Array(readFileSync(tgPath)));
    expect(evaluator.hasTransferGraph()).toBe(true);

    const feedsToLoad = ['caltrain', 'bart', 'amtrak', 'metra', 'cta'];
    const loadedFeeds: string[] = [];
    for (const fid of feedsToLoad) {
      const shardPath = join(v1Dir, 'feeds', `${fid}.schedule.capnp.bin`);
      if (existsSync(shardPath)) {
        evaluator.loadShard(fid, new Uint8Array(readFileSync(shardPath)));
        loadedFeeds.push(fid);
      }
    }

    const {resolveStationInIndex} = await import('../src/data/edge-aliases.js');
    const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
    const loadedSet = new Set(loadedFeeds);

    const runCorridor = (originAlias: string, destAlias: string) => {
      const orig = resolveStationInIndex(index, originAlias);
      const dest = resolveStationInIndex(index, destAlias);
      expect(orig).toBeDefined();
      expect(dest).toBeDefined();
      if (!orig?.feedStops || !dest?.feedStops) {
        throw new Error(`Missing feedStops for ${originAlias} -> ${destAlias}`);
      }
      const originFeedStops = Object.entries(orig.feedStops)
        .filter(([fid]) => loadedSet.has(fid))
        .map(([feedId, val]) => ({
          feedId,
          stopIds: normalizeStopIdList(val),
        }));
      const destFeedStops = Object.entries(dest.feedStops)
        .filter(([fid]) => loadedSet.has(fid))
        .map(([feedId, val]) => ({
          feedId,
          stopIds: normalizeStopIdList(val),
        }));

      const t0 = performance.now();
      const snap = evaluator.evaluateMultihopTrip({
        originCode: orig.code,
        originSlug: orig.slug,
        originName: orig.name,
        originFeedStops,
        destCode: dest.code,
        destSlug: dest.slug,
        destName: dest.name,
        destFeedStops,
        feedIds: loadedFeeds,
      });
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(250);
      return snap;
    };

    const sfo = runCorridor('ussjc-snv', 'ussfo-sfo');
    expect(sfo).not.toBeNull();
    expect(
      sfo?.transferSummary?.representativeLegs.length,
    ).toBeGreaterThanOrEqual(2);

    const ord = runCorridor('uschi-cus', 'uschi-ord');
    expect(ord).not.toBeNull();
    expect(
      ord?.transferSummary?.representativeLegs.length,
    ).toBeGreaterThanOrEqual(1);

    const jol = runCorridor('ussjc-snv', 'uschi-jol');
    expect(jol).not.toBeNull();
    expect(jol?.tier).toBe('Long-Distance');
    expect(jol?.transferSummary?.spansMultipleDays).toBe(true);
    expect(
      jol?.transferSummary?.representativeLegs.length,
    ).toBeGreaterThanOrEqual(4);

    // Under ADR 0013, Amtrak allows reserved-intercity transfers with minGuaranteedConnMin: 60.
    const gnb = runCorridor('ussjc-snv', 'usamr-gnb');
    expect(gnb).not.toBeNull();
    expect(gnb?.combined.summary.weekdayGrade).toBe('F');
    expect(gnb?.directOnlySummary.weekdayGrade).toBe('—');
    expect(gnb?.transferSummary?.typicalTransfers).toBeGreaterThanOrEqual(1);
    expect(gnb?.transferSummary?.spansMultipleDays).toBe(true);
  });
});
