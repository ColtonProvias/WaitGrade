import {modeNounsForModes} from '../design-system/tokens.js';
import {MINUTES_PER_DAY} from './constants.js';
import {
  computeHEff,
  computeWeekendPeriods,
  formatClockHhmm,
  mod1440,
  roundTo,
  summarizePeriodTiming,
  WEEKDAY_PERIOD_WINDOWS,
  WEEKEND_PERIOD_WINDOWS,
} from './headway.js';
import {
  TIER_THRESHOLDS,
  displayGradeRank,
  gradeRank,
  pickWorseDay,
} from './tiers.js';
import type {
  DisplayGrade,
  DistanceTier,
  GradeLetter,
  OdDayEvaluation,
  ServiceTierEvaluation,
  TripSnapshot,
  WeekendPeriodBreakdown,
} from './types.js';
import {formatCutoff, formatMinutes} from './units.js';

/** Service-day focus accepted by {@link explainTripGrade}. */
export type ExplainDayMode = 'weekday' | 'weekend';

/** Rider-facing explanation of a corridor's current WaitGrade and concrete steps toward the next tier. */
export interface TripGradeExplanation {
  currentGrade: DisplayGrade;
  nextGrade: DisplayGrade | null;
  nextTargetMaxHEff: number | null;
  reasons: string[];
  recommendations: string[];
}

/** Widest active-day departure gap remaining outside the overnight forgiveness window. */
export interface UnforgivenGap {
  startMin: number;
  endMin: number;
  rawLenMin: number;
  unforgivenMin: number;
  midpointMin: number;
}

interface AnalyzedDayMetrics {
  countRaw: number;
  countActive: number;
  tFastMin: number;
  wMin: number;
  mMin: number;
  wHours: number;
  activeDayText: string;
  uniformSpacing: number | null;
  widestRaw: {startMin: number; endMin: number; lenMin: number} | null;
  widestUnforgiven: UnforgivenGap | null;
}

function indefiniteArticle(n: number): 'a' | 'an' {
  const floored = Math.floor(Math.abs(n));
  if (
    floored === 8 ||
    floored === 11 ||
    floored === 18 ||
    (floored >= 80 && floored < 90)
  ) {
    return 'an';
  }
  return 'a';
}

function countActiveDepartures(
  departuresMod1440: readonly number[],
  excisedWindow: readonly [number, number] | null,
  mMin: number,
): number {
  const unique = Array.from(new Set(departuresMod1440.map((d) => mod1440(d))));
  if (unique.length === 0) {
    return 0;
  }
  if (!excisedWindow || mMin <= 1e-3) {
    return unique.length;
  }
  const eStart = mod1440(excisedWindow[0]);
  const excIntervals: Array<[number, number]> = [
    [eStart, eStart + mMin],
    [eStart + MINUTES_PER_DAY, eStart + MINUTES_PER_DAY + mMin],
    [eStart - MINUTES_PER_DAY, eStart - MINUTES_PER_DAY + mMin],
  ];
  let active = 0;
  for (const d of unique) {
    const inside = excIntervals.some(
      ([es, ee]) => d > es + 1e-4 && d < ee - 1e-4,
    );
    if (!inside) {
      active++;
    }
  }
  return active > 0 ? active : unique.length;
}

/**
 * Locates the widest raw gap and widest active-day gap remaining outside the excised
 * overnight forgiveness window for a sorted/wrapped set of departures.
 */
export function findWidestRawAndUnforgivenGaps(
  departuresMod1440: readonly number[],
  excisedWindow: readonly [number, number] | null,
  mMin: number,
): {
  widestRaw: {startMin: number; endMin: number; lenMin: number} | null;
  widestUnforgiven: UnforgivenGap | null;
} {
  const sorted = Array.from(
    new Set(departuresMod1440.map((d) => mod1440(d))),
  ).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 2) {
    return {widestRaw: null, widestUnforgiven: null};
  }

  let widestRaw: {startMin: number; endMin: number; lenMin: number} | null =
    null;
  let widestUnforgiven: UnforgivenGap | null = null;

  // Build shifted intervals of the excised window over [0, 2880)
  const excIntervals: Array<[number, number]> = [];
  if (excisedWindow && mMin > 1e-3) {
    const eStart = mod1440(excisedWindow[0]);
    excIntervals.push([eStart, eStart + mMin]);
    excIntervals.push([
      eStart + MINUTES_PER_DAY,
      eStart + MINUTES_PER_DAY + mMin,
    ]);
    excIntervals.push([
      eStart - MINUTES_PER_DAY,
      eStart - MINUTES_PER_DAY + mMin,
    ]);
  }

  for (let i = 0; i < n; i++) {
    const startMin = sorted[i];
    const nextMin = i + 1 < n ? sorted[i + 1] : sorted[0] + MINUTES_PER_DAY;
    const rawLenMin = nextMin - startMin;
    if (!widestRaw || rawLenMin > widestRaw.lenMin) {
      widestRaw = {
        startMin,
        endMin: mod1440(nextMin),
        lenMin: rawLenMin,
      };
    }

    let uncovered: Array<[number, number]> = [[startMin, nextMin]];
    for (const [es, ee] of excIntervals) {
      if (ee <= startMin || es >= nextMin) {
        continue;
      }
      const nextUncovered: Array<[number, number]> = [];
      for (const [us, ue] of uncovered) {
        if (ee <= us || es >= ue) {
          nextUncovered.push([us, ue]);
        } else {
          if (us < es) {
            nextUncovered.push([us, es]);
          }
          if (ee < ue) {
            nextUncovered.push([ee, ue]);
          }
        }
      }
      uncovered = nextUncovered;
    }

    const totalUnforgiven = uncovered.reduce(
      (sum, [s, e]) => sum + Math.max(0, e - s),
      0,
    );
    let bestSeg: [number, number] = [startMin, nextMin];
    let bestSegLen = -1;
    for (const seg of uncovered) {
      const len = seg[1] - seg[0];
      if (len > bestSegLen) {
        bestSegLen = len;
        bestSeg = seg;
      }
    }

    if (
      totalUnforgiven > 0 &&
      (!widestUnforgiven || totalUnforgiven > widestUnforgiven.unforgivenMin)
    ) {
      widestUnforgiven = {
        startMin: bestSeg[0],
        endMin: mod1440(bestSeg[1]),
        rawLenMin,
        unforgivenMin: totalUnforgiven,
        midpointMin: mod1440(bestSeg[0] + (bestSeg[1] - bestSeg[0]) / 2),
      };
    }
  }

  return {widestRaw, widestUnforgiven};
}

