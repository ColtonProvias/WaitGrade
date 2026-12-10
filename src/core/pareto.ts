import {
  computeHEff,
  computeWeekdayPeriods,
  mod1440,
  roundTo,
} from './headway.js';
import {
  formatWeekendGrade,
  pickWorseDay,
  shouldCondenseDaily,
} from './tiers.js';
import type {
  DistanceTier,
  Itinerary,
  OdDayEvaluation,
  OdSummary,
  ServiceTierDefinition,
  ServiceTierEvaluation,
} from './types.js';

function computeMedian(sortedValues: readonly number[]): number {
  const n = sortedValues.length;
  if (n === 0) {
    return 0;
  }
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) {
    return sortedValues[mid];
  }
  return (sortedValues[mid - 1] + sortedValues[mid]) / 2;
}

/**
 * Applies the WaitGrade transfer duration cap and Pareto overtake filter to candidate
 * itineraries for a single service day, then scores kept departures under `tier`.
 *
 * Contract:
 * - Physical duration cap `max(1.25 * T_base, T_base + 10m)` filters transfer itineraries
 *   against unmodified clock duration (`arrMin - depMin`), never penalizing direct trips.
 * - Overtake dominance compares generalized arrival (`arrMin + transferPenaltyMin` for
 *   transfers, `arrMin` for direct) and keeps direct itineraries on equal ties.
 * - Reported `tFastMin`, `minDurMin`, and `medianDurMin` reflect unmodified physical clock time.
 * - Mirrors `filter_and_score_itineraries` in `crates/waitgrade-core/src/pareto.rs`.
 */
export function filterAndScoreItineraries(
  candidates: readonly Itinerary[],
  tier: DistanceTier,
): {metrics: OdDayEvaluation; kept: Itinerary[]} {
  if (candidates.length === 0) {
    const empty = computeHEff([], 0.0, tier);
    return {
      metrics: {
        ...empty,
        minDurMin: null,
        medianDurMin: null,
        directKept: 0,
        transferKept: 0,
        overtakenDropped: 0,
        durCapDropped: 0,
      },
      kept: [],
    };
  }

  let minDirectDur = Number.POSITIVE_INFINITY;
  let minAllDur = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const dur = c.arrMin - c.depMin;
    if (dur < minAllDur) {
      minAllDur = dur;
    }
    if (c.isDirect && dur < minDirectDur) {
      minDirectDur = dur;
    }
  }
  const tBase = Number.isFinite(minDirectDur) ? minDirectDur : minAllDur;
  const durCap = Math.max(1.25 * tBase, tBase + 10.0);

  // Duration cap applies strictly to 1-transfer physical clock time; Pareto dominance uses generalized arrival
  const sorted: Array<{
    c: Itinerary;
    dep4: number;
    effArr4: number;
    arr4: number;
    effArr: number;
  }> = [];
  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx];
    if (c.isDirect || c.arrMin - c.depMin <= durCap + 1e-6) {
      const effArr = c.arrMin + (c.isDirect ? 0 : (c.transferPenaltyMin ?? 0));
      sorted.push({
        c,
        dep4: Math.round(c.depMin * 10000),
        effArr4: Math.round(effArr * 10000),
        arr4: Math.round(c.arrMin * 10000),
        effArr,
      });
    }
  }
  const cappedCount = sorted.length;

  // Sort by dep ASC, effArr ASC, isDirect DESC (direct preferred on ties), physical arr ASC
  sorted.sort((a, b) => {
    if (a.dep4 !== b.dep4) {
      return a.dep4 - b.dep4;
    }
    if (a.effArr4 !== b.effArr4) {
      return a.effArr4 - b.effArr4;
    }
    const dirCmp = (b.c.isDirect ? 1 : 0) - (a.c.isDirect ? 1 : 0);
    if (dirCmp !== 0) {
      return dirCmp;
    }
    return a.arr4 - b.arr4;
  });

  // Backward Pareto pass over departure groups using generalized arrival
  const pareto: Itinerary[] = [];
  let minEffArrLater = Number.POSITIVE_INFINITY;
  let i = cappedCount - 1;
  while (i >= 0) {
    const depVal = sorted[i].dep4;
    let j = i - 1;
    while (j >= 0 && sorted[j].dep4 === depVal) {
      j--;
    }
    const bestEntry = sorted[j + 1];
    if (bestEntry.effArr < minEffArrLater - 1e-6) {
      pareto.push(bestEntry.c);
      minEffArrLater = bestEntry.effArr;
    }
    i = j;
  }
  pareto.reverse();

  const paretoDurs = pareto
    .map((c) => c.arrMin - c.depMin)
    .sort((a, b) => a - b);
  const p10Idx = Math.max(0, Math.floor(0.1 * (paretoDurs.length - 1)));
  const tFast = paretoDurs[p10Idx];
  const depsMod = pareto.map((c) => mod1440(c.depMin));

  const baseMetrics = computeHEff(depsMod, tFast, tier);
  let directKept = 0;
  let transferKept = 0;
  for (const c of pareto) {
    if (c.isDirect) {
      directKept++;
    } else {
      transferKept++;
    }
  }

  return {
    metrics: {
      ...baseMetrics,
      minDurMin: roundTo(paretoDurs[0], 1),
      medianDurMin: roundTo(computeMedian(paretoDurs), 1),
      directKept,
      transferKept,
      overtakenDropped: cappedCount - pareto.length,
      durCapDropped: candidates.length - cappedCount,
    },
    kept: pareto,
  };
}

