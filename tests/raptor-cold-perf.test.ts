import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it, vi} from 'vitest';

vi.mock('cloudflare:workers', () => ({env: {}}));

import type {SiteIndex} from '../src/core/types.js';
import {
  WasmShardEvaluator,
  normalizeStopIdList,
} from '../src/core/wasm-evaluator.js';
import {resolveStationInIndex} from '../src/data/edge-aliases.js';
import {selectTransferRegionsForFeeds} from '../src/data/edge-wasm-loader.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');
const V1_DIR = join(REPO_ROOT, 'public', 'data', 'v1');
const CI_TIMING_SCALE = process.env.CI ? 2.5 : 1;
const IS_LIVE_MODE = process.env.WAITGRADE_SNAPSHOT_MODE !== 'synthetic';

describe('Cold 4-feed RAPTOR performance & regional transfer region selection', () => {
  it('selects minimal regional transfer graphs without triggering 404s or loading cross-region on single-region trips', () => {
    const available = ['bay-area', 'chicago', 'cross-region', 'nyc', 'seattle'];
    const feedMeta = {
      caltrain: {region: 'bay-area'},
      bart: {region: 'bay-area'},
      muni: {region: 'bay-area'},
      amtrak: {region: 'national'},
      metra: {region: 'chicago'},
      cta: {region: 'chicago'},
      'empty-region-feed': {region: 'zero-edge-region'},
    };

    // Single-region Bay Area corridor: ONLY bay-area (never cross-region)
    expect(
      selectTransferRegionsForFeeds(
        ['caltrain', 'bart', 'muni'],
        feedMeta,
        available,
      ),
    ).toEqual(['bay-area']);

    // Multi-region corridor (Bay Area + Amtrak national + Chicago): includes cross-region, excludes unlisted national
    expect(
      selectTransferRegionsForFeeds(
        ['caltrain', 'bart', 'amtrak', 'metra'],
        feedMeta,
        available,
      ),
    ).toEqual(['bay-area', 'chicago', 'cross-region']);

    // National + single local region includes cross-region
    expect(
      selectTransferRegionsForFeeds(
        ['caltrain', 'amtrak'],
        feedMeta,
        available,
      ),
    ).toEqual(['bay-area', 'cross-region']);

    // Region with 0 transfer edges (not listed in meta.transferRegions) returns [] -> zero 404 fetches
    expect(
      selectTransferRegionsForFeeds(['empty-region-feed'], feedMeta, available),
    ).toEqual([]);

    // Legacy snapshot without transferRegions returns null -> fallback to transfers.capnp.bin
    expect(
      selectTransferRegionsForFeeds(['caltrain', 'bart'], feedMeta, undefined),
    ).toBeNull();
  });

  it.skipIf(!IS_LIVE_MODE)(
    'completes cold-isolate 4-feed multi-hop RAPTOR within budget on dense NYC, Bay Area, Chicago, and cross-country corridors',
    async () => {
      const indexPath = join(V1_DIR, 'index.json');
      const transfersDir = join(V1_DIR, 'transfers');
      if (!existsSync(indexPath) || !existsSync(transfersDir)) {
        return;
      }

      const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
      const wasmBytes = new Uint8Array(readFileSync(WASM_PATH));

      const corridors: Array<{
        label: string;
        originAlias: string;
        destAlias: string;
        feeds: string[];
        transferRegions: string[];
        expectedMinLegs: number;
        maxColdTotalMs: number;
      }> = [
        {
          label: 'ussjc-snv -> uschi-jol (4-feed cross-country)',
          originAlias: 'ussjc-snv',
          destAlias: 'uschi-jol',
          feeds: ['caltrain', 'bart', 'amtrak', 'metra'],
          transferRegions: ['bay-area', 'chicago', 'cross-region'],
          expectedMinLegs: 4,
          maxColdTotalMs: 250,
        },
        {
          label: 'Bay Area 4-feed (Caltrain + BART + Muni + AC Transit)',
          originAlias: 'ussjc-snv',
          destAlias: 'gmkektdxf169ke00fk1h5zp3p8',
          feeds: ['caltrain', 'bart', 'muni', 'ac-transit-brt'],
          transferRegions: ['bay-area'],
          expectedMinLegs: 2,
          maxColdTotalMs: 200,
        },
        {
          label: 'Chicago 4-feed (CTA + Metra + Pace Pulse + South Shore)',
          originAlias: 'uschi-cus',
          destAlias: 'uschi-ord',
          feeds: ['cta', 'metra', 'pace-pulse', 'south-shore'],
          transferRegions: ['chicago'],
          expectedMinLegs: 2,
          maxColdTotalMs: 250,
        },
        {
          label: 'NYC 4-heaviest (MNR + MTA Subway + LIRR + NJT Rail)',
          originAlias: 'k3bvwgy1ns1y7ed1z6y53t44a0',
          destAlias: '0x89ata2q10y1fsqdy49htkg0g',
          feeds: ['mnr', 'mta-subway', 'lirr', 'njt-rail'],
          transferRegions: ['nyc'],
          expectedMinLegs: 2,
          maxColdTotalMs: 300,
        },
        {
          label: 'NYC Subway -> LIRR (14 St-Union Sq -> Babylon, 4-feed)',
          originAlias: 'v68v8fb7m57dd0vbbqeyhc0w3w',
          destAlias: 'k324hyseh14abf1pehd2y7ngcc',
          feeds: ['mta-subway', 'lirr', 'mnr', 'njt-rail'],
          transferRegions: ['nyc'],
          expectedMinLegs: 2,
          maxColdTotalMs: 400,
        },
      ];

      for (const c of corridors) {
        const orig = resolveStationInIndex(index, c.originAlias);
        const dest = resolveStationInIndex(index, c.destAlias);
        if (!orig?.feedStops || !dest?.feedStops) {
          continue;
        }
        const missingAsset =
          c.feeds.some(
            (f) =>
              !existsSync(join(V1_DIR, 'feeds', `${f}.schedule.capnp.bin`)),
          ) ||
          c.transferRegions.some(
            (r) => !existsSync(join(transfersDir, `${r}.capnp.bin`)),
          );
        if (missingAsset) {
          continue;
        }

        // Fresh cold WASM isolate per corridor
        const evaluator = await WasmShardEvaluator.fromBytes(wasmBytes);
        const t0 = performance.now();
        for (const r of c.transferRegions) {
          evaluator.loadTransferGraphRegion(
            r,
            new Uint8Array(readFileSync(join(transfersDir, `${r}.capnp.bin`))),
          );
        }
        for (const f of c.feeds) {
          evaluator.loadShard(
            f,
            new Uint8Array(
              readFileSync(join(V1_DIR, 'feeds', `${f}.schedule.capnp.bin`)),
            ),
          );
        }
        const feedSet = new Set(c.feeds);
        const snap = evaluator.evaluateMultihopTrip({
          originCode: orig.code,
          originSlug: orig.slug,
          originName: orig.name,
          originFeedStops: Object.entries(orig.feedStops)
            .filter(([fid]) => feedSet.has(fid))
            .map(([feedId, val]) => ({
              feedId,
              stopIds: normalizeStopIdList(val),
            })),
          destCode: dest.code,
          destSlug: dest.slug,
          destName: dest.name,
          destFeedStops: Object.entries(dest.feedStops)
            .filter(([fid]) => feedSet.has(fid))
            .map(([feedId, val]) => ({
              feedId,
              stopIds: normalizeStopIdList(val),
            })),
          feedIds: c.feeds,
          transferRegions: c.transferRegions,
        });
        const elapsedMs = performance.now() - t0;

        expect(snap, c.label).not.toBeNull();
        expect(
          snap?.transferSummary?.representativeLegs.length ?? 0,
          c.label,
        ).toBeGreaterThanOrEqual(c.expectedMinLegs);
        expect(elapsedMs, c.label).toBeLessThan(
          c.maxColdTotalMs * CI_TIMING_SCALE,
        );
        expect(evaluator.shardCacheLen(), c.label).toBe(c.feeds.length);
        expect(evaluator.shardCacheBytes(), c.label).toBeGreaterThan(0);
      }
    },
  );

  it.skipIf(!IS_LIVE_MODE)(
    'benchmarks cold and warm evaluateStationHub and evaluateTrip latency when compiled shards exist',
    async () => {
      const indexPath = join(V1_DIR, 'index.json');
      const caltrainShard = join(
        V1_DIR,
        'feeds',
        'caltrain.schedule.capnp.bin',
      );
      if (!existsSync(indexPath) || !existsSync(caltrainShard)) {
        return;
      }

      const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;
      const orig = resolveStationInIndex(index, 'ussfo-mlbr');
      const dest = resolveStationInIndex(index, 'ussjc-pao');
      if (!orig?.feedStops || !dest?.feedStops) {
        return;
      }
      const shardIds = Object.keys(orig.feedStops);
      if (
        shardIds.some(
          (f) => !existsSync(join(V1_DIR, 'feeds', `${f}.schedule.capnp.bin`)),
        )
      ) {
        return;
      }

      const wasmBytes = new Uint8Array(readFileSync(WASM_PATH));
      const evaluator = await WasmShardEvaluator.fromBytes(wasmBytes);

      const tStationCold0 = performance.now();
      for (const f of shardIds) {
        evaluator.loadShard(
          f,
          new Uint8Array(
            readFileSync(join(V1_DIR, 'feeds', `${f}.schedule.capnp.bin`)),
          ),
        );
      }
      const hubCold = evaluator.evaluateStationHub({
        code: orig.code,
        slug: orig.slug,
        name: orig.name,
        location: orig.location,
        city: orig.city,
        citySlug: orig.citySlug,
        shardEntries: shardIds.map((fid) => ({
          feedId: fid,
          stopIds: normalizeStopIdList(orig.feedStops?.[fid] ?? []),
        })),
        transferUpgradeLimit: 40,
      });
      const stationColdMs = performance.now() - tStationCold0;

      const tStationWarm0 = performance.now();
      const hubWarm = evaluator.evaluateStationHub({
        code: orig.code,
        slug: orig.slug,
        name: orig.name,
        location: orig.location,
        city: orig.city,
        citySlug: orig.citySlug,
        shardEntries: shardIds.map((fid) => ({
          feedId: fid,
          stopIds: normalizeStopIdList(orig.feedStops?.[fid] ?? []),
        })),
        transferUpgradeLimit: 40,
      });
      const stationWarmMs = performance.now() - tStationWarm0;

      expect(hubCold.destinations.length).toBeGreaterThan(0);
      expect(hubWarm.destinations.length).toBe(hubCold.destinations.length);
      expect(stationColdMs).toBeLessThan(350 * CI_TIMING_SCALE);
      expect(stationWarmMs).toBeLessThan(150 * CI_TIMING_SCALE);

      const sharedFeeds = Object.keys(orig.feedStops).filter((f) =>
        Boolean(dest.feedStops?.[f]),
      );
      if (sharedFeeds.length > 0) {
        const tripEvaluator = await WasmShardEvaluator.fromBytes(wasmBytes);
        const tTripCold0 = performance.now();
        for (const f of sharedFeeds) {
          tripEvaluator.loadShard(
            f,
            new Uint8Array(
              readFileSync(join(V1_DIR, 'feeds', `${f}.schedule.capnp.bin`)),
            ),
          );
        }
        const tripCold = tripEvaluator.evaluateTrip({
          originCode: orig.code,
          originSlug: orig.slug,
          originName: orig.name,
          destCode: dest.code,
          destSlug: dest.slug,
          destName: dest.name,
          shardEntries: sharedFeeds.map((fid) => ({
            feedId: fid,
            origStopIds: normalizeStopIdList(orig.feedStops?.[fid] ?? []),
            destStopIds: normalizeStopIdList(dest.feedStops?.[fid] ?? []),
          })),
        });
        const tripColdMs = performance.now() - tTripCold0;

        const tTripWarm0 = performance.now();
        const tripWarm = tripEvaluator.evaluateTrip({
          originCode: orig.code,
          originSlug: orig.slug,
          originName: orig.name,
          destCode: dest.code,
          destSlug: dest.slug,
          destName: dest.name,
          shardEntries: sharedFeeds.map((fid) => ({
            feedId: fid,
            origStopIds: normalizeStopIdList(orig.feedStops?.[fid] ?? []),
            destStopIds: normalizeStopIdList(dest.feedStops?.[fid] ?? []),
          })),
        });
        const tripWarmMs = performance.now() - tTripWarm0;

        expect(tripCold).not.toBeNull();
        expect(tripWarm).not.toBeNull();
        expect(tripColdMs).toBeLessThan(200 * CI_TIMING_SCALE);
        expect(tripWarmMs).toBeLessThan(80 * CI_TIMING_SCALE);
      }
    },
  );
});
