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
const SYNTHETIC_SHARD_PATH =
  process.env.WAITGRADE_SYNTHETIC_SHARD ||
  join(
    REPO_ROOT,
    '.cache',
    'synthetic-fixtures',
    'syn-rail.schedule.capnp.bin',
  );
const HAS_SYNTHETIC_SHARD = existsSync(SYNTHETIC_SHARD_PATH);
const REQUIRE_SNAPSHOTS =
  process.env.CI === 'true' || process.env.WAITGRADE_REQUIRE_SNAPSHOTS === '1';
const IS_LIVE_MODE = process.env.WAITGRADE_SNAPSHOT_MODE !== 'synthetic';
const CI_TIMING_SCALE = process.env.CI ? 2.5 : 1;

interface ShardStopInfo {
  id: string;
  slug: string;
  code: string;
  name: string;
}

function readShardStops(bytes: Uint8Array): {
  feedId: string;
  feedName: string;
  stops: ShardStopInfo[];
} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const segCount = dv.getUint32(0, true) + 1;
  const segOffsets: number[] = [];
  let pos = 4 + segCount * 4 + (segCount % 2 === 0 ? 4 : 0);
  for (let i = 0; i < segCount; i += 1) {
    segOffsets.push(pos);
    pos += dv.getUint32(4 + i * 4, true) * 8;
  }
  const followPtr = (seg: number, wordIdx: number) => {
    const off = segOffsets[seg] + wordIdx * 8;
    const lo = dv.getUint32(off, true);
    const hi = dv.getUint32(off + 4, true);
    if (lo === 0 && hi === 0) {
      return null;
    }
    if ((lo & 3) === 2) {
      return followPtr(hi, lo >>> 3);
    }
    return {seg, word: wordIdx + 1 + ((lo | 0) >> 2), kind: lo & 3, hi};
  };
  const dec = new TextDecoder();
  const readText = (seg: number, ptrWord: number): string => {
    const p = followPtr(seg, ptrWord);
    if (!p || p.kind !== 1 || (p.hi & 7) !== 2) {
      return '';
    }
    const start = segOffsets[p.seg] + p.word * 8;
    return dec.decode(
      bytes.subarray(start, start + Math.max(0, (p.hi >>> 3) - 1)),
    );
  };
  const root = followPtr(0, 0);
  if (!root) {
    throw new Error('Invalid CapnProto shard: missing root struct');
  }
  const rPtr = root.word + (root.hi & 0xffff);
  const feedId = readText(root.seg, rPtr);
  const feedName = readText(root.seg, rPtr + 1);
  const stopsPtr = followPtr(root.seg, rPtr + 3);
  if (!stopsPtr) {
    return {feedId, feedName, stops: []};
  }
  const tagOff = segOffsets[stopsPtr.seg] + stopsPtr.word * 8;
  const stopCount = dv.getUint32(tagOff, true) >>> 2;
  const tagHi = dv.getUint32(tagOff + 4, true);
  const sData = tagHi & 0xffff;
  const stride = sData + ((tagHi >>> 16) & 0xffff);
  const stops: ShardStopInfo[] = [];
  for (let i = 0; i < stopCount; i += 1) {
    const w = stopsPtr.word + 1 + i * stride + sData;
    stops.push({
      id: readText(stopsPtr.seg, w),
      slug: readText(stopsPtr.seg, w + 1),
      code: readText(stopsPtr.seg, w + 2),
      name: readText(stopsPtr.seg, w + 3),
    });
  }
  return {feedId, feedName, stops};
}

function loadSyntheticShard(): Uint8Array {
  if (!existsSync(SYNTHETIC_SHARD_PATH)) {
    throw new Error(
      `Missing synthetic shard at ${SYNTHETIC_SHARD_PATH}. Run \`npm run build:fixtures -- --shard-only\` to generate it.`,
    );
  }
  return new Uint8Array(readFileSync(SYNTHETIC_SHARD_PATH));
}

