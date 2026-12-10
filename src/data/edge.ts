import {
  computeBestByTier,
  displayGradeRank,
  pickBestGradeRow,
} from '../core/tiers.js';
import {
  DEFAULT_TRANSFER_UPGRADE_LIMIT,
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../core/schedule-shard.js';
import type {
  FeedScheduleShard,
  ServiceTierEvaluation,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';
import {
  WasmShardEvaluator,
  type WasmStationImportanceEntry,
  normalizeStopIdList,
} from '../core/wasm-evaluator.js';
import waitgradeWasmModule from '../core/wasm/waitgrade_wasm.wasm';
import {inferFeedIdFromName} from '../design-system/service-lines.js';
import {resolveAgencyOdAlias, resolveStationInIndex} from './edge-aliases.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
import {
  ISOLATE_TTL_MS,
  loadEdgeBytes,
  loadEdgeIndex,
  loadEdgeIndexWithMeta,
  loadEdgeJson,
  loadEdgeShard,
} from './edge-storage.js';

export {
  applyEdgePageHeaders,
  cachedEdgeResponse,
  cachedJsonResponse,
  cachedPngResponse,
  cachedSvgResponse,
  computeBytesEtag,
  computeEtag,
  corsPreflightResponse,
  isValidSlug,
  logEdgeEvent,
  matchesIfNoneMatch,
  missingBadgeResponse,
  safeDecodeParam,
  canonicalRedirectResponse,
  unavailableBadgeResponse,
  uncachedJsonResponse,
} from './edge-http.js';
export {
  type EdgeFeedState,
  type EdgeFeedStateEntry,
  loadEdgeBytes,
  loadEdgeFeedState,
  loadEdgeIndex,
  loadEdgeJson,
  loadEdgeShard,
} from './edge-storage.js';
export {resolveAgencyOdAlias, resolveStationInIndex} from './edge-aliases.js';

let wasmEvaluatorPromise: Promise<WasmShardEvaluator> | null = null;
const inFlightWasmShards = new Map<string, Promise<boolean>>();
let inFlightWasmTransferGraph: Promise<boolean> | null = null;
const wasmShardExpiry = new Map<string, number>();
let wasmTransferGraphExpiry = 0;
let wasmImportanceSyncedAt = 0;

async function getWasmEvaluator(): Promise<WasmShardEvaluator | null> {
  if (!wasmEvaluatorPromise) {
    wasmEvaluatorPromise = WasmShardEvaluator.fromModule(
      waitgradeWasmModule,
    ).catch((err: unknown) => {
      wasmEvaluatorPromise = null;
      wasmImportanceSyncedAt = 0;
      logEdgeEvent('wasm_init_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    });
  }
  try {
    return await wasmEvaluatorPromise;
  } catch {
    return null;
  }
}

async function ensureWasmShardLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  feedId: string,
): Promise<boolean> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return false;
  }
  const now = Date.now();
  const exp = wasmShardExpiry.get(clean) ?? 0;
  if (evaluator.hasShard(clean) && exp > now) {
    return true;
  }
  const pending = inFlightWasmShards.get(clean);
  if (pending) {
    return pending;
  }
  const promise = (async () => {
    try {
      const bytes = await loadEdgeBytes(
        request,
        `feeds/${clean}.schedule.capnp.bin`,
      );
      if (!bytes) {
        return false;
      }
      evaluator.loadShard(clean, bytes);
      wasmShardExpiry.set(clean, Date.now() + ISOLATE_TTL_MS);
      return true;
    } catch (err) {
      logEdgeEvent('wasm_shard_load_error', {
        feedId: clean,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  })().finally(() => {
    if (inFlightWasmShards.get(clean) === promise) {
      inFlightWasmShards.delete(clean);
    }
  });
  inFlightWasmShards.set(clean, promise);
  return promise;
}

/**
 * Ensures all `feedIds` are simultaneously resident in the WASM LRU cache right before synchronous
 * evaluation, re-loading sequentially if a concurrent request evicted an entry mid-`Promise.all`.
 */
async function ensureAllWasmShardsLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  feedIds: readonly string[],
): Promise<boolean> {
  const unique = Array.from(
    new Set(feedIds.map((f) => f.trim().toLowerCase()).filter(isValidSlug)),
  );
  if (unique.length === 0) {
    return true;
  }
  for (let pass = 0; pass < 3; pass++) {
    const missing = unique.filter((fid) => !evaluator.hasShard(fid));
    if (missing.length === 0) {
      return true;
    }
    const results =
      pass === 0
        ? await Promise.all(
            missing.map((fid) =>
              ensureWasmShardLoaded(request, evaluator, fid),
            ),
          )
        : await (async () => {
            const seq: boolean[] = [];
            for (const fid of missing) {
              seq.push(await ensureWasmShardLoaded(request, evaluator, fid));
            }
            return seq;
          })();
    if (results.some((ok) => !ok)) {
      return false;
    }
    if (unique.every((fid) => evaluator.hasShard(fid))) {
      return true;
    }
  }
  return unique.every((fid) => evaluator.hasShard(fid));
}

async function ensureWasmTransferGraphLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
): Promise<boolean> {
  const now = Date.now();
  if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > now) {
    return true;
  }
  if (inFlightWasmTransferGraph) {
    return inFlightWasmTransferGraph;
  }
  const promise = (async () => {
    try {
      const bytes = await loadEdgeBytes(request, 'transfers.capnp.bin');
      if (!bytes) {
        return false;
      }
      evaluator.loadTransferGraph(bytes);
      wasmTransferGraphExpiry = Date.now() + ISOLATE_TTL_MS;
      return true;
    } catch (err) {
      logEdgeEvent('wasm_transfer_graph_load_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  })().finally(() => {
    if (inFlightWasmTransferGraph === promise) {
      inFlightWasmTransferGraph = null;
    }
  });
  inFlightWasmTransferGraph = promise;
  return promise;
}

/**
 * Selects up to `maxFeeds` feed IDs along shortest cross-feed graph paths connecting
 * `origFeeds` and `destFeeds`, returning them sorted alphabetically (or `[]` when unreachable).
 * Excludes `amtrak` from local-transit paths unless both endpoints directly include `amtrak` or
 * no non-Amtrak path exists and at least one endpoint serves `amtrak`.
 */
export function selectReachableFeeds(
  origFeeds: readonly string[],
  destFeeds: readonly string[],
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxFeeds = 12,
  feedMeta?: Readonly<Record<string, {stopCount?: number; tripCount?: number}>>,
): string[] {
  if (!feedGraph || origFeeds.length === 0 || destFeeds.length === 0) {
    return [];
  }

  const feedWeight = (fid: string): number => {
    const meta = feedMeta?.[fid];
    return (meta?.tripCount ?? 0) + (meta?.stopCount ?? 0);
  };

  const computeReach = (allowAmtrak: boolean): string[] | null => {
    const orig = allowAmtrak
      ? origFeeds
      : origFeeds.filter((f) => f !== 'amtrak');
    const dest = allowAmtrak
      ? destFeeds
      : destFeeds.filter((f) => f !== 'amtrak');
    if (orig.length === 0 || dest.length === 0) {
      return null;
    }

    const adj = new Map<string, Set<string>>();
    const ensureNode = (k: string) => {
      let s = adj.get(k);
      if (!s) {
        s = new Set<string>();
        adj.set(k, s);
      }
      return s;
    };
    for (const [k, nbrs] of Object.entries(feedGraph)) {
      if (!allowAmtrak && k === 'amtrak') {
        continue;
      }
      const ks = ensureNode(k);
      for (const n of nbrs) {
        if (!allowAmtrak && n === 'amtrak') {
          continue;
        }
        ks.add(n);
        ensureNode(n).add(k);
      }
    }

    const bfs = (starts: readonly string[]) => {
      const dist = new Map<string, number>();
      const q: string[] = [];
      for (const f of starts) {
        if (!dist.has(f)) {
          dist.set(f, 0);
          q.push(f);
        }
      }
      for (let i = 0; i < q.length; i++) {
        const cur = q[i];
        const d = dist.get(cur) ?? 0;
        for (const nxt of adj.get(cur) ?? []) {
          if (!dist.has(nxt)) {
            dist.set(nxt, d + 1);
            q.push(nxt);
          }
        }
      }
      return dist;
    };

    const distO = bfs(orig);
    const distD = bfs(dest);
    let minSum = Number.POSITIVE_INFINITY;
    for (const [f, doVal] of distO.entries()) {
      const ddVal = distD.get(f);
      if (ddVal !== undefined && doVal + ddVal < minSum) {
        minSum = doVal + ddVal;
      }
    }
    if (!Number.isFinite(minSum)) {
      return null;
    }

    const picked = new Set<string>();
    for (const f of orig) {
      picked.add(f);
    }
    for (const f of dest) {
      picked.add(f);
    }

    const ranked: Array<{fid: string; sum: number}> = [];
    for (const f of adj.keys()) {
      const sum = (distO.get(f) ?? 999) + (distD.get(f) ?? 999);
      if (sum <= minSum) {
        ranked.push({fid: f, sum});
      }
    }
    ranked.sort(
      (a, b) =>
        a.sum - b.sum ||
        feedWeight(b.fid) - feedWeight(a.fid) ||
        a.fid.localeCompare(b.fid),
    );
    for (const {fid} of ranked) {
      if (picked.size >= maxFeeds) {
        break;
      }
      picked.add(fid);
    }
    return Array.from(picked).sort();
  };

  const origHasAmtrak = origFeeds.includes('amtrak');
  const destHasAmtrak = destFeeds.includes('amtrak');
  if (origHasAmtrak && destHasAmtrak) {
    return computeReach(true) ?? [];
  }

  const localPath = computeReach(false);
  if (localPath) {
    return localPath;
  }

  if (origHasAmtrak || destHasAmtrak) {
    return computeReach(true) ?? [];
  }

  return [];
}

function syncWasmStationImportance(
  evaluator: WasmShardEvaluator,
  index: SiteIndex,
  indexLoadedAt: number,
): void {
  if (wasmImportanceSyncedAt === indexLoadedAt) {
    return;
  }
  const importanceMap: Record<string, WasmStationImportanceEntry> = {};
  for (const s of index.stations) {
    importanceMap[s.slug] = {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    };
  }
  evaluator.setStationImportance(importanceMap);
  wasmImportanceSyncedAt = indexLoadedAt;
}

const featuredTripKeyCache = new WeakMap<SiteIndex, Set<string>>();

function getFeaturedTripKeys(index: SiteIndex): Set<string> {
  let cached = featuredTripKeyCache.get(index);
  if (!cached) {
    cached = new Set<string>();
    for (const ft of index.featuredTrips) {
      cached.add(`${ft.originSlug}__${ft.destSlug}`);
      if (ft.tripSlug) {
        cached.add(ft.tripSlug);
      }
    }
    featuredTripKeyCache.set(index, cached);
  }
  return cached;
}

function isBetterTripCandidate(
  candidate: TripSnapshot,
  incumbent: TripSnapshot,
): boolean {
  const c = candidate.combined.weekday;
  const i = incumbent.combined.weekday;
  const cRank = displayGradeRank(c.displayGrade);
  const iRank = displayGradeRank(i.displayGrade);
  if (cRank !== iRank) {
    return cRank < iRank;
  }
  const cEff = c.hEff ?? Number.POSITIVE_INFINITY;
  const iEff = i.hEff ?? Number.POSITIVE_INFINITY;
  if (cEff < iEff - 0.1) {
    return true;
  }
  if (Math.abs(cEff - iEff) <= 0.1 || (c.hEff === null && i.hEff === null)) {
    return c.countRaw > i.countRaw;
  }
  return false;
}

/**
 * Resolves a precompiled trip JSON snapshot (`trips/<orig>__<dest>.json`) or evaluates the pair
 * on demand using WASM shards (falling back to JS evaluation or multi-hop RAPTOR when needed).
 * Returns `null` for identical origin/destination, unresolved slugs, or unreachable pairs.
 */
export async function resolveOrEvaluateTripEdge(
  request: Request,
  originSlugRaw: string,
  destSlugRaw: string,
): Promise<TripSnapshot | null> {
  const originSlug = originSlugRaw.trim().toLowerCase();
  const destSlug = destSlugRaw.trim().toLowerCase();
  if (!originSlug || !destSlug || originSlug === destSlug) {
    return null;
  }

  const index = await loadEdgeIndex(request);
  if (!index) {
    return null;
  }

  const origSt = resolveStationInIndex(index, originSlug);
  const destSt = resolveStationInIndex(index, destSlug);
  if (!origSt || !destSt || origSt.slug === destSt.slug) {
    return null;
  }

  const canonicalKey = `${origSt.slug}__${destSt.slug}`;
  if (
    isValidSlug(origSt.slug) &&
    isValidSlug(destSt.slug) &&
    (getFeaturedTripKeys(index).has(canonicalKey) ||
      !origSt.feedStops ||
      !destSt.feedStops)
  ) {
    const pre = await loadEdgeJson<TripSnapshot>(
      request,
      `trips/${canonicalKey}.json`,
    );
    if (pre) {
      return pre;
    }
  }

  if (!origSt.feedStops || !destSt.feedStops) {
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
  let wasmEvaluated = false;
  if (sharedPairs.length > 0) {
    const evaluator = await getWasmEvaluator();
    if (evaluator) {
      const ready = await ensureAllWasmShardsLoaded(
        request,
        evaluator,
        sharedPairs.map((p) => p.feedId),
      );
      if (
        ready &&
        sharedPairs.every((p) =>
          evaluator.hasShard(p.feedId.trim().toLowerCase()),
        )
      ) {
        try {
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
          wasmEvaluated = true;
        } catch (err) {
          logEdgeEvent('wasm_trip_eval_fallback', {
            originSlug: origSt.slug,
            destSlug: destSt.slug,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    if (!wasmEvaluated) {
      const shards = await Promise.all(
        sharedPairs.map((p) => loadEdgeShard(request, p.feedId)),
      );
      const shardEntries: Array<{
        shard: FeedScheduleShard;
        origStopId: string | readonly string[];
        destStopId: string | readonly string[];
      }> = [];
      for (let i = 0; i < sharedPairs.length; i++) {
        const shard = shards[i];
        if (shard) {
          shardEntries.push({
            shard,
            origStopId: sharedPairs[i].origStopId,
            destStopId: sharedPairs[i].destStopId,
          });
        }
      }
      if (shardEntries.length > 0) {
        sharedResult = evaluateTripAcrossShards({
          originCode: origSt.code,
          originSlug: origSt.slug,
          originName: origSt.name,
          destCode: destSt.code,
          destSlug: destSt.slug,
          destName: destSt.name,
          shardEntries,
        });
      }
    }
  }

  if (sharedResult && sharedResult.combined.weekday.countRaw > 4) {
    return sharedResult;
  }

  const multihop = await evaluateMultihopFromEdge(
    request,
    index,
    origSt,
    destSt,
  );
  if (!sharedResult) {
    return multihop;
  }
  if (multihop && isBetterTripCandidate(multihop, sharedResult)) {
    return multihop;
  }
  return sharedResult;
}

async function evaluateMultihopFromEdge(
  request: Request,
  index: SiteIndex,
  origSt: SiteIndex['stations'][number],
  destSt: SiteIndex['stations'][number],
): Promise<TripSnapshot | null> {
  if (!origSt.feedStops || !destSt.feedStops) {
    return null;
  }
  const origFeedKeys = Object.keys(origSt.feedStops);
  const destFeedKeys = Object.keys(destSt.feedStops);
  const neededFeeds = selectReachableFeeds(
    origFeedKeys,
    destFeedKeys,
    index.feedGraph,
    12,
    index.feedMeta,
  );
  if (neededFeeds.length === 0) {
    return null;
  }

  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }

  try {
    const [graphOk, allShardsOk] = await Promise.all([
      ensureWasmTransferGraphLoaded(request, evaluator),
      ensureAllWasmShardsLoaded(request, evaluator, neededFeeds),
    ]);
    if (!graphOk && !evaluator.hasTransferGraph()) {
      return null;
    }
    if (!allShardsOk) {
      const available = neededFeeds.filter((f) =>
        evaluator.hasShard(f.trim().toLowerCase()),
      );
      await ensureAllWasmShardsLoaded(request, evaluator, available);
    }
    const loadedFeeds = neededFeeds.filter((f) =>
      evaluator.hasShard(f.trim().toLowerCase()),
    );
    if (loadedFeeds.length === 0 || !evaluator.hasTransferGraph()) {
      return null;
    }
    const loadedSet = new Set(loadedFeeds);
    const originFeedStops = Object.entries(origSt.feedStops)
      .filter(([f]) => loadedSet.has(f))
      .map(([feedId, val]) => ({
        feedId,
        stopIds: normalizeStopIdList(val),
      }));
    const destFeedStops = Object.entries(destSt.feedStops)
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
      feedIds: loadedFeeds,
    });
  } catch (err) {
    logEdgeEvent('wasm_multihop_eval_error', {
      originSlug: origSt.slug,
      destSlug: destSt.slug,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Resolves a precompiled station hub JSON snapshot or synthesizes one on demand from
 * its participating feed shards (WASM fast path with TS fallback). Returns `null` if unknown.
 */
export async function resolveOrEvaluateStationEdge(
  request: Request,
  stationSlugRaw: string,
): Promise<StationHubSnapshot | null> {
  const stationSlug = stationSlugRaw.trim().toLowerCase();
  if (!stationSlug) {
    return null;
  }

  const indexEntry = await loadEdgeIndexWithMeta(request);
  if (!indexEntry) {
    return null;
  }
  const {value: index, loadedAt} = indexEntry;

  const st = resolveStationInIndex(index, stationSlug);
  if (!st) {
    return null;
  }

  if (isValidSlug(st.slug) && (st.isFeatured || !st.feedStops)) {
    const pre = await loadEdgeJson<StationHubSnapshot>(
      request,
      `stations/${st.slug}.json`,
    );
    if (pre) {
      return pre;
    }
  }

  if (!st.feedStops) {
    return null;
  }

  const feedStops = st.feedStops;
  const feedIds = Object.keys(feedStops);
  const evaluator = await getWasmEvaluator();
  if (evaluator) {
    const ready = await ensureAllWasmShardsLoaded(request, evaluator, feedIds);
    if (
      ready &&
      feedIds.length > 0 &&
      feedIds.every((fid) => evaluator.hasShard(fid.trim().toLowerCase()))
    ) {
      try {
        syncWasmStationImportance(evaluator, index, loadedAt);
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
      } catch (err) {
        logEdgeEvent('wasm_station_eval_fallback', {
          stationSlug: st.slug,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const shards = await Promise.all(
    feedIds.map((fid) => loadEdgeShard(request, fid)),
  );
  const shardEntries: Array<{
    shard: FeedScheduleShard;
    stopId: string | readonly string[];
  }> = [];
  for (let i = 0; i < feedIds.length; i++) {
    const shard = shards[i];
    if (shard) {
      shardEntries.push({shard, stopId: feedStops[feedIds[i]]});
    }
  }
  if (shardEntries.length === 0) {
    return null;
  }

  const stationImportance = new Map<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >();
  for (const s of index.stations) {
    stationImportance.set(s.slug, {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    });
  }

  return evaluateStationHubFromShards({
    code: st.code,
    slug: st.slug,
    name: st.name,
    location: st.location,
    city: st.city,
    citySlug: st.citySlug,
    shardEntries,
    stationImportance,
    transferUpgradeLimit: DEFAULT_TRANSFER_UPGRADE_LIMIT,
  });
}

function tripServesAgency(
  trip: TripSnapshot,
  agencyLow: string,
  index: SiteIndex | null,
): boolean {
  const operatorMatch =
    trip.operators.some(
      (op) =>
        op.toLowerCase() === agencyLow || inferFeedIdFromName(op) === agencyLow,
    ) || trip.tiers.some((t) => t.slug.toLowerCase() === agencyLow);
  if (!operatorMatch) {
    return false;
  }
  if (index) {
    const origSt = index.stations.find((s) => s.slug === trip.originSlug);
    const destSt = index.stations.find((s) => s.slug === trip.destSlug);
    if (origSt?.feedStops && destSt?.feedStops) {
      return Boolean(
        origSt.feedStops[agencyLow] && destSt.feedStops[agencyLow],
      );
    }
  }
  return true;
}

/**
 * Resolves an agency-scoped stop ID or alias OD pair to a `TripSnapshot`.
 * Prefers precompiled/index-resolved trips when the station pair serves `agency`,
 * falling back to direct single-feed shard lookup by GTFS stop ID or slug.
 */
export async function resolveOrEvaluateRawOdEdge(
  request: Request,
  agency: string,
  origRaw: string,
  destRaw: string,
): Promise<TripSnapshot | null> {
  const agencyLow = agency.trim().toLowerCase();
  if (!isValidSlug(agencyLow)) {
    return null;
  }

  const decodedOrig = origRaw.trim();
  const decodedDest = destRaw.trim();
  if (!decodedOrig || !decodedDest) {
    return null;
  }

  const {originSlug, destSlug} = resolveAgencyOdAlias(
    agencyLow,
    decodedOrig,
    decodedDest,
  );
  const bySlug = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (bySlug) {
    const index = await loadEdgeIndex(request);
    if (tripServesAgency(bySlug, agencyLow, index)) {
      return bySlug;
    }
  }

  const evaluator = await getWasmEvaluator();
  if (evaluator) {
    const loaded = await ensureWasmShardLoaded(request, evaluator, agencyLow);
    if (loaded && evaluator.hasShard(agencyLow)) {
      try {
        return evaluator.evaluateRawOd({
          feedId: agencyLow,
          origRaw: decodedOrig,
          destRaw: decodedDest,
        });
      } catch (err) {
        logEdgeEvent('wasm_raw_od_fallback', {
          agency: agencyLow,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const shard = await loadEdgeShard(request, agencyLow);
  if (!shard) {
    return null;
  }

  const oKey = decodedOrig.trim().toLowerCase();
  const dKey = decodedDest.trim().toLowerCase();
  const oStop = shard.stops.find(
    (s) => s.id.toLowerCase() === oKey || s.slug === oKey,
  );
  const dStop = shard.stops.find(
    (s) => s.id.toLowerCase() === dKey || s.slug === dKey,
  );
  if (!oStop || !dStop || oStop.id === dStop.id) {
    return null;
  }

  return evaluateTripAcrossShards({
    originSlug: oStop.slug,
    originName: oStop.name,
    destSlug: dStop.slug,
    destName: dStop.name,
    shardEntries: [{shard, origStopId: oStop.id, destStopId: dStop.id}],
  });
}

/**
 * Selects the requested service tier from a `TripSnapshot` (matching tier slug, tier name,
 * or operator name case-insensitively), returning `trip.combined` for `'combined'`/`'any'`/`'all'`
 * or empty params, and `null` when an explicit service filter matches no tier or operator.
 */
export function pickTierFromTrip(
  trip: TripSnapshot,
  serviceParam: string | null | undefined,
): ServiceTierEvaluation | null {
  const svc = (serviceParam ?? '').trim().toLowerCase();
  if (!svc || svc === 'combined' || svc === 'any' || svc === 'all') {
    return trip.combined;
  }
  const match = trip.tiers.find(
    (t) => t.slug.toLowerCase() === svc || t.name.toLowerCase() === svc,
  );
  if (match) {
    return match;
  }
  if (trip.operators.some((op) => op.toLowerCase() === svc)) {
    return trip.combined;
  }
  return null;
}

/**
 * Returns `true` when `serviceParam` is empty, `'all'`, or matches one of the station's
 * configured service slugs/names or destination operator slugs/names (case-insensitively).
 */
export function hasStationService(
  station: StationHubSnapshot,
  serviceParam?: string | null,
): boolean {
  const clean = (serviceParam ?? '').trim().toLowerCase();
  if (!clean || clean === 'all') {
    return true;
  }
  return (
    station.services.some(
      (s) => s.slug.toLowerCase() === clean || s.name.toLowerCase() === clean,
    ) ||
    station.destinations.some(
      (d) =>
        d.operatorSlug.toLowerCase() === clean ||
        d.operator.toLowerCase() === clean,
    )
  );
}

/**
 * Picks the headline weekday/weekend grades and operator label for a station hub badge.
 * Prefers operating rows (`wdGrade !== '—'`) ordered via `compareGradePairs`, falling back
 * to the first matching row (`'—'` if absent) and `station.name` when no service operates.
 */
export function pickStationSummaryGrades(
  station: StationHubSnapshot,
  serviceParam: string | null | undefined,
): {wd: string; we: string; operatorLabel: string} {
  const svc = (serviceParam ?? '').trim().toLowerCase();
  const rows =
    svc && svc !== 'all'
      ? station.destinations.filter(
          (d) =>
            d.operatorSlug.toLowerCase() === svc ||
            d.operator.toLowerCase() === svc,
        )
      : station.destinations;

  const best = pickBestGradeRow(rows.filter((r) => r.wdGrade !== '—'));
  if (!best) {
    return {
      wd: rows[0]?.wdGrade ?? '—',
      we: rows[0]?.weGrade ?? '—',
      operatorLabel: station.name,
    };
  }
  return {wd: best.wdGrade, we: best.weGrade, operatorLabel: best.operator};
}

/** Station hub snapshot narrowed to a single operator slug/name query filter. */
export interface FilteredStationHubSnapshot extends StationHubSnapshot {
  /** Normalized lowercase service filter string (`'all'` when unfiltered). */
  activeServiceFilter: string;
}

/**
 * Filters a station hub snapshot to destinations, services, sample dates, and lines
 * belonging to `serviceRaw` (`operatorSlug`, `slug`, `operator`, or `name` match),
 * recomputing `bestByTier` across the filtered rows via `computeBestByTier`.
 */
export function filterStationSnapshotByService(
  station: StationHubSnapshot,
  serviceRaw: string,
): FilteredStationHubSnapshot {
  const service = serviceRaw.trim().toLowerCase();
  if (!service || service === 'all') {
    return {...station, activeServiceFilter: 'all'};
  }

  const filtered = station.destinations.filter(
    (d) =>
      d.operatorSlug.toLowerCase() === service ||
      d.operator.toLowerCase() === service,
  );
  const filteredServices = station.services.filter(
    (s) => s.slug.toLowerCase() === service || s.name.toLowerCase() === service,
  );
  const allowedOperatorNames = new Set<string>([
    service,
    ...filteredServices.map((s) => s.name.toLowerCase()),
    ...filtered.map((d) => d.operator.toLowerCase()),
  ]);
  const filteredSampleDates: Record<string, string> = {};
  for (const [k, v] of Object.entries(station.sampleDates)) {
    if (allowedOperatorNames.has(k.toLowerCase())) {
      filteredSampleDates[k] = v;
    }
  }
  const filteredBestByTier = computeBestByTier(filtered);
  const filteredServiceLines = station.serviceLines?.filter(
    (l) =>
      l.operatorSlug.toLowerCase() === service ||
      l.operator.toLowerCase() === service,
  );

  return {
    ...station,
    services: filteredServices,
    sampleDates: filteredSampleDates,
    bestByTier: filteredBestByTier,
    ...(filteredServiceLines ? {serviceLines: filteredServiceLines} : {}),
    activeServiceFilter: service,
    destinations: filtered,
  };
}
