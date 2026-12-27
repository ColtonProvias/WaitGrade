import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {
  selectReachableFeeds,
  selectTransferRegionsForFeeds,
} from '../core/feed-routing.js';
import {
  isBetterTripCandidate,
  shouldBypassMultihop,
} from '../core/trip-selection.js';
import type {
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';
import {
  DEFAULT_TRANSFER_UPGRADE_LIMIT,
  WasmShardEvaluator,
  type WasmStationImportanceEntry,
  normalizeStopIdList,
} from '../core/wasm-evaluator.js';
import {resolveStationInIndex} from './edge-aliases.js';

/** Reusable local WASM evaluator bound to a compiled `public/data/v1` directory. */
export interface LocalWasmContext {
  evaluateTrip(
    index: SiteIndex,
    originSlug: string,
    destSlug: string,
  ): TripSnapshot | null;
  evaluateStationHub(
    index: SiteIndex,
    stationSlug: string,
  ): StationHubSnapshot | null;
}

const REPO_WASM_PATH = join(
  process.cwd(),
  'src',
  'core',
  'wasm',
  'waitgrade_wasm.wasm',
);
const DEFAULT_WASM_PATH = existsSync(REPO_WASM_PATH)
  ? REPO_WASM_PATH
  : resolve(import.meta.dirname, '..', 'core', 'wasm', 'waitgrade_wasm.wasm');

function readJsonWithWarn<T>(filePath: string): T | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T;
  } catch (err) {
    console.warn(
      `[local-wasm] failed to parse ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

function listTransferRegions(dataDir: string): string[] | undefined {
  const meta = readJsonWithWarn<{transferRegions?: unknown}>(
    join(dataDir, 'meta.json'),
  );
  if (Array.isArray(meta?.transferRegions)) {
    return meta.transferRegions.filter(
      (r): r is string => typeof r === 'string' && r.trim().length > 0,
    );
  }
  const transfersDir = join(dataDir, 'transfers');
  if (!existsSync(transfersDir)) {
    return undefined;
  }
  return readdirSync(transfersDir)
    .filter((f) => f.endsWith('.capnp.bin'))
    .map((f) => f.slice(0, -'.capnp.bin'.length))
    .sort();
}

function loadStationImportance(
  dataDir: string,
): Record<string, WasmStationImportanceEntry> {
  const sidecar = readJsonWithWarn<{
    stations?: Record<string, WasmStationImportanceEntry>;
  }>(join(dataDir, 'station-importance.json'));
  if (sidecar?.stations && typeof sidecar.stations === 'object') {
    return sidecar.stations;
  }
  const meta = readJsonWithWarn<{
    stationImportance?: Record<string, WasmStationImportanceEntry>;
  }>(join(dataDir, 'meta.json'));
  if (meta?.stationImportance && typeof meta.stationImportance === 'object') {
    return meta.stationImportance;
  }
  return {};
}

/**
 * Creates a Node/build-time WASM evaluation context over `<dataDir>/feeds/*.schedule.capnp.bin`
 * and `<dataDir>/transfers/*.capnp.bin` with in-memory shard/transfer-graph caching and parity
 * with `src/data/edge.ts` (shared-feed direct + multihop RAPTOR fallback + station importance).
 */
export async function createLocalWasmContext(
  dataDir: string,
): Promise<LocalWasmContext> {
  const absDir = resolve(dataDir);
  const wasmBytes = new Uint8Array(readFileSync(DEFAULT_WASM_PATH));
  const evaluator = await WasmShardEvaluator.fromBytes(wasmBytes);
  // Build-time callers iterate across many feeds; keep a generous LRU budget.
  evaluator.setShardCacheMaxBytes(256 * 1024 * 1024);

  const availableTransferRegions = listTransferRegions(absDir);
  const missingShards = new Set<string>();
  const missingRegions = new Set<string>();
  let legacyGraphMissing = false;
  let importanceSynced = false;

  const ensureImportance = (): void => {
    if (importanceSynced) {
      return;
    }
    evaluator.setStationImportance(loadStationImportance(absDir));
    importanceSynced = true;
  };

  const ensureShard = (feedId: string): boolean => {
    const clean = feedId.trim().toLowerCase();
    if (evaluator.hasShard(clean)) {
      return true;
    }
    if (missingShards.has(clean)) {
      return false;
    }
    const shardPath = join(absDir, 'feeds', `${clean}.schedule.capnp.bin`);
    if (!existsSync(shardPath)) {
      missingShards.add(clean);
      return false;
    }
    evaluator.loadShard(clean, new Uint8Array(readFileSync(shardPath)));
    return true;
  };

  const ensureTransferGraph = (): boolean => {
    if (evaluator.hasTransferGraph()) {
      return true;
    }
    if (legacyGraphMissing) {
      return false;
    }
    const path = join(absDir, 'transfers.capnp.bin');
    if (!existsSync(path)) {
      legacyGraphMissing = true;
      return false;
    }
    evaluator.loadTransferGraph(new Uint8Array(readFileSync(path)));
    return true;
  };

  const ensureTransferRegion = (region: string): boolean => {
    const clean = region.trim().toLowerCase();
    if (evaluator.hasTransferGraphRegion(clean)) {
      return true;
    }
    if (missingRegions.has(clean)) {
      return false;
    }
    const path = join(absDir, 'transfers', `${clean}.capnp.bin`);
    if (!existsSync(path)) {
      missingRegions.add(clean);
      return false;
    }
    evaluator.loadTransferGraphRegion(
      clean,
      new Uint8Array(readFileSync(path)),
    );
    return true;
  };

  const evaluateMultihop = (
    index: SiteIndex,
    origSt: SiteIndex['stations'][number],
    destSt: SiteIndex['stations'][number],
  ): TripSnapshot | null => {
    if (!origSt.feedStops || !destSt.feedStops) {
      return null;
    }
    const origFeedStopsMap = origSt.feedStops;
    const destFeedStopsMap = destSt.feedStops;
    const origFeedKeys = Object.keys(origFeedStopsMap);
    const destFeedKeys = Object.keys(destFeedStopsMap);
    const neededFeeds = selectReachableFeeds(
      origFeedKeys,
      destFeedKeys,
      index.feedGraph,
      undefined,
      index.feedMeta,
      0,
    );
    if (neededFeeds.length === 0) {
      return null;
    }

    const runWithFeeds = (feeds: readonly string[]): TripSnapshot | null => {
      const regionKeys = selectTransferRegionsForFeeds(
        feeds,
        index.feedMeta,
        availableTransferRegions,
      );
      const graphsReady =
        regionKeys === null
          ? ensureTransferGraph()
          : regionKeys.every(ensureTransferRegion);
      if (!graphsReady) {
        return null;
      }
      const residentFeeds = feeds.filter(ensureShard);
      if (residentFeeds.length === 0) {
        return null;
      }
      const loadedSet = new Set(residentFeeds);
      const originFeedStops = Object.entries(origFeedStopsMap)
        .filter(([f]) => loadedSet.has(f))
        .map(([feedId, val]) => ({
          feedId,
          stopIds: normalizeStopIdList(val),
        }));
      const destFeedStops = Object.entries(destFeedStopsMap)
        .filter(([f]) => loadedSet.has(f))
        .map(([feedId, val]) => ({
          feedId,
          stopIds: normalizeStopIdList(val),
        }));
      if (originFeedStops.length === 0 || destFeedStops.length === 0) {
        return null;
      }
      return evaluator.evaluateMultihopTrip({
        originCode: origSt.code,
        originSlug: origSt.slug,
        originName: origSt.name,
        originFeedStops,
        destCode: destSt.code,
        destSlug: destSt.slug,
        destName: destSt.name,
        destFeedStops,
        feedIds: residentFeeds,
        ...(regionKeys === null ? {} : {transferRegions: regionKeys}),
      });
    };

    const direct = runWithFeeds(neededFeeds);
    if (direct) {
      return direct;
    }
    const expandedFeeds = selectReachableFeeds(
      origFeedKeys,
      destFeedKeys,
      index.feedGraph,
      undefined,
      index.feedMeta,
      1,
    );
    const sameFeedSet =
      expandedFeeds.length === neededFeeds.length &&
      expandedFeeds.every((f, idx) => f === neededFeeds[idx]);
    if (expandedFeeds.length === 0 || sameFeedSet) {
      return null;
    }
    return runWithFeeds(expandedFeeds);
  };

  return {
    evaluateTrip: (
      index: SiteIndex,
      originSlug: string,
      destSlug: string,
    ): TripSnapshot | null => {
      const origSt = resolveStationInIndex(index, originSlug);
      const destSt = resolveStationInIndex(index, destSlug);
      const origKey = origSt?.slug ?? originSlug.trim().toLowerCase();
      const destKey = destSt?.slug ?? destSlug.trim().toLowerCase();
      if (!origKey || !destKey || origKey === destKey) {
        return null;
      }
      if (!origSt?.feedStops || !destSt?.feedStops) {
        if (process.env.WAITGRADE_FIXTURE_SNAPSHOTS === '1') {
          return readJsonWithWarn<TripSnapshot>(
            join(absDir, 'trips', `${origKey}__${destKey}.json`),
          );
        }
        return null;
      }

      const sharedPairs: Array<{
        feedId: string;
        origStopId: string | readonly string[];
        destStopId: string | readonly string[];
      }> = [];
      for (const [feedId, origStopId] of Object.entries(origSt.feedStops)) {
        const destStopId = destSt.feedStops[feedId];
        if (destStopId) {
          sharedPairs.push({feedId, origStopId, destStopId});
        }
      }

      let sharedResult: TripSnapshot | null = null;
      if (
        sharedPairs.length > 0 &&
        sharedPairs.every((p) => ensureShard(p.feedId))
      ) {
        sharedResult = evaluator.evaluateTrip({
          originCode: origSt.code,
          originSlug: origSt.slug,
          originName: origSt.name,
          destCode: destSt.code,
          destSlug: destSt.slug,
          destName: destSt.name,
          shardEntries: sharedPairs.map((p) => ({
            feedId: p.feedId,
            origStopIds: normalizeStopIdList(p.origStopId),
            destStopIds: normalizeStopIdList(p.destStopId),
          })),
        });
      }

      if (sharedResult && shouldBypassMultihop(sharedResult)) {
        return sharedResult;
      }

      const multihop = evaluateMultihop(index, origSt, destSt);
      if (!sharedResult) {
        return multihop;
      }
      if (multihop && isBetterTripCandidate(multihop, sharedResult)) {
        return multihop;
      }
      return sharedResult;
    },

    evaluateStationHub: (
      index: SiteIndex,
      stationSlug: string,
    ): StationHubSnapshot | null => {
      const st = resolveStationInIndex(index, stationSlug);
      if (!st?.feedStops) {
        return null;
      }
      const feedStops = st.feedStops;
      const feedIds = Object.keys(feedStops);
      if (feedIds.length === 0 || !feedIds.every(ensureShard)) {
        return null;
      }
      ensureImportance();
      return evaluator.evaluateStationHub({
        code: st.code,
        slug: st.slug,
        name: st.name,
        location: st.location,
        city: st.city,
        citySlug: st.citySlug,
        shardEntries: feedIds.map((fid) => ({
          feedId: fid,
          stopIds: normalizeStopIdList(feedStops[fid]),
        })),
        transferUpgradeLimit: DEFAULT_TRANSFER_UPGRADE_LIMIT,
      });
    },
  };
}
