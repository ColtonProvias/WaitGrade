import {
  isBetterTripCandidate,
  selectReachableFeeds,
} from '../core/feed-routing.js';
import {isCanonicalEntityId} from '../core/ids.js';
import {pickBestGradeRow} from '../core/tiers.js';
import type {
  ServiceTierEvaluation,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';
import {
  DEFAULT_TRANSFER_UPGRADE_LIMIT,
  type WasmShardEvaluator,
  type WasmStationImportanceEntry,
  normalizeStopIdList,
} from '../core/wasm-evaluator.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
import {
  isFixtureSnapshotsEnabled,
  loadEdgeJson,
  resolveEdgeAgencyId,
  resolveEdgeStationContext,
  resolveEdgeStationPair,
  resolveEdgeTripContext,
} from './edge-storage.js';

export {selectReachableFeeds};

export {
  type LazySnapshotEtagSeedInput,
  applyEdgePageHeaders,
  applySnapshotPageHeaders,
  buildLazySnapshotEtagSeed,
  cachedEdgeResponse,
  cachedJsonResponse,
  cachedPngResponse,
  cachedSvgResponse,
  computeBytesEtag,
  computeEtag,
  computeSnapshotEtag,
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
  type EdgeMeta,
  type IdBucketFile,
  filterIndexedStationSlugs,
  hasEdgeSnapshotMeta,
  loadEdgeAgencies,
  loadEdgeBytes,
  loadEdgeChangelog,
  loadEdgeClientIndex,
  loadEdgeEntityIndex,
  loadEdgeFeedState,
  loadEdgeGeoIndex,
  loadEdgeGeoRegionStops,
  loadEdgeIdBucket,
  loadEdgeIndex,
  loadEdgeJson,
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  loadEdgeRegionSearch,
  resetEdgeIdLookupCache,
  resolveEdgeAgency,
  resolveEdgeLine,
  resolveEdgeLocation,
  resolveEdgeSnapshotEpoch,
  resolveEdgeStation,
} from './edge-storage.js';
export {
  type ResolvedAgencyEntity,
  type ResolvedLineEntity,
  type ResolvedLocationEntity,
  resolveAgencyInEntityIndex,
  resolveLineInEntityIndex,
  resolveLocationInEntityIndex,
  resolveStationInIndex,
} from './edge-aliases.js';
export {
  type FilteredStationHubSnapshot,
  filterStationSnapshotByService,
} from './edge-station-filter.js';
export {
  type ResolveLineEdgePreloaded,
  resolveOrEvaluateLineEdge,
} from './edge-line.js';

import {
  ensureAllWasmShardsLoaded,
  ensureWasmShardLoaded,
  ensureWasmTransferGraphLoaded,
  ensureWasmTransferGraphsLoaded,
  getWasmEvaluator,
  selectTransferRegionsForFeeds,
} from './edge-wasm-loader.js';

let wasmImportanceSyncedAt = 0;

function syncWasmStationImportance(
  evaluator: WasmShardEvaluator,
  importance: Record<string, WasmStationImportanceEntry>,
  loadedAt: number,
): void {
  // Skip memoizing loadedAt === 0 (absent/invalid sidecar fallback).
  if (loadedAt > 0 && wasmImportanceSyncedAt === loadedAt) {
    return;
  }
  evaluator.setStationImportance(importance);
  wasmImportanceSyncedAt = loadedAt;
}

/**
 * Evaluates a station-pair trip lazily on demand using WASM schedule shards
 * (and multi-hop RAPTOR over regional transfer graphs when needed).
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

  const ctx = await resolveEdgeTripContext(request, originSlug, destSlug);
  if (!ctx) {
    return null;
  }
  const {origSt, destSt, feedGraph, feedMeta, transferRegions} = ctx;

  if (!origSt.feedStops || !destSt.feedStops) {
    if (
      isFixtureSnapshotsEnabled() &&
      isValidSlug(origSt.slug) &&
      isValidSlug(destSt.slug)
    ) {
      return loadEdgeJson<TripSnapshot>(
        request,
        `trips/${origSt.slug}__${destSt.slug}.json`,
      );
    }
    return null;
  }
  if (!isValidSlug(origSt.slug) || !isValidSlug(destSt.slug)) {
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
        } catch (err) {
          logEdgeEvent('wasm_trip_eval_error', {
            originSlug: origSt.slug,
            destSlug: destSt.slug,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  if (
    sharedResult &&
    /^[AB]/.test(sharedResult.directOnlySummary.weekdayGrade)
  ) {
    return sharedResult;
  }

  const multihop = await evaluateMultihopFromEdge(
    request,
    feedGraph,
    feedMeta,
    transferRegions,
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
  feedGraph: SiteIndex['feedGraph'],
  feedMeta: SiteIndex['feedMeta'],
  availableTransferRegions: readonly string[] | undefined,
  origSt: SiteIndex['stations'][number],
  destSt: SiteIndex['stations'][number],
): Promise<TripSnapshot | null> {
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
    feedGraph,
    undefined,
    feedMeta,
    0,
  );
  if (neededFeeds.length === 0) {
    return null;
  }

  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }

  const runWithFeeds = async (
    feeds: readonly string[],
  ): Promise<TripSnapshot | null> => {
    const regionKeys = selectTransferRegionsForFeeds(
      feeds,
      feedMeta,
      availableTransferRegions,
    );
    const [graphOk, allShardsOk] = await Promise.all([
      regionKeys === null
        ? ensureWasmTransferGraphLoaded(request, evaluator)
        : ensureWasmTransferGraphsLoaded(request, evaluator, regionKeys),
      ensureAllWasmShardsLoaded(request, evaluator, feeds),
    ]);
    const graphsReady =
      regionKeys === null
        ? graphOk || evaluator.hasTransferGraph()
        : regionKeys.every((r) => evaluator.hasTransferGraphRegion(r));
    if (!graphsReady) {
      return null;
    }
    const loadedFeeds = allShardsOk
      ? [...feeds]
      : feeds.filter((f) => evaluator.hasShard(f.trim().toLowerCase()));
    if (!allShardsOk && loadedFeeds.length > 0) {
      await ensureAllWasmShardsLoaded(request, evaluator, loadedFeeds);
    }
    const residentFeeds = allShardsOk
      ? loadedFeeds
      : loadedFeeds.filter((f) => evaluator.hasShard(f.trim().toLowerCase()));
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

  try {
    const direct = await runWithFeeds(neededFeeds);
    if (direct) {
      return direct;
    }
    const expandedFeeds = selectReachableFeeds(
      origFeedKeys,
      destFeedKeys,
      feedGraph,
      undefined,
      feedMeta,
      1,
    );
    const sameFeedSet =
      expandedFeeds.length === neededFeeds.length &&
      expandedFeeds.every((f, idx) => f === neededFeeds[idx]);
    if (expandedFeeds.length === 0 || sameFeedSet) {
      return null;
    }
    return await runWithFeeds(expandedFeeds);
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
 * Synthesizes a station hub snapshot lazily on demand from its participating
 * feed shards (via Cap'n Proto + WASM). Returns `null` if unknown or non-canonical.
 */
export async function resolveOrEvaluateStationEdge(
  request: Request,
  stationSlugRaw: string,
): Promise<StationHubSnapshot | null> {
  const stationSlug = stationSlugRaw.trim().toLowerCase();
  if (!stationSlug) {
    return null;
  }

  const ctx = await resolveEdgeStationContext(request, stationSlug);
  if (!ctx) {
    return null;
  }
  const {station: st, loadedAt, importance} = ctx;

  if (!st.feedStops) {
    if (isFixtureSnapshotsEnabled() && isValidSlug(st.slug)) {
      return loadEdgeJson<StationHubSnapshot>(
        request,
        `stations/${st.slug}.json`,
      );
    }
    return null;
  }
  if (!isCanonicalEntityId(st.slug)) {
    return null;
  }

  const feedStops = st.feedStops;
  const feedIds = Object.keys(feedStops);
  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }
  const ready = await ensureAllWasmShardsLoaded(request, evaluator, feedIds);
  if (
    !ready ||
    feedIds.length === 0 ||
    !feedIds.every((fid) => evaluator.hasShard(fid.trim().toLowerCase()))
  ) {
    return null;
  }
  try {
    syncWasmStationImportance(evaluator, importance, loadedAt);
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
    logEdgeEvent('wasm_station_eval_error', {
      stationSlug: st.slug,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

function tripServesAgency(
  trip: TripSnapshot,
  agencyLow: string,
  origSt?: SiteIndex['stations'][number] | null,
  destSt?: SiteIndex['stations'][number] | null,
): boolean {
  if (trip.feedIds) {
    if (!trip.feedIds.includes(agencyLow)) {
      return false;
    }
  } else {
    const operatorMatch =
      trip.operators.some((op) => op.toLowerCase() === agencyLow) ||
      trip.tiers.some((t) => t.slug.toLowerCase() === agencyLow);
    if (!operatorMatch) {
      return false;
    }
  }
  if (origSt?.feedStops && destSt?.feedStops) {
    return Boolean(origSt.feedStops[agencyLow] && destSt.feedStops[agencyLow]);
  }
  return true;
}

/**
 * Resolves an agency-scoped stop ID or CUE alias OD pair to a `TripSnapshot` using
 * Cap'n Proto schedule shards + WASM. Prefers precompiled/index-resolved trips when
 * the station pair serves `agency`, falling back to direct single-feed WASM raw OD lookup.
 */
export async function resolveOrEvaluateRawOdEdge(
  request: Request,
  agency: string,
  origRaw: string,
  destRaw: string,
): Promise<TripSnapshot | null> {
  const rawAgencyLow = agency.trim().toLowerCase();
  if (!isValidSlug(rawAgencyLow)) {
    return null;
  }
  const agencyLow = await resolveEdgeAgencyId(request, rawAgencyLow);

  const decodedOrig = origRaw.trim();
  const decodedDest = destRaw.trim();
  if (!decodedOrig || !decodedDest) {
    return null;
  }

  const bySlug = await resolveOrEvaluateTripEdge(
    request,
    decodedOrig.toLowerCase(),
    decodedDest.toLowerCase(),
  );
  if (bySlug) {
    const [origSt, destSt] = await resolveEdgeStationPair(
      request,
      bySlug.originSlug,
      bySlug.destSlug,
    );
    if (tripServesAgency(bySlug, agencyLow, origSt, destSt)) {
      return bySlug;
    }
  }

  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }
  const loaded = await ensureWasmShardLoaded(request, evaluator, agencyLow);
  if (!loaded || !evaluator.hasShard(agencyLow)) {
    return null;
  }
  try {
    return evaluator.evaluateRawOd({
      feedId: agencyLow,
      origRaw: decodedOrig,
      destRaw: decodedDest,
    });
  } catch (err) {
    logEdgeEvent('wasm_raw_od_error', {
      agency: agencyLow,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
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
