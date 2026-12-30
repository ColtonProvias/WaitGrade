import {selectReachableFeeds} from '../core/feed-routing.js';
import {isCanonicalEntityId} from '../core/ids.js';
import {pickBestGradeRow} from '../core/tiers.js';
import {
  isBetterTripCandidate,
  shouldBypassMultihop,
} from '../core/trip-selection.js';
import type {
  ServiceTierEvaluation,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';
import {
  DEFAULT_TRANSFER_UPGRADE_LIMIT,
  normalizeStopIdList,
} from '../core/wasm-evaluator.js';
import {isValidSlug} from '../core/api-param-schemas.js';
import {logEdgeEvent} from './edge-logging.js';
import {
  isFixtureSnapshotsEnabled,
  loadEdgeJson,
  resolveEdgeAgencyId,
  resolveEdgeStationContext,
  resolveEdgeStationPair,
  resolveEdgeTripContext,
} from './edge-storage.js';

export {selectReachableFeeds, isValidSlug, logEdgeEvent};
export {
  type EdgeFeedState,
  type EdgeFeedStateEntry,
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
  syncWasmStationImportance,
} from './edge-wasm-loader.js';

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
  if (!isCanonicalEntityId(origSt.slug) || !isCanonicalEntityId(destSt.slug)) {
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

  if (sharedResult && shouldBypassMultihop(sharedResult)) {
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

/** Resolved trip snapshot paired with the canonical lowercase feed ID for an OD lookup. */
export interface RawOdResolution {
  readonly trip: TripSnapshot;
  readonly resolvedFeedId: string;
}

/**
 * Resolves an agency-scoped stop ID or CUE alias OD pair to a `RawOdResolution`
 * using Cap'n Proto schedule shards + WASM. Prefers precompiled/index-resolved trips
 * when the station pair serves `agency`, falling back to direct single-feed WASM raw OD lookup.
 */
export async function resolveOrEvaluateRawOdEdge(
  request: Request,
  agency: string,
  origRaw: string,
  destRaw: string,
): Promise<RawOdResolution | null> {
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
      return {trip: bySlug, resolvedFeedId: agencyLow};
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
    const evaluated = evaluator.evaluateRawOd({
      feedId: agencyLow,
      origRaw: decodedOrig,
      destRaw: decodedDest,
    });
    return evaluated ? {trip: evaluated, resolvedFeedId: agencyLow} : null;
  } catch (err) {
    logEdgeEvent('wasm_raw_od_error', {
      agency: agencyLow,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Selects the requested service tier from a `TripSnapshot`, returning `trip.combined`
 * for empty params or `'combined'`/`'any'`/`'all'`. Prefers an explicit `trip.tiers`
 * match by slug or name (case-insensitive), falling back to `trip.combined` only for
 * single-operator trips with at most one feed whose operator or feed ID matches the query.
 * Returns `null` when an explicit filter matches no tier or is ambiguous on a
 * multi-operator/multi-feed trip.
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
  const isSingleOperator =
    trip.operators.length === 1 && (trip.feedIds?.length ?? 0) <= 1;
  if (
    isSingleOperator &&
    (trip.operators[0].toLowerCase() === svc ||
      trip.feedIds?.[0]?.toLowerCase() === svc)
  ) {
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
 * Delegates to {@link pickBestGradeRow}, which prefers weekday-operating rows, falls
 * back to weekend-only rows, and returns `null` when no service operates—yielding
 * `'—'`/`'—'` with `station.name`.
 */
export function pickStationSummaryGrades(
  station: StationHubSnapshot,
  serviceParam: string | null | undefined,
): {
  wd: string;
  wd247?: boolean;
  we: string;
  we247?: boolean;
  operatorLabel: string;
} {
  const svc = (serviceParam ?? '').trim().toLowerCase();
  const rows =
    svc && svc !== 'all'
      ? station.destinations.filter(
          (d) =>
            d.operatorSlug.toLowerCase() === svc ||
            d.operator.toLowerCase() === svc,
        )
      : station.destinations;

  const best = pickBestGradeRow(rows);
  if (!best) {
    return {wd: '—', we: '—', operatorLabel: station.name};
  }
  return {
    wd: best.wdGrade,
    ...(best.wd247 ? {wd247: true} : {}),
    we: best.weGrade,
    ...(best.we247 ? {we247: true} : {}),
    operatorLabel: best.operator,
  };
}
