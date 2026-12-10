import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

import {
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import type {FeedScheduleShard, SiteIndex} from '../src/core/types.js';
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
const FIXTURE_JSON_PATH = join(
  REPO_ROOT,
  'tests',
  'fixtures',
  'caltrain.schedule.json',
);

describe('WasmShardEvaluator offline CapnProto fixture tests', () => {
  it('loads CapnProto fixture, tracks LRU/clear state, and matches TS parity', async () => {
    const wasmBytes = readFileSync(WASM_PATH);
    const capnpBytes = new Uint8Array(readFileSync(FIXTURE_CAPNP_PATH));
    const calShard = JSON.parse(
      readFileSync(FIXTURE_JSON_PATH, 'utf-8'),
    ) as FeedScheduleShard;

    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(wasmBytes),
    );
    expect(evaluator.hasShard('caltrain')).toBe(false);

    evaluator.loadShard('caltrain', capnpBytes);
    expect(evaluator.hasShard('caltrain')).toBe(true);

    const tsTrip = evaluateTripAcrossShards({
      originCode: 'USSJC-SNV',
      originSlug: 'ussjc-snv',
      originName: 'Sunnyvale',
      destCode: 'USSFO-4THK',
      destSlug: 'ussfo-4thk',
      destName: 'San Francisco 4th & King',
      shardEntries: [
        {
          shard: calShard,
          origStopId: 'sunnyvale',
          destStopId: 'san_francisco',
        },
      ],
    });
    expect(tsTrip).not.toBeNull();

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
    expect(tsTrip?.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(0);
    expect(tsTrip?.combined.weekdayPeriods?.evening).toBeDefined();
    expect(wasmTrip?.combined.weekdayPeriods?.evening).toEqual(
      tsTrip?.combined.weekdayPeriods?.evening,
    );
    expect(wasmTrip).toEqual(tsTrip);

    const rawOdTrip = evaluator.evaluateRawOd({
      feedId: 'caltrain',
      origRaw: 'sunnyvale',
      destRaw: 'san_francisco',
    });
    expect(rawOdTrip).not.toBeNull();
    expect(rawOdTrip?.combined.summary).toEqual(tsTrip?.combined.summary);

    const importanceRecord = {
      'ussfo-4thk': {isFeatured: true, serviceCount: 1},
      'ussjc-dir': {isFeatured: true, serviceCount: 3},
    };
    const importanceMap = new Map(Object.entries(importanceRecord));
    evaluator.setStationImportance(importanceRecord);

    const tsHub = evaluateStationHubFromShards({
      code: 'USSJC-SNV',
      slug: 'ussjc-snv',
      name: 'Sunnyvale',
      location: 'Sunnyvale, CA · Caltrain',
      city: 'Sunnyvale, CA',
      citySlug: 'sunnyvale-ca',
      shardEntries: [{shard: calShard, stopId: 'sunnyvale'}],
      stationImportance: importanceMap,
      transferUpgradeLimit: 8,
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
    expect(wasmHub).toEqual(tsHub);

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

    const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
    const bySlug = new Map(index.stations.map((s) => [s.slug, s]));
    const loadedSet = new Set(loadedFeeds);

    const runCorridor = (originSlug: string, destSlug: string) => {
      const orig = bySlug.get(originSlug);
      const dest = bySlug.get(destSlug);
      expect(orig).toBeDefined();
      expect(dest).toBeDefined();
      if (!orig?.feedStops || !dest?.feedStops) {
        throw new Error(`Missing feedStops for ${originSlug} -> ${destSlug}`);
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

    const gnb = runCorridor('ussjc-snv', 'usamr-gnb');
    expect(gnb).not.toBeNull();
    expect(gnb?.tier).toBe('Long-Distance');
    expect(gnb?.transferSummary?.spansMultipleDays).toBe(true);
    expect(
      gnb?.transferSummary?.representativeLegs.length,
    ).toBeGreaterThanOrEqual(4);
  });
});