/**
 * Builds a weekday/weekend {@link OdSummary} from evaluated weekday, Saturday, and Sunday metrics.
 * Weekend grades reflect the worse of `sat` and `sun` via {@link pickWorseDay}; all `hEff`
 * values are rounded to 1 decimal place (or `null` for zero service).
 * Mirrors `build_od_summary` in `crates/waitgrade-core/src/pareto.rs`.
 */
export function buildOdSummary(
  wd: OdDayEvaluation,
  sat: OdDayEvaluation,
  sun: OdDayEvaluation,
  dirWd?: OdDayEvaluation,
  dirSat?: OdDayEvaluation,
  dirSun?: OdDayEvaluation,
): OdSummary {
  const wk = pickWorseDay(sat, sun);
  const dWd = dirWd ?? wd;
  const dWk = dirSat && dirSun ? pickWorseDay(dirSat, dirSun) : wk;

  const weekdayGrade = wd.displayGrade;
  const {displayGrade: weekendGrade, is247Weekend} = formatWeekendGrade(
    wk.grade,
    sat.is247,
    sun.is247,
    wk.countRaw,
  );
  const directWeekendGrade =
    dirSat && dirSun
      ? formatWeekendGrade(dWk.grade, dirSat.is247, dirSun.is247, dWk.countRaw)
          .displayGrade
      : weekendGrade;

  return {
    weekdayGrade,
    weekdayHEff: wd.hEff !== null ? roundTo(wd.hEff, 1) : null,
    weekendGrade,
    weekendHEff: wk.hEff !== null ? roundTo(wk.hEff, 1) : null,
    directWeekdayGrade: dWd.displayGrade,
    directWeekdayHEff: dWd.hEff !== null ? roundTo(dWd.hEff, 1) : null,
    directWeekendGrade,
    directWeekendHEff: dWk.hEff !== null ? roundTo(dWk.hEff, 1) : null,
    is247Weekday: wd.is247,
    is247Weekend,
    condenseDaily: shouldCondenseDaily(weekdayGrade, weekendGrade),
  };
}

function evaluateServicePool(
  meta: ServiceTierDefinition,
  tier: DistanceTier,
  wdCandidates: readonly Itinerary[],
  satCandidates: readonly Itinerary[],
  sunCandidates: readonly Itinerary[],
): {
  evaluation: ServiceTierEvaluation;
  wdDir: OdDayEvaluation;
  satDir: OdDayEvaluation;
  sunDir: OdDayEvaluation;
} {
  const wdAll = filterAndScoreItineraries(wdCandidates, tier).metrics;
  const satAll = filterAndScoreItineraries(satCandidates, tier).metrics;
  const sunAll = filterAndScoreItineraries(sunCandidates, tier).metrics;

  const wdDir = filterAndScoreItineraries(
    wdCandidates.filter((c) => c.isDirect),
    tier,
  ).metrics;
  const satDir = filterAndScoreItineraries(
    satCandidates.filter((c) => c.isDirect),
    tier,
  ).metrics;
  const sunDir = filterAndScoreItineraries(
    sunCandidates.filter((c) => c.isDirect),
    tier,
  ).metrics;

  return {
    evaluation: {
      ...meta,
      summary: buildOdSummary(wdAll, satAll, sunAll, wdDir, satDir, sunDir),
      weekday: wdAll,
      saturday: satAll,
      sunday: sunAll,
      weekdayPeriods: computeWeekdayPeriods(wdAll.departuresMod1440, tier),
    },
    wdDir,
    satDir,
    sunDir,
  };
}

/**
 * Evaluates the combined candidate pool plus each distinct fare/service tier independently
 * under a shared distance tier, also returning the combined direct-only summary.
 * Mirrors `evaluate_multi_tier_pair` in `crates/waitgrade-core/src/pareto.rs`.
 */
export function evaluateMultiTierPair(params: {
  tier: DistanceTier;
  wdCandidates: readonly Itinerary[];
  satCandidates: readonly Itinerary[];
  sunCandidates: readonly Itinerary[];
  combinedMeta?: ServiceTierDefinition;
  tierDefs: readonly ServiceTierDefinition[];
}): {
  combined: ServiceTierEvaluation;
  tiers: ServiceTierEvaluation[];
  directOnlySummary: OdSummary;
} {
  const {tier, wdCandidates, satCandidates, sunCandidates, tierDefs} = params;
  const combinedMeta: ServiceTierDefinition = params.combinedMeta ?? {
    slug: 'combined',
    name: 'Any train',
    tagline: 'Combined convenience',
  };

  const combPool = evaluateServicePool(
    combinedMeta,
    tier,
    wdCandidates,
    satCandidates,
    sunCandidates,
  );

  const tiers: ServiceTierEvaluation[] = tierDefs.map(
    (def) =>
      evaluateServicePool(
        def,
        tier,
        wdCandidates.filter((c) => c.serviceTier === def.slug),
        satCandidates.filter((c) => c.serviceTier === def.slug),
        sunCandidates.filter((c) => c.serviceTier === def.slug),
      ).evaluation,
  );

  const directOnlySummary = buildOdSummary(
    combPool.wdDir,
    combPool.satDir,
    combPool.sunDir,
  );

  return {combined: combPool.evaluation, tiers, directOnlySummary};
}