function nextGradeFor(
  currentGrade: DisplayGrade,
  tier: DistanceTier,
): {nextGrade: DisplayGrade | null; nextTargetMaxHEff: number | null} {
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const is247Capable = tier === 'Urban' || tier === 'Regional';
  switch (currentGrade) {
    case '—':
    case 'F':
      return {nextGrade: 'D', nextTargetMaxHEff: bounds[3][0]};
    case 'F★':
      return {nextGrade: 'D★', nextTargetMaxHEff: bounds[3][0]};
    case 'D':
      return {nextGrade: 'C', nextTargetMaxHEff: bounds[2][0]};
    case 'D★':
      return {nextGrade: 'C★', nextTargetMaxHEff: bounds[2][0]};
    case 'C':
      return {nextGrade: 'B', nextTargetMaxHEff: bounds[1][0]};
    case 'C★':
      return {nextGrade: 'B★', nextTargetMaxHEff: bounds[1][0]};
    case 'B':
      return {nextGrade: 'A', nextTargetMaxHEff: bounds[0][0]};
    case 'B★':
      return {nextGrade: 'A★', nextTargetMaxHEff: bounds[0][0]};
    case 'A':
      return is247Capable
        ? {nextGrade: 'A★', nextTargetMaxHEff: bounds[0][0]}
        : {nextGrade: null, nextTargetMaxHEff: null};
    case 'A★':
    default:
      return {nextGrade: null, nextTargetMaxHEff: null};
  }
}

function tierBandText(
  grade: DisplayGrade,
  tier: DistanceTier,
): {label: string; upperBound: number | null} {
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const idx = ['A', 'B', 'C', 'D'].indexOf(grade.replace('★', ''));
  if (idx === 0) {
    return {label: formatCutoff('≤', bounds[0][0]), upperBound: bounds[0][0]};
  }
  if (idx > 0) {
    const [lo, hi] = [bounds[idx - 1][0], bounds[idx][0]];
    return {label: `> ${lo}–${hi} min`, upperBound: hi};
  }
  return {label: formatCutoff('>', bounds[3][0]), upperBound: null};
}

function analyzeDayMetrics(
  day: OdDayEvaluation,
  tFastMin: number,
  fallbackWMin: number,
): AnalyzedDayMetrics {
  const countRaw = day.countRaw;
  const wMin = day.wMin > 0 ? day.wMin : fallbackWMin;
  const mMin = day.mMin >= 0 ? day.mMin : Math.max(0, MINUTES_PER_DAY - wMin);
  const countActive =
    typeof day.countActive === 'number'
      ? day.countActive
      : countActiveDepartures(day.departuresMod1440, day.excisedWindow, mMin);
  const wHours = roundTo(wMin / 60, 1);
  const activeDayText = `${indefiniteArticle(wHours)} ${wHours} hr active day`;
  const uniformSpacing =
    countActive >= 1 ? roundTo(wMin / countActive, 1) : null;
  const {widestRaw, widestUnforgiven} = findWidestRawAndUnforgivenGaps(
    day.departuresMod1440,
    day.excisedWindow,
    mMin,
  );
  return {
    countRaw,
    countActive,
    tFastMin,
    wMin,
    mMin,
    wHours,
    activeDayText,
    uniformSpacing,
    widestRaw,
    widestUnforgiven,
  };
}

function appendBunchingReason(
  reasons: string[],
  metrics: AnalyzedDayMetrics,
  hEff: number | null,
  bindingLabel?: string,
  modePlural = 'trains',
): void {
  const {countRaw, countActive, uniformSpacing} = metrics;
  const isBunched =
    countActive >= 3 &&
    hEff !== null &&
    uniformSpacing !== null &&
    hEff > uniformSpacing * 1.25 &&
    hEff - uniformSpacing >= 1.5;
  if (!isBunched || hEff === null || uniformSpacing === null) {
    return;
  }
  const penaltyMin = roundTo(hEff - uniformSpacing, 1);
  const activeLabel =
    countActive === countRaw ? modePlural : `active-day ${modePlural}`;
  const subject = bindingLabel
    ? `Uneven ${bindingLabel} departures`
    : 'Uneven departures';
  const penaltyNoun = bindingLabel
    ? 'spacing penalty'
    : 'effective-spacing penalty';
  reasons.push(
    `${subject} add ~${penaltyMin} min ${penaltyNoun}: ${countActive} evenly spaced ${activeLabel} would run every ~${uniformSpacing} min instead of ${formatMinutes(hEff, {approx: true})}.`,
  );
}

