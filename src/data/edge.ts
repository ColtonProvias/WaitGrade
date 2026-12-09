import {computeBestByTier, pickBestGradeRow} from '../core/tiers.js';
import {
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
import {isValidSlug, logEdgeEvent, safeDecodeParam} from './edge-http.js';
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
  cachedSvgResponse,
  computeEtag,
  corsPreflightResponse,
  isValidSlug,
  logEdgeEvent,
  matchesIfNoneMatch,
  missingBadgeResponse,
  safeDecodeParam,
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
  try {
    const bytes = await loadEdgeBytes(
      request,
      `feeds/${clean}.schedule.capnp.bin`,
    );
    if (!bytes) {
      return false;
    }
    evaluator.loadShard(clean, bytes);
    wasmShardExpiry.set(clean, now + ISOLATE_TTL_MS);
    return true;
  } catch (err) {
    logEdgeEvent('wasm_shard_load_error', {
      feedId: clean,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function ensureWasmTransferGraphLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
): Promise<boolean> {
  const now = Date.now();
  if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > now) {
    return true;
  }
  try {
    const bytes = await loadEdgeBytes(request, 'transfers.capnp.bin');
    if (!bytes) {
      return false;
    }
    evaluator.loadTransferGraph(bytes);
    wasmTransferGraphExpiry = now + ISOLATE_TTL_MS;
    return true;
  } catch (err) {
    logEdgeEvent('wasm_transfer_graph_load_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Selects up to `maxFeeds` feed IDs along shortest cross-feed graph paths connecting
 * `origFeeds` and `destFeeds`, returning them sorted alphabetically (or `[]` when unreachable).
 */
export function selectReachableFeeds(
  origFeeds: readonly string[],
  destFeeds: readonly string[],
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxFeeds = 12,
): string[] {
  if (!feedGraph || origFeeds.length === 0 || destFeeds.length === 0) {
    return [];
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
    const ks = ensureNode(k);
    for (const n of nbrs) {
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

  const distO = bfs(origFeeds);
  const distD = bfs(destFeeds);
  let minSum = Number.POSITIVE_INFINITY;
  for (const [f, doVal] of distO.entries()) {
    const ddVal = distD.get(f);
    if (ddVal !== undefined && doVal + ddVal < minSum) {
      minSum = doVal + ddVal;
    }
  }
  if (!Number.isFinite(minSum)) {
    return [];
  }

  const picked = new Set<string>();
  for (const f of origFeeds) {
    picked.add(f);
  }
  for (const f of destFeeds) {
    picked.add(f);
  }

  const ranked: Array<{fid: string; sum: number}> = [];
  for (const f of adj.keys()) {
    const sum = (distO.get(f) ?? 999) + (distD.get(f) ?? 999);
    if (sum <= minSum) {
      ranked.push({fid: f, sum});
    }
  }
  ranked.sort((a, b) => a.sum - b.sum || a.fid.localeCompare(b.fid));
  for (const {fid} of ranked) {
    if (picked.size >= maxFeeds) {
      break;
    }
    picked.add(fid);
  }
  return Array.from(picked).sort();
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

  if (isValidSlug(originSlug) && isValidSlug(destSlug)) {
    const pre = await loadEdgeJson<TripSnapshot>(
      request,
      `trips/${originSlug}__${destSlug}.json`,
    );
    if (pre) {
      return pre;
    }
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

  if (
    (origSt.slug !== originSlug || destSt.slug !== destSlug) &&
    isValidSlug(origSt.slug) &&
    isValidSlug(destSt.slug)
  ) {
    const preAlias = await loadEdgeJson<TripSnapshot>(
      request,
      `trips/${origSt.slug}__${destSt.slug}.json`,
    );
    if (preAlias) {
      return preAlias;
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
      const loadedFlags = await Promise.all(
        sharedPairs.map((p) =>
          ensureWasmShardLoaded(request, evaluator, p.feedId),
        ),
      );
      const ready =
        loadedFlags.every(Boolean) &&
        sharedPairs.every((p) =>
          evaluator.hasShard(p.feedId.trim().toLowerCase()),
        );
      if (ready) {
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

  if (sharedResult) {
    return sharedResult;
  }

  return evaluateMultihopFromEdge(request, index, origSt, destSt);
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
  );
  if (neededFeeds.length === 0) {
    return null;
  }

  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }

  try {
    const [, shardFlags] = await Promise.all([
      ensureWasmTransferGraphLoaded(request, evaluator),
      Promise.all(
        neededFeeds.map((f) => ensureWasmShardLoaded(request, evaluator, f)),
      ),
    ]);
    const loadedFeeds = neededFeeds.filter(
      (f, i) => shardFlags[i] && evaluator.hasShard(f.trim().toLowerCase()),
    );
    if (loadedFeeds.length === 0) {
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

  if (isValidSlug(stationSlug)) {
    const pre = await loadEdgeJson<StationHubSnapshot>(
      request,
      `stations/${stationSlug}.json`,
    );
    if (pre) {
      return pre;
    }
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

  if (st.slug !== stationSlug && isValidSlug(st.slug)) {
    const preAlias = await loadEdgeJson<StationHubSnapshot>(
      request,
      `stations/${st.slug}.json`,
    );
    if (preAlias) {
      return preAlias;
    }
  }

  if (!st.feedStops) {
    return null;
  }

  const feedStops = st.feedStops;
  const feedIds = Object.keys(feedStops);
  const evaluator = await getWasmEvaluator();
  if (evaluator) {
    const loadedFlags = await Promise.all(
      feedIds.map((fid) => ensureWasmShardLoaded(request, evaluator, fid)),
    );
    const activeFeeds = feedIds.filter(
      (fid, idx) =>
        loadedFlags[idx] && evaluator.hasShard(fid.trim().toLowerCase()),
    );
    if (activeFeeds.length === feedIds.length && activeFeeds.length > 0) {
      try {
        syncWasmStationImportance(evaluator, index, loadedAt);
        return evaluator.evaluateStationHub({
          code: st.code,
          slug: st.slug,
          name: st.name,
          location: st.location,
          city: st.city,
          citySlug: st.citySlug,
          shardEntries: activeFeeds.map((fid) => ({
            feedId: fid,
            stopIds: normalizeStopIdList(feedStops[fid]),
          })),
          transferUpgradeLimit: 8,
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
    transferUpgradeLimit: 8,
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
  const agencyLow = safeDecodeParam(agency).toLowerCase();
  if (!isValidSlug(agencyLow)) {
    return null;
  }

  const decodedOrig = safeDecodeParam(origRaw);
  const decodedDest = safeDecodeParam(destRaw);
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