describe.skipIf(!HAS_SYNTHETIC_SHARD && !REQUIRE_SNAPSHOTS)(
  'WasmShardEvaluator offline CapnProto fixture tests',
  () => {
    it('loads CapnProto fixture, tracks state, and evaluates trip, raw OD, and station hub', async () => {
      const wasmBytes = readFileSync(WASM_PATH);
      const capnpBytes = loadSyntheticShard();
      const {feedId, stops} = readShardStops(capnpBytes);
      expect(feedId.length).toBeGreaterThan(0);
      expect(stops.length).toBeGreaterThanOrEqual(2);

      const evaluator = await WasmShardEvaluator.fromBytes(
        new Uint8Array(wasmBytes),
      );
      expect(evaluator.hasShard(feedId)).toBe(false);

      evaluator.loadShard(feedId, capnpBytes);
      expect(evaluator.hasShard(feedId)).toBe(true);

      let orig: ShardStopInfo | null = null;
      let dest: ShardStopInfo | null = null;
      let rawOdTrip = null;
      for (const candidateOrig of stops) {
        for (const candidateDest of stops) {
          if (candidateOrig.id === candidateDest.id) {
            continue;
          }
          const res = evaluator.evaluateRawOd({
            feedId,
            origRaw: candidateOrig.id,
            destRaw: candidateDest.id,
          });
          if (res && res.combined.weekday.countRaw > 0) {
            orig = candidateOrig;
            dest = candidateDest;
            rawOdTrip = res;
            break;
          }
        }
        if (rawOdTrip) {
          break;
        }
      }
      expect(orig).not.toBeNull();
      expect(dest).not.toBeNull();
      expect(rawOdTrip).not.toBeNull();
      const origStop = orig as ShardStopInfo;
      const destStop = dest as ShardStopInfo;

      const wasmTrip = evaluator.evaluateTrip({
        originCode: origStop.code,
        originSlug: origStop.slug,
        originName: origStop.name,
        destCode: destStop.code,
        destSlug: destStop.slug,
        destName: destStop.name,
        shardEntries: [
          {
            feedId,
            origStopIds: normalizeStopIdList(origStop.id),
            destStopIds: normalizeStopIdList(destStop.id),
          },
        ],
      });
      expect(wasmTrip).not.toBeNull();
      expect(wasmTrip?.sourceKind).toBe('gtfs');
      expect(wasmTrip?.feedIds).toEqual([feedId]);
      expect(wasmTrip?.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(
        0,
      );
      expect(wasmTrip?.combined.weekdayPeriods?.evening).toBeDefined();

      expect(rawOdTrip?.sourceKind).toBe('gtfs');
      expect(rawOdTrip?.feedIds).toEqual([feedId]);
      expect(rawOdTrip?.combined.summary).toEqual(wasmTrip?.combined.summary);

      evaluator.setStationImportance({
        [destStop.slug]: {isFeatured: true, serviceCount: 1},
        [origStop.slug]: {isFeatured: true, serviceCount: 2},
      });

      const wasmHub = evaluator.evaluateStationHub({
        code: origStop.code,
        slug: origStop.slug,
        name: origStop.name,
        location: `${origStop.name} · ${feedId}`,
        city: origStop.name,
        citySlug: origStop.slug,
        shardEntries: [{feedId, stopIds: [origStop.id]}],
        transferUpgradeLimit: 8,
      });
      expect(wasmHub).not.toBeNull();
      expect(wasmHub?.sourceKind).toBe('gtfs');
      expect(wasmHub?.destinations.length).toBeGreaterThan(0);
      expect(wasmHub?.serviceLines?.length ?? 0).toBeGreaterThan(0);

      expect(evaluator.memoryByteLength()).toBeGreaterThan(0);
      evaluator.clearShards();
      expect(evaluator.hasShard(feedId)).toBe(false);
    });

    it('enforces byte-budgeted LRU shard eviction, MRU promotion, replace accounting, and dynamic shrinking', async () => {
      const wasmBytes = readFileSync(WASM_PATH);
      const smallCapnp = loadSyntheticShard();
      const evaluator = await WasmShardEvaluator.fromBytes(
        new Uint8Array(wasmBytes),
      );

      expect(evaluator.shardCacheLen()).toBe(0);
      expect(evaluator.shardCacheBytes()).toBe(0);

      evaluator.loadShard('feed-a', smallCapnp);
      const oneBytes = evaluator.shardCacheBytes();
      expect(oneBytes).toBeGreaterThan(smallCapnp.byteLength);
      expect(evaluator.shardCacheLen()).toBe(1);

      // Budget for exactly 2 copies of the fixture shard (+ small slack)
      const twoBudget = oneBytes * 2 + 64;
      expect(evaluator.setShardCacheMaxBytes(twoBudget)).toBe(oneBytes);

      evaluator.loadShard('feed-b', smallCapnp);
      expect(evaluator.shardCacheLen()).toBe(2);
      expect(evaluator.shardCacheBytes()).toBe(oneBytes * 2);

      // Promote feed-a to MRU so feed-b is evicted when feed-c is inserted
      expect(evaluator.hasShard('feed-a')).toBe(true);
      evaluator.loadShard('feed-c', smallCapnp);
      expect(evaluator.shardCacheLen()).toBe(2);
      expect(evaluator.shardCacheBytes()).toBe(oneBytes * 2);
      expect(evaluator.hasShard('feed-a')).toBe(true);
      expect(evaluator.hasShard('feed-c')).toBe(true);
      expect(evaluator.hasShard('feed-b')).toBe(false);

      // Replace existing key without double-counting cached bytes
      evaluator.loadShard('feed-c', smallCapnp);
      expect(evaluator.shardCacheLen()).toBe(2);
      expect(evaluator.shardCacheBytes()).toBe(oneBytes * 2);

      // Promote feed-a, then dynamically shrink to fit only 1 shard -> evicts feed-c
      expect(evaluator.hasShard('feed-a')).toBe(true);
      const afterShrink = evaluator.setShardCacheMaxBytes(oneBytes + 16);
      expect(afterShrink).toBe(oneBytes);
      expect(evaluator.shardCacheLen()).toBe(1);
      expect(evaluator.hasShard('feed-a')).toBe(true);
      expect(evaluator.hasShard('feed-c')).toBe(false);

      evaluator.clearShards();
      expect(evaluator.shardCacheLen()).toBe(0);
      expect(evaluator.shardCacheBytes()).toBe(0);
    });

    it.skipIf(!IS_LIVE_MODE)(
      'loads regional CapnProto transfer graphs and evaluates multi-hop corridors under 250ms',
      async () => {
        const v1Dir = join(REPO_ROOT, 'public', 'data', 'v1');
        const transfersDir = join(v1Dir, 'transfers');
        const indexPath = join(v1Dir, 'index.json');
        if (!existsSync(transfersDir) || !existsSync(indexPath)) {
          return;
        }

        const wasmBytes = readFileSync(WASM_PATH);
        const evaluator = await WasmShardEvaluator.fromBytes(
          new Uint8Array(wasmBytes),
        );
        const regionsToLoad = ['bay-area', 'chicago', 'cross-region'];
        for (const region of regionsToLoad) {
          const regionPath = join(transfersDir, `${region}.capnp.bin`);
          if (!existsSync(regionPath)) {
            return;
          }
          expect(evaluator.hasTransferGraphRegion(region)).toBe(false);
          evaluator.loadTransferGraphRegion(
            region,
            new Uint8Array(readFileSync(regionPath)),
          );
          expect(evaluator.hasTransferGraphRegion(region)).toBe(true);
        }

        const feedsToLoad = ['caltrain', 'bart', 'amtrak', 'metra', 'cta'];
        const loadedFeeds: string[] = [];
        for (const fid of feedsToLoad) {
          const shardPath = join(v1Dir, 'feeds', `${fid}.schedule.capnp.bin`);
          if (existsSync(shardPath)) {
            evaluator.loadShard(fid, new Uint8Array(readFileSync(shardPath)));
            loadedFeeds.push(fid);
          }
        }

        const {resolveStationInIndex} =
          await import('../src/data/edge-aliases.js');
        const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
        const loadedSet = new Set(loadedFeeds);

        const runCorridor = (
          originAlias: string,
          destAlias: string,
          transferRegions: string[],
        ) => {
          const orig = resolveStationInIndex(index, originAlias);
          const dest = resolveStationInIndex(index, destAlias);
          expect(orig).toBeDefined();
          expect(dest).toBeDefined();
          if (!orig?.feedStops || !dest?.feedStops) {
            throw new Error(
              `Missing feedStops for ${originAlias} -> ${destAlias}`,
            );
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
            transferRegions,
          });
          const elapsedMs = performance.now() - t0;
          expect(elapsedMs).toBeLessThan(250 * CI_TIMING_SCALE);
          return snap;
        };

        // Single-region Bay Area corridor uses ONLY bay-area regional transfer graph
        const sfo = runCorridor('ussjc-snv', 'ussfo-sfo', ['bay-area']);
        expect(sfo).not.toBeNull();
        expect(
          sfo?.transferSummary?.representativeLegs.length,
        ).toBeGreaterThanOrEqual(2);

        // Single-region Chicago corridor uses ONLY chicago regional transfer graph
        const ord = runCorridor('uschi-cus', 'uschi-ord', ['chicago']);
        expect(ord).not.toBeNull();
        expect(
          ord?.transferSummary?.representativeLegs.length,
        ).toBeGreaterThanOrEqual(1);

        // Multi-region corridor combines bay-area + chicago + cross-region zero-clone
        const jol = runCorridor('ussjc-snv', 'uschi-jol', [
          'bay-area',
          'chicago',
          'cross-region',
        ]);
        expect(jol).not.toBeNull();
        expect(jol?.tier).toBe('Long-Distance');
        expect(jol?.transferSummary?.spansMultipleDays).toBe(true);
        expect(
          jol?.transferSummary?.representativeLegs.length,
        ).toBeGreaterThanOrEqual(4);

        // Under ADR 0013, Amtrak allows reserved-intercity transfers with minGuaranteedConnMin: 60.
        const gnb = runCorridor('ussjc-snv', 'usamr-gnb', [
          'bay-area',
          'cross-region',
        ]);
        expect(gnb).not.toBeNull();
        expect(gnb?.combined.summary.weekdayGrade).toBe('F');
        expect(gnb?.directOnlySummary.weekdayGrade).toBe('—');
        expect(gnb?.transferSummary?.typicalTransfers).toBeGreaterThanOrEqual(
          1,
        );
        expect(gnb?.transferSummary?.spansMultipleDays).toBe(true);
      },
    );
  },
);