function appendWidestGapReason(
  reasons: string[],
  metrics: AnalyzedDayMetrics,
  hEff: number | null,
  targetRef: number,
  bindingLabel?: string,
): void {
  const {countRaw, widestUnforgiven, mMin} = metrics;
  if (
    countRaw >= 2 &&
    widestUnforgiven &&
    widestUnforgiven.unforgivenMin >= 20 &&
    hEff !== null &&
    widestUnforgiven.unforgivenMin > Math.min(hEff, targetRef) * 1.35
  ) {
    const scope = bindingLabel ? ` ${bindingLabel}` : '';
    reasons.push(
      `Widest counted${scope} service lull is ~${Math.round(widestUnforgiven.unforgivenMin)} min (${formatClockHhmm(widestUnforgiven.startMin)}–${formatClockHhmm(widestUnforgiven.endMin)}) outside the ${roundTo(mMin / 60, 1)} hr overnight forgiveness window.`,
    );
  }
}

function appendOvernightStarRec(
  recommendations: string[],
  metrics: AnalyzedDayMetrics,
  day: OdDayEvaluation,
  currentGrade: DisplayGrade,
  starLimitMin: number,
  bindingLabel?: string,
): void {
  const overnightGapText = metrics.widestRaw
    ? `${Math.round(metrics.widestRaw.lenMin)} min gap (${formatClockHhmm(metrics.widestRaw.startMin)}–${formatClockHhmm(metrics.widestRaw.endMin)})`
    : `${Math.round(day.maxRawGapMin)} min max gap`;
  if (bindingLabel) {
    recommendations.push(
      `Eliminate ${bindingLabel}'s overnight ${overnightGapText} (keeping consecutive gaps ${formatCutoff('≤', starLimitMin)} on both Sat and Sun) to earn ${currentGrade}★ (24/7).`,
    );
  } else {
    recommendations.push(
      `Eliminate the overnight ${overnightGapText} so consecutive departures never exceed ${starLimitMin} min to earn ${currentGrade}★ (24/7).`,
    );
  }
}

function appendFrequencyUpgradeRec(
  recommendations: string[],
  metrics: AnalyzedDayMetrics,
  nextGrade: DisplayGrade,
  nextTargetMaxHEff: number,
  opts: {bothMissing?: boolean; bindingLabel?: string; modePlural?: string},
): void {
  const {countRaw, countActive, wMin, wHours, uniformSpacing} = metrics;
  const {bothMissing = false, bindingLabel, modePlural = 'trains'} = opts;
  const neededCount = Math.max(1, Math.ceil(wMin / nextTargetMaxHEff));
  const extraNeeded = Math.max(1, neededCount - countActive);
  const gradeTarget = bindingLabel ? `WE ${nextGrade}` : nextGrade;
  const keep247 = nextGrade.includes('★') ? ' while keeping 24/7 coverage' : '';

  if (bothMissing) {
    recommendations.push(
      `Launch Saturday and Sunday service with at least ${neededCount} evenly spaced trips per day (every ${formatCutoff('≤', nextTargetMaxHEff)} across the ${wHours} hr active day) to reach ${gradeTarget}.`,
    );
    return;
  }

  if (
    countActive >= 2 &&
    uniformSpacing !== null &&
    uniformSpacing <= nextTargetMaxHEff + 1e-6
  ) {
    if (bindingLabel) {
      const tripScope =
        countActive === countRaw ? bindingLabel : `active-day ${bindingLabel}`;
      recommendations.push(
        `Evenly re-space the existing ${countActive} ${tripScope} departures (every ~${uniformSpacing} min across the ${wHours} hr active day) to lift WE toward ${nextGrade} (${formatCutoff('≤', nextTargetMaxHEff)}) without adding ${modePlural}${keep247}.`,
      );
    } else {
      const tripScope =
        countActive === countRaw ? 'weekday' : 'active-day weekday';
      recommendations.push(
        `Evenly re-space the existing ${countActive} ${tripScope} departures (every ~${uniformSpacing} min across the ${wHours} hr active day) to reach ${nextGrade} (${formatCutoff('≤', nextTargetMaxHEff)}) without adding ${modePlural}${keep247}.`,
      );
    }
    return;
  }

  if (bindingLabel) {
    recommendations.push(
      countActive === 0
        ? `Introduce ${bindingLabel} service with at least ${neededCount} evenly spaced trips across the ${wHours} hr active day (every ${formatCutoff('≤', nextTargetMaxHEff)}) to reach ${gradeTarget}.`
        : `Run ~${neededCount} evenly spaced ${bindingLabel} trips (+${extraNeeded} over current ${countActive}${countActive === countRaw ? '' : ' active-day'}, every ${formatCutoff('≤', nextTargetMaxHEff)} across the ${wHours} hr active day) to reach ${gradeTarget}${keep247}.`,
    );
  } else {
    recommendations.push(
      countActive === 0
        ? `Run at least ${neededCount} evenly spaced weekday trips across the ${wHours} hr active day (every ${formatCutoff('≤', nextTargetMaxHEff)}) to reach ${nextGrade}.`
        : `Run ~${neededCount} evenly spaced weekday trips (+${extraNeeded} over current ${countActive}${countActive === countRaw ? '' : ' active-day'}, every ${formatCutoff('≤', nextTargetMaxHEff)} across the ${wHours} hr active day) to reach ${nextGrade}${keep247}.`,
    );
  }
}

