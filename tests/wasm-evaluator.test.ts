import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

import {
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import type {FeedScheduleShard} from '../src/core/types.js';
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
});
