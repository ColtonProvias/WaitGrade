import {computeHEff, mod1440, roundTo} from './headway.js';
import {TIER_THRESHOLDS, displayGradeRank, gradeRank} from './tiers.js';
import type {
  DisplayGrade,
  DistanceTier,
  GradeLetter,
  ServiceTierEvaluation,
  TripSnapshot,
} from './types.js';

/** Rider-facing explanation of a corridor's current WaitGrade and concrete steps toward the next tier. */
export interface TripGradeExplanation {
  currentGrade: DisplayGrade;
  nextGrade: DisplayGrade | null;
  nextTargetMaxHEff: number | null;
  reasons: string[];
  recommendations: string[];
}

function fmtClock(min: number): string {
  const m = Math.round(mod1440(min)) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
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
    [eStart + 1440, eStart + 1440 + mMin],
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

interface UnforgivenGap {
  startMin: number;
  endMin: number;
  rawLenMin: number;
  unforgivenMin: number;
  midpointMin: number;
}

function findWidestRawAndUnforgivenGaps(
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
    excIntervals.push([eStart + 1440, eStart + 1440 + mMin]);
    excIntervals.push([eStart - 1440, eStart - 1440 + mMin]);
  }

  for (let i = 0; i < n; i++) {
    const startMin = sorted[i];
    const nextMin = i + 1 < n ? sorted[i + 1] : sorted[0] + 1440;
    const rawLenMin = nextMin - startMin;
    if (!widestRaw || rawLenMin > widestRaw.lenMin) {
      widestRaw = {
        startMin,
        endMin: mod1440(nextMin),
        lenMin: rawLenMin,
      };
    }

    // Subtract overlap with excised window intervals to isolate remaining gap segments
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
  const bounds = TIER_THRESHOLDS[tier].bounds; // [[A,'A'],[B,'B'],[C,'C'],[D,'D']]
  const is247Capable = tier === 'Urban' || tier === 'Regional';
  switch (currentGrade) {
    case '—':
    case 'F':
    case 'F★':
      return {nextGrade: 'D', nextTargetMaxHEff: bounds[3][0]};
    case 'D':
    case 'D★':
      return {nextGrade: 'C', nextTargetMaxHEff: bounds[2][0]};
    case 'C':
    case 'C★':
      return {nextGrade: 'B', nextTargetMaxHEff: bounds[1][0]};
    case 'B':
    case 'B★':
      return {nextGrade: 'A', nextTargetMaxHEff: bounds[0][0]};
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
  const base = grade.replace('★', '');
  if (base === 'A') {
    return {label: `≤ ${bounds[0][0]}m`, upperBound: bounds[0][0]};
  }
  if (base === 'B') {
    return {
      label: `>${bounds[0][0]}–${bounds[1][0]}m`,
      upperBound: bounds[1][0],
    };
  }
  if (base === 'C') {
    return {
      label: `>${bounds[1][0]}–${bounds[2][0]}m`,
      upperBound: bounds[2][0],
    };
  }
  if (base === 'D') {
    return {
      label: `>${bounds[2][0]}–${bounds[3][0]}m`,
      upperBound: bounds[3][0],
    };
  }
  return {label: `>${bounds[3][0]}m`, upperBound: null};
}

/**
 * Generates concise reasons behind a trip option's WaitGrade and actionable
 * recommendations for reaching the next higher grade tier.
 */
export function explainTripGrade(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
): TripGradeExplanation {
  const tier = trip.tier;
  const bounds = TIER_THRESHOLDS[tier].bounds;
  const wd = activeTier.weekday;
  const sum = activeTier.summary;
  const currentGrade = sum.weekdayGrade;
  const {nextGrade, nextTargetMaxHEff} = nextGradeFor(currentGrade, tier);

  const countRaw = wd.countRaw;
  const tFastMin = wd.tFastMin || 0;
  const wMin = wd.wMin > 0 ? wd.wMin : Math.max(720, 1080 - tFastMin);
  const mMin = wd.mMin >= 0 ? wd.mMin : Math.max(0, 1440 - wMin);
  const countActive = countActiveDepartures(
    wd.departuresMod1440,
    wd.excisedWindow,
    mMin,
  );
  const wHours = roundTo(wMin / 60, 1);
  const hEff = sum.weekdayHEff ?? wd.hEff;

  const {widestRaw, widestUnforgiven} = findWidestRawAndUnforgivenGaps(
    wd.departuresMod1440,
    wd.excisedWindow,
    mMin,
  );

  const reasons: string[] = [];
  const recommendations: string[] = [];
  const starLimitMin = tier === 'Urban' ? 30 : 60;
  const activeDayText = `${indefiniteArticle(wHours)} ${wHours}h active day`;

  // 1. Core threshold reason
  if (currentGrade === '—' || countRaw === 0 || hEff === null) {
    reasons.push(
      `0 scheduled weekday departures — ${tier} service needs effective spacing ≤ ${bounds[3][0]}m for grade D.`,
    );
  } else if (nextGrade === 'A★') {
    reasons.push(
      `Effective weekday spacing is ~${hEff.toFixed(1)}m (${countRaw} ${countRaw === 1 ? 'trip' : 'trips'} in ${activeDayText}), meeting ${tier} A (≤ ${bounds[0][0]}m) — misses 24/7 ★ because the longest overnight gap is ~${Math.round(wd.maxRawGapMin)}m (needs ≤ ${starLimitMin}m).`,
    );
  } else if (nextTargetMaxHEff !== null) {
    const band = tierBandText(currentGrade, tier);
    reasons.push(
      `Effective weekday spacing is ~${hEff.toFixed(1)}m across ${countRaw} ${countRaw === 1 ? 'trip' : 'trips'} in ${activeDayText} (${tier} ${currentGrade} = ${band.label}; ${nextGrade} starts at ≤ ${nextTargetMaxHEff}m).`,
    );
  } else {
    reasons.push(
      `Effective weekday spacing is ~${hEff.toFixed(1)}m across ${countRaw} ${countRaw === 1 ? 'trip' : 'trips'} in ${activeDayText} — already at ${tier}'s top ${currentGrade} band (≤ ${bounds[0][0]}m).`,
    );
  }

  // 2. Bunching / uneven headway reason (computed on active-day trips outside excised overnight window)
  const uniformSpacing =
    countActive >= 1 ? roundTo(wMin / countActive, 1) : null;
  const isBunched =
    countActive >= 3 &&
    hEff !== null &&
    uniformSpacing !== null &&
    hEff > uniformSpacing * 1.25 &&
    hEff - uniformSpacing >= 1.5;
  if (isBunched && hEff !== null && uniformSpacing !== null) {
    const penaltyMin = roundTo(hEff - uniformSpacing, 1);
    const activeLabel =
      countActive === countRaw ? 'trains' : 'active-day trains';
    reasons.push(
      `Uneven departures add ~${penaltyMin}m effective-spacing penalty: ${countActive} evenly spaced ${activeLabel} would run every ~${uniformSpacing}m instead of ~${hEff.toFixed(1)}m.`,
    );
  }

  // 3. Widest un-forgiven gap reason
  const targetRef = nextTargetMaxHEff ?? bounds[0][0];
  if (
    countRaw >= 2 &&
    widestUnforgiven &&
    widestUnforgiven.unforgivenMin >= 20 &&
    hEff !== null &&
    widestUnforgiven.unforgivenMin > Math.min(hEff, targetRef) * 1.35
  ) {
    reasons.push(
      `Widest counted service lull is ~${Math.round(widestUnforgiven.unforgivenMin)}m (${fmtClock(widestUnforgiven.startMin)}–${fmtClock(widestUnforgiven.endMin)}) outside the ${roundTo(mMin / 60, 1)}h overnight forgiveness window.`,
    );
  }

  // 4. Peak vs. midday / weekend / transfer context (compare base grade letters)
  if (activeTier.weekdayPeriods && currentGrade !== '—') {
    const {amPeak, midday, pmPeak} = activeTier.weekdayPeriods;
    if (
      midday.grade !== '—' &&
      amPeak.grade !== '—' &&
      pmPeak.grade !== '—' &&
      reasons.length < 4
    ) {
      const toBase = (g: string): GradeLetter =>
        (g.replace('★', '') || 'F') as GradeLetter;
      const midBaseRank = gradeRank(toBase(midday.grade));
      const amBaseRank = gradeRank(toBase(amPeak.grade));
      const pmBaseRank = gradeRank(toBase(pmPeak.grade));
      if (Math.max(amBaseRank, pmBaseRank) - midBaseRank >= 1) {
        const bestPeakLabel =
          displayGradeRank(amPeak.grade) <= displayGradeRank(pmPeak.grade)
            ? `AM ${amPeak.grade}`
            : `PM ${pmPeak.grade}`;
        reasons.push(
          `Frequency drops outside rush hours: peak is ${bestPeakLabel}, while Midday drops to ${midday.grade}${midday.hEff !== null ? ` (~${midday.hEff.toFixed(1)}m)` : ''}.`,
        );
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
        `Direct single-seat service alone scores WD ${sum.directWeekdayGrade} (~${sum.directWeekdayHEff.toFixed(1)}m); timed transfers raise the route grade.`,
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
      reasons.push('No weekend trains operate on this corridor (WE —).');
    } else if (
      displayGradeRank(sum.weekendGrade) > displayGradeRank(currentGrade)
    ) {
      reasons.push(
        `Weekend service trails weekdays at WE ${sum.weekendGrade}${sum.weekendHEff !== null ? ` (~${sum.weekendHEff.toFixed(1)}m)` : ''}.`,
      );
    }
  }

  // Build actionable recommendations for the next grade
  if (nextGrade === 'A★') {
    const overnightGapText = widestRaw
      ? `${Math.round(widestRaw.lenMin)}m gap (${fmtClock(widestRaw.startMin)}–${fmtClock(widestRaw.endMin)})`
      : `${Math.round(wd.maxRawGapMin)}m max gap`;
    recommendations.push(
      `Eliminate the overnight ${overnightGapText} so consecutive departures never exceed ${starLimitMin}m to earn ${currentGrade}★ (24/7).`,
    );
  } else if (nextGrade !== null && nextTargetMaxHEff !== null) {
    if (
      countActive >= 2 &&
      uniformSpacing !== null &&
      uniformSpacing <= nextTargetMaxHEff + 1e-6
    ) {
      const tripScope =
        countActive === countRaw ? 'weekday' : 'active-day weekday';
      recommendations.push(
        `Evenly re-space the existing ${countActive} ${tripScope} departures (every ~${uniformSpacing}m across the ${wHours}h active day) to reach ${nextGrade} (≤ ${nextTargetMaxHEff}m) without adding trains.`,
      );
    } else {
      const neededCount = Math.max(1, Math.ceil(wMin / nextTargetMaxHEff));
      const extraNeeded = Math.max(1, neededCount - countActive);
      recommendations.push(
        countActive === 0
          ? `Run at least ${neededCount} evenly spaced weekday trips across the ${wHours}h active day (every ≤ ${nextTargetMaxHEff}m) to reach ${nextGrade}.`
          : `Run ~${neededCount} evenly spaced weekday trips (+${extraNeeded} over current ${countActive}${countActive === countRaw ? '' : ' active-day'}, every ≤ ${nextTargetMaxHEff}m across the ${wHours}h active day) to reach ${nextGrade}.`,
      );
    }

    // Midpoint gap-fill simulation when at least 2 trains exist
    if (
      countRaw >= 2 &&
      hEff !== null &&
      widestUnforgiven &&
      widestUnforgiven.unforgivenMin >= 20
    ) {
      const simulated = computeHEff(
        [...wd.departuresMod1440, widestUnforgiven.midpointMin],
        tFastMin,
        tier,
      );
      if (
        simulated.hEff !== null &&
        (hEff - simulated.hEff >= 1.0 || (hEff - simulated.hEff) / hEff >= 0.1)
      ) {
        const reachesNext = simulated.hEff <= nextTargetMaxHEff + 1e-6;
        recommendations.push(
          `Adding 1 trip at ${fmtClock(widestUnforgiven.midpointMin)} inside the ${fmtClock(widestUnforgiven.startMin)}–${fmtClock(widestUnforgiven.endMin)} lull cuts effective spacing from ~${hEff.toFixed(1)}m to ~${roundTo(simulated.hEff, 1)}m${reachesNext ? ` (reaching ${nextGrade})` : ''}.`,
        );
      }
    }

    // Surface weakest multi-hop / transfer leg bottleneck when applicable
    if (
      activeTier.slug === 'combined' &&
      trip.transferSummary &&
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
            ? ` · ~${bottleneckLeg.wdHEff.toFixed(1)}m`
            : '';
        recommendations.push(
          `Increase frequency on bottleneck leg ${bottleneckLeg.operator} ${bottleneckLeg.serviceName} (${bottleneckLeg.fromStopName} → ${bottleneckLeg.toStopName}, currently WD ${bottleneckLeg.wdGrade}${legSpacing}) to improve overall trip convenience.`,
        );
      }
    }
  }

  // Weekend parity note
  if (
    recommendations.length < 3 &&
    currentGrade !== '—' &&
    sum.weekendGrade !== currentGrade
  ) {
    if (sum.weekendGrade === '—') {
      recommendations.push(
        `Add weekend service (currently no weekend trains) to achieve a full-week DAILY rating.`,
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