function appendMidpointSimulationRec(
  recommendations: string[],
  metrics: AnalyzedDayMetrics,
  day: OdDayEvaluation,
  hEff: number | null,
  tier: DistanceTier,
  nextGrade: DisplayGrade,
  nextTargetMaxHEff: number,
  bindingLabel?: string,
): void {
  const {countRaw, widestUnforgiven, tFastMin} = metrics;
  if (
    countRaw < 2 ||
    hEff === null ||
    !widestUnforgiven ||
    widestUnforgiven.unforgivenMin < 20
  ) {
    return;
  }
  const simulated = computeHEff(
    [...day.departuresMod1440, widestUnforgiven.midpointMin],
    tFastMin,
    tier,
  );
  if (
    simulated.hEff !== null &&
    (hEff - simulated.hEff >= 1.0 || (hEff - simulated.hEff) / hEff >= 0.1)
  ) {
    const reachesNext = simulated.hEff <= nextTargetMaxHEff + 1e-6;
    const tripDesc = bindingLabel
      ? `Adding 1 ${bindingLabel} trip`
      : 'Adding 1 trip';
    const spacingDesc = bindingLabel
      ? `${bindingLabel} spacing`
      : 'effective spacing';
    recommendations.push(
      `${tripDesc} at ${formatClockHhmm(widestUnforgiven.midpointMin)} inside the ${formatClockHhmm(widestUnforgiven.startMin)}–${formatClockHhmm(widestUnforgiven.endMin)} lull cuts ${spacingDesc} from ${formatMinutes(hEff, {approx: true})} to ~${roundTo(simulated.hEff, 1)} min${reachesNext ? ` (reaching ${nextGrade})` : ''}.`,
    );
  }
}

