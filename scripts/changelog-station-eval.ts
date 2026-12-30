import {pickBestGradeRow, TIER_ORDER} from '../src/core/tiers.js';
import type {
  ChangeDriverDay,
  DisplayGrade,
  DistanceTier,
  StationHubSnapshot,
  TierWinner,
} from '../src/core/types.js';

/** Evaluated summary for a station hub within a single distance tier. */
export interface StationSummaryEval {
  tier: DistanceTier;
  wdGrade: DisplayGrade;
  wd247?: boolean;
  weGrade: DisplayGrade;
  we247?: boolean;
  wdHEff: number | null;
  weHEff: number | null;
  weDriverDay: ChangeDriverDay;
  operatorSlug?: string;
  routeLabel?: string;
}

/** Matched pair of station evaluations guaranteed to share the same distance tier. */
export interface StationTierEvalPair {
  prevEval: StationSummaryEval;
  nextEval: StationSummaryEval;
}

function resolveDriverDayFromRow(
  row: {satHEff?: number | null; sunHEff?: number | null} | undefined,
): ChangeDriverDay {
  if (!row) {
    return 'saturday';
  }
  const satH = row.satHEff ?? Number.POSITIVE_INFINITY;
  const sunH = row.sunHEff ?? Number.POSITIVE_INFINITY;
  return sunH > satH ? 'sunday' : 'saturday';
}

function stationEvalFromWinner(
  hub: StationHubSnapshot,
  tier: DistanceTier,
  winner: TierWinner,
): StationSummaryEval {
  const matchingRow = hub.destinations.find(
    (r) =>
      r.tier === tier &&
      r.destName === winner.destination &&
      r.wdGrade === winner.wdGrade &&
      r.weGrade === winner.weGrade &&
      Boolean(r.wd247) === Boolean(winner.wd247) &&
      Boolean(r.we247) === Boolean(winner.we247),
  );
  return {
    tier,
    wdGrade: winner.wdGrade,
    ...(winner.wd247 ? {wd247: true} : {}),
    weGrade: winner.weGrade,
    ...(winner.we247 ? {we247: true} : {}),
    wdHEff: winner.wdHEff,
    weHEff: winner.weHEff,
    weDriverDay: resolveDriverDayFromRow(matchingRow),
    operatorSlug: matchingRow?.operatorSlug,
    routeLabel: winner.route,
  };
}

function stationEvalFromDestinationRow(
  row: StationHubSnapshot['destinations'][number],
): StationSummaryEval {
  return {
    tier: row.tier,
    wdGrade: row.wdGrade,
    ...(row.wd247 ? {wd247: true} : {}),
    weGrade: row.weGrade,
    ...(row.we247 ? {we247: true} : {}),
    wdHEff: row.wdHEff,
    weHEff: row.weHEff,
    weDriverDay: resolveDriverDayFromRow(row),
    operatorSlug: row.operatorSlug,
    routeLabel: row.routeLabel ?? row.operator,
  };
}

/**
 * Evaluates a station hub's best overall tier winner across {@link TIER_ORDER},
 * falling back to destination rows when `bestByTier` has no entries.
 */
export function evaluateStationHubPrimary(
  hub: StationHubSnapshot,
): StationSummaryEval | null {
  const tierCandidates: Array<{
    tier: DistanceTier;
    winner: TierWinner;
    wdGrade: DisplayGrade;
    wd247?: boolean;
    weGrade: DisplayGrade;
    we247?: boolean;
    wdHEff: number | null;
    weHEff: number | null;
  }> = [];

  for (const tier of TIER_ORDER) {
    const w = hub.bestByTier?.[tier];
    if (w) {
      tierCandidates.push({
        tier,
        winner: w,
        wdGrade: w.wdGrade,
        ...(w.wd247 ? {wd247: true} : {}),
        weGrade: w.weGrade,
        ...(w.we247 ? {we247: true} : {}),
        wdHEff: w.wdHEff,
        weHEff: w.weHEff,
      });
    }
  }

  const bestTier = pickBestGradeRow(tierCandidates);
  if (bestTier) {
    return stationEvalFromWinner(hub, bestTier.tier, bestTier.winner);
  }

  const bestRow = pickBestGradeRow(hub.destinations);
  return bestRow ? stationEvalFromDestinationRow(bestRow) : null;
}

/**
 * Evaluates a station hub strictly within `tier`, checking `bestByTier[tier]`
 * first and falling back to destination rows in that same tier.
 */
export function evaluateStationHubForTier(
  hub: StationHubSnapshot,
  tier: DistanceTier,
): StationSummaryEval | null {
  const winner = hub.bestByTier?.[tier];
  if (winner) {
    return stationEvalFromWinner(hub, tier, winner);
  }
  const bestRow = pickBestGradeRow(
    hub.destinations.filter((r) => r.tier === tier),
  );
  return bestRow ? stationEvalFromDestinationRow(bestRow) : null;
}

/**
 * Selects a same-tier `(prevEval, nextEval)` pair to diff between two station snapshots.
 * Returns `null` when no shared tier exhibits a grade change, preventing synthetic cross-tier diffs.
 */
export function selectStationTierEvalPair(
  prevHub: StationHubSnapshot,
  nextHub: StationHubSnapshot,
): StationTierEvalPair | null {
  const prevPrimary = evaluateStationHubPrimary(prevHub);
  const nextPrimary = evaluateStationHubPrimary(nextHub);
  if (!prevPrimary || !nextPrimary) {
    return null;
  }
  if (prevPrimary.tier === nextPrimary.tier) {
    return {prevEval: prevPrimary, nextEval: nextPrimary};
  }

  const changed = (a: StationSummaryEval, b: StationSummaryEval) =>
    a.wdGrade !== b.wdGrade ||
    Boolean(a.wd247) !== Boolean(b.wd247) ||
    a.weGrade !== b.weGrade ||
    Boolean(a.we247) !== Boolean(b.we247);

  // When both tiers exist and changed, prefer the newly promoted primary tier.
  const prevInNextTier = evaluateStationHubForTier(prevHub, nextPrimary.tier);
  if (prevInNextTier && changed(prevInNextTier, nextPrimary)) {
    return {prevEval: prevInNextTier, nextEval: nextPrimary};
  }

  const nextInPrevTier = evaluateStationHubForTier(nextHub, prevPrimary.tier);
  if (nextInPrevTier && changed(prevPrimary, nextInPrevTier)) {
    return {prevEval: prevPrimary, nextEval: nextInPrevTier};
  }

  return null;
}