function explainWeekendGrade(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
  starLimitMin: number,
): TripGradeExplanation {
  const tier = trip.tier;
  const modePlural = modeNounsForModes(trip.modes).plural;
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const sum = activeTier.summary;
  const sat = activeTier.saturday;
  const sun = activeTier.sunday;
  const picked = pickWorseDay(sat, sun);
  const satIsWorse =
    sum.weekendGrade === 'A' && sat.is247 !== sun.is247
      ? !sat.is247
      : picked === sat;
  const bindingDay = satIsWorse ? sat : sun;
  const satRank = displayGradeRank(sat.displayGrade);
  const sunRank = displayGradeRank(sun.displayGrade);
  const bindingLabel = satIsWorse ? 'Saturday' : 'Sunday';
  const otherDay = satIsWorse ? sun : sat;
  const otherLabel = satIsWorse ? 'Sunday' : 'Saturday';
  const bothMissing = sat.displayGrade === '—' && sun.displayGrade === '—';

  const currentGrade = sum.weekendGrade;
  const {nextGrade, nextTargetMaxHEff} = nextGradeFor(currentGrade, tier);
  const isOvernightGapMiss = currentGrade === 'A' && nextGrade === 'A★';
  const tFastMin = bindingDay.tFastMin || activeTier.weekday.tFastMin || 0;
  const fallbackWMin =
    otherDay.wMin > 0
      ? otherDay.wMin
      : activeTier.weekday.wMin > 0
        ? activeTier.weekday.wMin
        : Math.max(720, 1080 - tFastMin);
  const metrics = analyzeDayMetrics(bindingDay, tFastMin, fallbackWMin);
  const hEff =
    bindingDay.hEff ?? (satRank === sunRank ? sum.weekendHEff : null);

  const reasons: string[] = [];
  const recommendations: string[] = [];

  if (bothMissing) {
    reasons.push(
      `0 scheduled Saturday or Sunday departures — ${tier} service needs effective spacing ${formatCutoff('≤', bounds[3][0])} on both days for grade D.`,
    );
  } else if (currentGrade === '—' || metrics.countRaw === 0 || hEff === null) {
    const otherNote =
      otherDay.displayGrade !== '—'
        ? ` (while ${otherLabel} scores ${otherDay.displayGrade}${otherDay.hEff !== null ? ` at ${formatMinutes(otherDay.hEff, {approx: true})}` : ''})`
        : '';
    reasons.push(
      `0 scheduled ${bindingLabel} departures${otherNote}, capping the combined weekend rating at WE —.`,
    );
  } else if (isOvernightGapMiss) {
    reasons.push(
      `${bindingLabel} sets the weekend floor at ${formatMinutes(hEff, {approx: true})} (${metrics.countRaw} ${metrics.countRaw === 1 ? 'trip' : 'trips'} in ${metrics.activeDayText}), meeting ${tier} A — misses 24/7 ★ because ${bindingLabel}'s longest overnight gap is ~${Math.round(bindingDay.maxRawGapMin)} min (needs ${formatCutoff('≤', starLimitMin)}).`,
    );
  } else if (nextTargetMaxHEff !== null) {
    const band = tierBandText(currentGrade, tier);
    const bothEqual =
      sat.displayGrade === sun.displayGrade &&
      sat.hEff !== null &&
      sun.hEff !== null &&
      Math.abs(sat.hEff - sun.hEff) < 1;
    if (metrics.countRaw === 1) {
      const weScope = bothEqual
        ? 'Once-daily Saturday & Sunday service'
        : `Once-daily ${bindingLabel} service`;
      reasons.push(
        `${weScope} (1 trip across ${metrics.activeDayText} scores ${formatMinutes(hEff, {approx: true, integer: true})} effective spacing; ${tier} ${currentGrade}: ${band.label}, ${nextGrade} starts at ${formatCutoff('≤', nextTargetMaxHEff)}).`,
      );
    } else {
      const scope = bothEqual
        ? `Saturday and Sunday each score ${currentGrade}`
        : `${bindingLabel} sets the weekend rating at ${currentGrade}`;
      reasons.push(
        `${scope}: effective spacing is ${formatMinutes(hEff, {approx: true})} across ${metrics.countRaw} trips in ${metrics.activeDayText} (${tier} ${currentGrade}: ${band.label}; ${nextGrade} starts at ${formatCutoff('≤', nextTargetMaxHEff)}).`,
      );
    }
  } else {
    reasons.push(
      `Both Saturday and Sunday meet ${tier}'s top ${currentGrade} band (${formatCutoff('≤', bounds[0][0])}; ${bindingLabel} ${formatMinutes(hEff, {approx: true})} across ${metrics.countRaw} trips).`,
    );
  }

  if (
    sat.displayGrade !== '—' &&
    sun.displayGrade !== '—' &&
    reasons.length < 4 &&
    (sat.displayGrade !== sun.displayGrade ||
      (sat.hEff !== null &&
        sun.hEff !== null &&
        Math.abs(sat.hEff - sun.hEff) >= 3))
  ) {
    reasons.push(
      `${otherLabel} runs stronger at ${otherDay.displayGrade}${otherDay.hEff !== null ? ` (${formatMinutes(otherDay.hEff, {approx: true})}, ${otherDay.countRaw} trips)` : ''}, while ${bindingLabel} is ${bindingDay.displayGrade}${hEff !== null ? ` (${formatMinutes(hEff, {approx: true})}, ${metrics.countRaw} trips)` : ''}.`,
    );
  }

  if (
    reasons.length < 4 &&
    currentGrade !== '—' &&
    sum.weekdayGrade !== '—' &&
    displayGradeRank(currentGrade) > displayGradeRank(sum.weekdayGrade)
  ) {
    reasons.push(
      `Weekend service drops below weekdays (WD ${sum.weekdayGrade}${sum.weekdayHEff !== null ? ` at ${formatMinutes(sum.weekdayHEff, {approx: true})}` : ''}) down to WE ${currentGrade}.`,
    );
  }

  let wkPeriods: WeekendPeriodBreakdown | null = null;
  const toBase = (g: string): GradeLetter =>
    (g.replace('★', '') || 'F') as GradeLetter;
  if (
    reasons.length < 4 &&
    currentGrade !== '—' &&
    bindingDay.departuresMod1440.length > 0
  ) {
    wkPeriods = computeWeekendPeriods(bindingDay.departuresMod1440, tier);
    if (wkPeriods.midday.grade !== '—' && wkPeriods.evening.grade === '—') {
      reasons.push(
        `${bindingLabel} evening service ends early: no departures scheduled after 18:00.`,
      );
    } else if (
      wkPeriods.midday.grade !== '—' &&
      wkPeriods.evening.grade !== '—' &&
      gradeRank(toBase(wkPeriods.midday.grade)) -
        gradeRank(toBase(wkPeriods.evening.grade)) >=
        1
    ) {
      const evTiming = summarizePeriodTiming(
        bindingDay.departuresMod1440,
        WEEKEND_PERIOD_WINDOWS.evening[0],
        WEEKEND_PERIOD_WINDOWS.evening[1],
      );
      if (evTiming.kind === 'ends-early' && evTiming.lastHhmm) {
        reasons.push(
          `${bindingLabel} evening service ends early at ${evTiming.lastHhmm} (${wkPeriods.evening.grade}; ${wkPeriods.evening.count} ${wkPeriods.evening.count === 1 ? 'trip' : 'trips'} after 18:00).`,
        );
      } else {
        reasons.push(
          `${bindingLabel} evening service trails daytime: drops from ${wkPeriods.midday.grade} midday to ${wkPeriods.evening.grade}${wkPeriods.evening.hEff !== null ? ` (${formatMinutes(wkPeriods.evening.hEff, {approx: true})})` : ''} after 18:00.`,
        );
      }
    }
  }

  if (reasons.length < 4) {
    appendBunchingReason(reasons, metrics, hEff, bindingLabel, modePlural);
  }
  if (reasons.length < 4) {
    appendWidestGapReason(
      reasons,
      metrics,
      hEff,
      nextTargetMaxHEff ?? bounds[0][0],
      bindingLabel,
    );
  }

  if (
    reasons.length < 4 &&
    wkPeriods !== null &&
    wkPeriods.midday.grade !== '—'
  ) {
    if (wkPeriods.morning.grade === '—') {
      reasons.push(
        `${bindingLabel} morning service starts late: no departures scheduled during 06:00–09:00.`,
      );
    } else if (
      gradeRank(toBase(wkPeriods.midday.grade)) -
        gradeRank(toBase(wkPeriods.morning.grade)) >=
      1
    ) {
      const amTiming = summarizePeriodTiming(
        bindingDay.departuresMod1440,
        WEEKEND_PERIOD_WINDOWS.morning[0],
        WEEKEND_PERIOD_WINDOWS.morning[1],
      );
      if (amTiming.kind === 'starts-late' && amTiming.firstHhmm) {
        reasons.push(
          `${bindingLabel} morning service starts late at ${amTiming.firstHhmm} (${wkPeriods.morning.grade}; ${wkPeriods.morning.count} ${wkPeriods.morning.count === 1 ? 'trip' : 'trips'} during 06:00–09:00 vs. ${wkPeriods.midday.grade} midday).`,
        );
      } else {
        reasons.push(
          `${bindingLabel} morning service trails daytime: ${wkPeriods.morning.grade}${wkPeriods.morning.hEff !== null ? ` (${formatMinutes(wkPeriods.morning.hEff, {approx: true})})` : ''} during 06:00–09:00 vs. ${wkPeriods.midday.grade} midday.`,
        );
      }
    }
  }

  if (isOvernightGapMiss) {
    appendOvernightStarRec(
      recommendations,
      metrics,
      bindingDay,
      currentGrade,
      starLimitMin,
      bindingLabel,
    );
  } else if (nextGrade !== null && nextTargetMaxHEff !== null) {
    appendFrequencyUpgradeRec(
      recommendations,
      metrics,
      nextGrade,
      nextTargetMaxHEff,
      {bothMissing, bindingLabel, modePlural},
    );
    appendMidpointSimulationRec(
      recommendations,
      metrics,
      bindingDay,
      hEff,
      tier,
      nextGrade,
      nextTargetMaxHEff,
      bindingLabel,
    );

    if (
      recommendations.length < 3 &&
      otherDay.displayGrade !== '—' &&
      displayGradeRank(otherDay.displayGrade) > displayGradeRank(nextGrade)
    ) {
      recommendations.push(
        `Also keep ${otherLabel} (currently ${otherDay.displayGrade}) at or under ${formatCutoff('≤', nextTargetMaxHEff)} so both weekend days qualify for WE ${nextGrade}.`,
      );
    } else if (
      recommendations.length < 3 &&
      currentGrade !== '—' &&
      sum.weekdayGrade !== '—' &&
      displayGradeRank(currentGrade) > displayGradeRank(sum.weekdayGrade)
    ) {
      recommendations.push(
        `Match weekday service levels (${sum.weekdayGrade}) on Saturday and Sunday for a consistent DAILY ${sum.weekdayGrade} rating.`,
      );
    }
  }

  if (recommendations.length === 0) {
    recommendations.push(
      `Already at ${tier}'s highest weekend rating (${currentGrade}) — keep Saturday and Sunday intervals even.`,
    );
  }

  return {
    currentGrade,
    nextGrade,
    nextTargetMaxHEff,
    reasons: reasons.slice(0, 4),
    recommendations: recommendations.slice(0, 3),
  };
}

function explainWeekdayGrade(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
  starLimitMin: number,
): TripGradeExplanation {
  const tier = trip.tier;
  const modePlural = modeNounsForModes(trip.modes).plural;
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const sum = activeTier.summary;
  const wd = activeTier.weekday;
  const currentGrade = sum.weekdayGrade;
  const {nextGrade, nextTargetMaxHEff} = nextGradeFor(currentGrade, tier);
  const isOvernightGapMiss = currentGrade === 'A' && nextGrade === 'A★';

  const tFastMin = wd.tFastMin || 0;
  const metrics = analyzeDayMetrics(
    wd,
    tFastMin,
    Math.max(720, 1080 - tFastMin),
  );
  const hEff = sum.weekdayHEff ?? wd.hEff;

  const reasons: string[] = [];
  const recommendations: string[] = [];

  if (currentGrade === '—' || metrics.countRaw === 0 || hEff === null) {
    reasons.push(
      `0 scheduled weekday departures — ${tier} service needs effective spacing ${formatCutoff('≤', bounds[3][0])} for grade D.`,
    );
  } else if (isOvernightGapMiss) {
    reasons.push(
      `Effective weekday spacing is ${formatMinutes(hEff, {approx: true})} (${metrics.countRaw} ${metrics.countRaw === 1 ? 'trip' : 'trips'} in ${metrics.activeDayText}), meeting ${tier} A (${formatCutoff('≤', bounds[0][0])}) — misses 24/7 ★ because the longest overnight gap is ~${Math.round(wd.maxRawGapMin)} min (needs ${formatCutoff('≤', starLimitMin)}).`,
    );
  } else if (nextTargetMaxHEff !== null) {
    const band = tierBandText(currentGrade, tier);
    if (metrics.countRaw === 1) {
      reasons.push(
        `Once-daily weekday service (1 trip across ${metrics.activeDayText} scores ${formatMinutes(hEff, {approx: true, integer: true})} effective spacing; ${tier} ${currentGrade}: ${band.label}, ${nextGrade} starts at ${formatCutoff('≤', nextTargetMaxHEff)}).`,
      );
    } else {
      reasons.push(
        `Effective weekday spacing is ${formatMinutes(hEff, {approx: true})} across ${metrics.countRaw} trips in ${metrics.activeDayText} (${tier} ${currentGrade}: ${band.label}; ${nextGrade} starts at ${formatCutoff('≤', nextTargetMaxHEff)}).`,
      );
    }
  } else {
    reasons.push(
      `Effective weekday spacing is ${formatMinutes(hEff, {approx: true})} across ${metrics.countRaw} ${metrics.countRaw === 1 ? 'trip' : 'trips'} in ${metrics.activeDayText} — already at ${tier}'s top ${currentGrade} band (${formatCutoff('≤', bounds[0][0])}).`,
    );
  }

  appendBunchingReason(reasons, metrics, hEff, undefined, modePlural);
  appendWidestGapReason(
    reasons,
    metrics,
    hEff,
    nextTargetMaxHEff ?? bounds[0][0],
  );

  if (
    activeTier.weekdayPeriods &&
    currentGrade !== '—' &&
    metrics.countRaw > 1
  ) {
    const {amPeak, midday, pmPeak, evening} = activeTier.weekdayPeriods;
    const toBase = (g: string): GradeLetter =>
      (g.replace('★', '') || 'F') as GradeLetter;
    if (
      midday.grade !== '—' &&
      amPeak.grade !== '—' &&
      pmPeak.grade !== '—' &&
      reasons.length < 4
    ) {
      const midBaseRank = gradeRank(toBase(midday.grade));
      const amBaseRank = gradeRank(toBase(amPeak.grade));
      const pmBaseRank = gradeRank(toBase(pmPeak.grade));
      if (Math.max(amBaseRank, pmBaseRank) - midBaseRank >= 1) {
        const bestPeakLabel =
          displayGradeRank(amPeak.grade) <= displayGradeRank(pmPeak.grade)
            ? `AM ${amPeak.grade}`
            : `PM ${pmPeak.grade}`;
        reasons.push(
          `Frequency drops outside rush hours: peak is ${bestPeakLabel}, while Midday drops to ${midday.grade}${midday.hEff !== null ? ` (${formatMinutes(midday.hEff, {approx: true})})` : ''}.`,
        );
      }
    } else if (
      midday.grade === '—' &&
      (amPeak.grade !== '—' || pmPeak.grade !== '—') &&
      reasons.length < 4
    ) {
      const peakParts: string[] = [];
      if (amPeak.grade !== '—') {
        const showAmHEff =
          amPeak.hEff !== null && !(amPeak.count === 1 && amPeak.hEff >= 360);
        peakParts.push(
          `AM ${amPeak.grade}${showAmHEff && amPeak.hEff !== null ? ` (${formatMinutes(amPeak.hEff, {approx: true})})` : ''}`,
        );
      }
      if (pmPeak.grade !== '—') {
        const showPmHEff =
          pmPeak.hEff !== null && !(pmPeak.count === 1 && pmPeak.hEff >= 360);
        peakParts.push(
          `PM ${pmPeak.grade}${showPmHEff && pmPeak.hEff !== null ? ` (${formatMinutes(pmPeak.hEff, {approx: true})})` : ''}`,
        );
      }
      reasons.push(
        `Peak-only schedule: no midday service (${peakParts.join(', ')}).`,
      );
    }

    if (reasons.length < 4) {
      const daytimeActive = [
        amPeak.grade !== '—' ? gradeRank(toBase(amPeak.grade)) : -1,
        midday.grade !== '—' ? gradeRank(toBase(midday.grade)) : -1,
        pmPeak.grade !== '—' ? gradeRank(toBase(pmPeak.grade)) : -1,
      ];
      const maxDayRank = Math.max(...daytimeActive);
      if (maxDayRank >= 0 && evening.grade === '—') {
        reasons.push(
          'Evening service ends early: no weekday departures during 19:00–23:00.',
        );
      } else if (
        maxDayRank >= 0 &&
        evening.grade !== '—' &&
        maxDayRank - gradeRank(toBase(evening.grade)) >= 1
      ) {
        const evTiming = summarizePeriodTiming(
          wd.departuresMod1440,
          WEEKDAY_PERIOD_WINDOWS.evening[0],
          WEEKDAY_PERIOD_WINDOWS.evening[1],
        );
        if (evTiming.kind === 'ends-early' && evTiming.lastHhmm) {
          reasons.push(
            `Evening service ends early at ${evTiming.lastHhmm} (${evening.grade}; ${evening.count} ${evening.count === 1 ? 'trip' : 'trips'} in 19:00–23:00).`,
          );
        } else {
          reasons.push(
            `Evening service trails daytime: 19:00–23:00 drops to ${evening.grade}${evening.hEff !== null ? ` (${formatMinutes(evening.hEff, {approx: true})})` : ''}.`,
          );
        }
      }
    }
  }

  if (
    activeTier.slug === 'combined' &&
    trip.transferSummary &&
    reasons.length < 4
  ) {
    if (
      sum.directWeekdayGrade !== '—' &&
      sum.directWeekdayGrade !== currentGrade &&
      sum.directWeekdayHEff !== null
    ) {
      reasons.push(
        `Direct single-seat service alone scores WD ${sum.directWeekdayGrade} (${formatMinutes(sum.directWeekdayHEff, {approx: true})}); timed transfers raise the route grade.`,
      );
    } else if (trip.transferSummary.bottleneckNote) {
      reasons.push(trip.transferSummary.bottleneckNote);
    }
  }

  if (
    sum.weekendGrade !== currentGrade &&
    reasons.length < 4 &&
    currentGrade !== '—'
  ) {
    if (sum.weekendGrade === '—') {
      reasons.push(`No weekend ${modePlural} operate on this corridor (WE —).`);
    } else if (
      displayGradeRank(sum.weekendGrade) > displayGradeRank(currentGrade)
    ) {
      const bindingWeDay = pickWorseDay(activeTier.saturday, activeTier.sunday);
      const bindingWeLabel =
        bindingWeDay === activeTier.saturday ? 'Saturday' : 'Sunday';
      const weMorningTiming = summarizePeriodTiming(
        bindingWeDay.departuresMod1440,
        WEEKEND_PERIOD_WINDOWS.morning[0],
        WEEKEND_PERIOD_WINDOWS.morning[1],
      );
      if (
        weMorningTiming.kind === 'starts-late' &&
        weMorningTiming.firstHhmm &&
        sum.weekendHEff !== null
      ) {
        reasons.push(
          `Weekend service trails weekdays at WE ${sum.weekendGrade} (${formatMinutes(sum.weekendHEff, {approx: true})} effective spacing; ${bindingWeLabel} starts at ${weMorningTiming.firstHhmm}).`,
        );
      } else {
        reasons.push(
          `Weekend service trails weekdays at WE ${sum.weekendGrade}${sum.weekendHEff !== null ? ` (${formatMinutes(sum.weekendHEff, {approx: true})} effective spacing)` : ''}.`,
        );
      }
    }
  }

  if (isOvernightGapMiss) {
    appendOvernightStarRec(
      recommendations,
      metrics,
      wd,
      currentGrade,
      starLimitMin,
    );
  } else if (nextGrade !== null && nextTargetMaxHEff !== null) {
    appendFrequencyUpgradeRec(
      recommendations,
      metrics,
      nextGrade,
      nextTargetMaxHEff,
      {modePlural},
    );
    appendMidpointSimulationRec(
      recommendations,
      metrics,
      wd,
      hEff,
      tier,
      nextGrade,
      nextTargetMaxHEff,
    );

    if (
      activeTier.slug === 'combined' &&
      trip.transferSummary &&
      trip.transferSummary.typicalTransfers > 0 &&
      trip.transferSummary.representativeLegs.length > 0
    ) {
      const targetRank = displayGradeRank(nextGrade);
      const bottleneckLeg = [...trip.transferSummary.representativeLegs]
        .filter((l) => l.wdGrade && displayGradeRank(l.wdGrade) > targetRank)
        .sort(
          (a, b) =>
            displayGradeRank(b.wdGrade ?? '—') -
              displayGradeRank(a.wdGrade ?? '—') ||
            (b.wdHEff ?? 0) - (a.wdHEff ?? 0),
        )[0];
      if (bottleneckLeg?.wdGrade) {
        const legSpacing =
          bottleneckLeg.wdHEff !== undefined
            ? ` · ${formatMinutes(bottleneckLeg.wdHEff, {approx: true})}`
            : '';
        recommendations.push(
          `Increase frequency on bottleneck leg ${bottleneckLeg.operator} ${bottleneckLeg.serviceName} (${bottleneckLeg.fromStopName} → ${bottleneckLeg.toStopName}, currently WD ${bottleneckLeg.wdGrade}${legSpacing}) to improve overall trip convenience.`,
        );
      }
    }
  }

  if (
    recommendations.length < 3 &&
    currentGrade !== '—' &&
    sum.weekendGrade !== currentGrade
  ) {
    if (sum.weekendGrade === '—') {
      recommendations.push(
        `Add weekend service (currently no weekend ${modePlural}) to achieve a full-week DAILY rating.`,
      );
    } else if (
      displayGradeRank(sum.weekendGrade) > displayGradeRank(currentGrade)
    ) {
      recommendations.push(
        `Match weekday frequency on weekends (currently WE ${sum.weekendGrade}) for a consistent DAILY ${currentGrade} rating.`,
      );
    }
  }

  if (recommendations.length === 0) {
    recommendations.push(
      `Already at ${tier}'s highest rating (${currentGrade}) — keep intervals even and avoid schedule gaps.`,
    );
  }

  return {
    currentGrade,
    nextGrade,
    nextTargetMaxHEff,
    reasons: reasons.slice(0, 4),
    recommendations: recommendations.slice(0, 3),
  };
}

/**
 * Generates up to 4 diagnostic reasons behind `activeTier`'s current WaitGrade and
 * up to 3 concrete schedule improvements to reach the next grade (or `A★` for 24/7).
 *
 * Contract:
 * - In `'weekend'` mode, evaluates the worse (binding) day of Saturday and Sunday.
 * - Uses {@link computeHEff} to simulate adding 1 trip at the widest un-forgiven gap midpoint.
 * - Returns `nextGrade: null` and `nextTargetMaxHEff: null` when already at the tier's ceiling.
 */
export function explainTripGrade(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
  dayMode: ExplainDayMode = 'weekday',
): TripGradeExplanation {
  const starLimitMin = trip.tier === 'Urban' ? 30 : 60;
  return dayMode === 'weekend'
    ? explainWeekendGrade(trip, activeTier, starLimitMin)
    : explainWeekdayGrade(trip, activeTier, starLimitMin);
}
