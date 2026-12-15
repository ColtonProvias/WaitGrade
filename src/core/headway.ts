import {MINUTES_PER_DAY} from './constants.js';
import {formatDisplayGrade, gradeForHEff} from './tiers.js';
import type {
  DistanceTier,
  HeadwayMetrics,
  TimeWindowMetrics,
  WeekdayPeriodBreakdown,
  WeekendPeriodBreakdown,
} from './types.js';

/**
 * Wraps a minute offset into the half-open 24-hour interval `[0, 1440)`.
 * Normalizes `-0` to `+0`.
 */
export function mod1440(x: number): number {
  const m = x % MINUTES_PER_DAY;
  const wrapped = m < 0 ? m + MINUTES_PER_DAY : m;
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Formats any minute offset onto a zero-padded 24-hour `HH:MM` clock string (`[00:00, 23:59]`).
 * Negative offsets and values `>= 1440` wrap modulo 1440 after rounding to the nearest minute.
 */
export function formatClockHhmm(min: number): string {
  const mi =
    ((Math.round(min) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = Math.floor(mi / 60);
  const mm = mi % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Rounds a finite floating-point number to `decimals` decimal places using JS round-half-up semantics.
 * Must match `round_to` in `crates/waitgrade-core/src/headway.rs`.
 */
export function roundTo(value: number, decimals: number): number {
  const factor =
    decimals === 1
      ? 10
      : decimals === 2
        ? 100
        : decimals === 4
          ? 10000
          : decimals === 6
            ? 1000000
            : 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function normalizeSortedDepartures(
  departuresMod1440Input: readonly number[],
): number[] {
  const unique = new Set<number>();
  for (const d of departuresMod1440Input) {
    let val = roundTo(mod1440(d), 6);
    if (val >= 1440.0) {
      val = 0.0;
    }
    unique.add(val);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

/**
 * Computes WaitGrade Specification v0.3 effective headway (`H_eff`) and grades over an active
 * service window `W = max(720, 1080 - tFastMin)` with optimal `M = 1440 - W` quiet-window excision.
 *
 * Contract:
 * - Deduplicates timestamps modulo `1440` at `1e-6` min precision.
 * - Returns `hEff: null`, `sumSqMin2: null`, `displayGrade: '—'`, and `excisedWindow: null` when empty.
 * - Marks `is247: true` (`'★'`) for `Urban` (max gap `<= 30m`) and `Regional` (max gap `<= 60m`) when `>= 2` trips run.
 * - Produces output bit-for-bit equivalent to `compute_h_eff` in `crates/waitgrade-core/src/headway.rs`.
 */
export function computeHEff(
  departuresMod1440Input: readonly number[],
  tFastMin: number,
  tier: DistanceTier,
): HeadwayMetrics {
  const w = Math.max(720.0, 1080.0 - tFastMin);
  const m = 1440.0 - w;
  const raw = normalizeSortedDepartures(departuresMod1440Input);
  const n = raw.length;

  if (n === 0) {
    return {
      countRaw: 0,
      countActive: 0,
      tFastMin: roundTo(tFastMin, 2),
      wMin: roundTo(w, 2),
      mMin: roundTo(m, 2),
      hEff: null,
      sumSqMin2: null,
      grade: 'F',
      displayGrade: '—',
      is247: false,
      maxRawGapMin: 1440.0,
      excisedWindow: null,
      departuresMod1440: [],
    };
  }

  if (n === 1) {
    const grade = gradeForHEff(w, tier);
    return {
      countRaw: 1,
      countActive: 1,
      tFastMin: roundTo(tFastMin, 2),
      wMin: roundTo(w, 2),
      mMin: roundTo(m, 2),
      hEff: roundTo(w, 4),
      sumSqMin2: Math.round(w * w),
      grade,
      displayGrade: formatDisplayGrade(grade, false, 1),
      is247: false,
      maxRawGapMin: 1440.0,
      excisedWindow: [
        roundTo(mod1440(raw[0] + 1.0), 2),
        roundTo(mod1440(raw[0] + 1.0 + m), 2),
      ],
      departuresMod1440: raw,
    };
  }

  let maxRawGap = 1440.0 - raw[n - 1] + raw[0];
  const rawGaps: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const g = raw[i + 1] - raw[i];
    rawGaps.push(g);
    if (g > maxRawGap) {
      maxRawGap = g;
    }
  }
  rawGaps.push(1440.0 - raw[n - 1] + raw[0]);

  let is247 = false;
  if (tier === 'Urban' && maxRawGap <= 30.0 + 1e-6) {
    is247 = true;
  } else if (tier === 'Regional' && maxRawGap <= 60.0 + 1e-6) {
    is247 = true;
  }

  if (m <= 1e-6) {
    let sumSq = 0;
    for (const g of rawGaps) {
      sumSq += g * g;
    }
    const hEff = sumSq / w;
    const grade = gradeForHEff(hEff, tier);
    return {
      countRaw: n,
      countActive: n,
      tFastMin: roundTo(tFastMin, 2),
      wMin: roundTo(w, 2),
      mMin: roundTo(m, 2),
      hEff: roundTo(hEff, 4),
      sumSqMin2: Math.round(sumSq),
      grade,
      displayGrade: formatDisplayGrade(grade, is247, n),
      is247,
      maxRawGapMin: roundTo(maxRawGap, 2),
      excisedWindow: [0.0, 0.0],
      departuresMod1440: raw,
    };
  }

  const candidateMap = new Map<number, number>();
  for (const t of raw) {
    const tk = roundTo(t, 6);
    if (!candidateMap.has(tk)) {
      candidateMap.set(tk, t);
    }
    const shifted = mod1440(t - m);
    let sk = roundTo(shifted, 6);
    let sv = shifted;
    if (sk >= 1440.0 || sk < 0.0) {
      sk = 0.0;
      sv = 0.0;
    }
    if (!candidateMap.has(sk)) {
      candidateMap.set(sk, sv);
    }
  }
  const candidates = Array.from(candidateMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);

  const extLen = 2 * n + 1;
  const ext = new Float64Array(extLen);
  for (let i = 0; i < n; i++) {
    ext[i] = raw[i];
    ext[n + i] = raw[i] + 1440.0;
  }
  ext[2 * n] = raw[0] + 2880.0;

  const prefSq = new Float64Array(extLen);
  prefSq[0] = 0;
  for (let i = 0; i < 2 * n; i++) {
    const g = rawGaps[i % n];
    prefSq[i + 1] = prefSq[i] + g * g;
  }

  let bestSumSq = Number.POSITIVE_INFINITY;
  let bestA = 0.0;
  let bestActiveCount = 0;

  let left = 0;
  let right = -1;

  for (const a of candidates) {
    const lo = a + m - 1e-6;
    const hi = a + 1440.0 + 1e-6;
    while (left < extLen && ext[left] < lo) {
      left++;
    }
    while (right + 1 < extLen && ext[right + 1] <= hi) {
      right++;
    }

    const r = Math.min(right, left + n - 1);
    if (r < left) {
      continue;
    }

    const keptSpan = ext[r] - ext[left];
    const wrapGap = Math.max(0.0, w - keptSpan);
    const sumSq = prefSq[r] - prefSq[left] + wrapGap * wrapGap;
    const k = r > left && wrapGap <= 1e-6 ? r - left : r - left + 1;

    if (sumSq < bestSumSq - 1e-9) {
      bestSumSq = sumSq;
      bestA = a;
      bestActiveCount = k;
    }
  }

  const hEff = bestSumSq / w;
  const grade = gradeForHEff(hEff, tier);
  return {
    countRaw: n,
    countActive: bestActiveCount,
    tFastMin: roundTo(tFastMin, 2),
    wMin: roundTo(w, 2),
    mMin: roundTo(m, 2),
    hEff: roundTo(hEff, 4),
    sumSqMin2: Math.round(bestSumSq),
    grade,
    displayGrade: formatDisplayGrade(grade, is247, n),
    is247,
    maxRawGapMin: roundTo(maxRawGap, 2),
    excisedWindow: [roundTo(bestA, 2), roundTo(mod1440(bestA + m), 2)],
    departuresMod1440: raw,
  };
}

/** Fixed daytime & evening weekday evaluation windows in minutes since midnight (`[startMin, endMin)`). */
export const WEEKDAY_PERIOD_WINDOWS = {
  amPeak: [420.0, 540.0] as const,
  midday: [600.0, 900.0] as const,
  pmPeak: [990.0, 1110.0] as const,
  evening: [1140.0, 1380.0] as const,
};

/** Fixed morning, daytime, and evening weekend evaluation windows in minutes since midnight (`[startMin, endMin)`). */
export const WEEKEND_PERIOD_WINDOWS = {
  morning: [360.0, 540.0] as const,
  midday: [540.0, 1080.0] as const,
  evening: [1080.0, 1380.0] as const,
};

/**
 * Computes phase-invariant effective headway over a fixed `[startMin, endMin)` window
 * without overnight excision or 24/7 star suffixes.
 * Returns `{hEff: null, grade: '—', count: 0}` if `endMin <= startMin` or zero departures
 * fall inside `[startMin, endMin)`. `hEff` is rounded to 1 decimal place.
 * Must match `compute_window_h_eff` in `crates/waitgrade-core/src/headway.rs`.
 */
export function computeWindowHEff(
  departuresMod1440Input: readonly number[],
  startMin: number,
  endMin: number,
  tier: DistanceTier,
): TimeWindowMetrics {
  const raw = normalizeSortedDepartures(departuresMod1440Input);
  if (raw.length === 0 || endMin <= startMin) {
    return {
      hEff: null,
      grade: '—',
      count: 0,
    };
  }

  const inside = raw.filter((d) => d >= startMin && d < endMin);
  if (inside.length === 0) {
    return {
      hEff: null,
      grade: '—',
      count: 0,
    };
  }

  let nextAfter = raw[0] + 1440.0;
  for (const d of raw) {
    if (d >= endMin) {
      nextAfter = d;
      break;
    }
  }

  let sumSq = (inside[0] - startMin) ** 2;
  for (let i = 0; i < inside.length - 1; i++) {
    sumSq += (inside[i + 1] - inside[i]) ** 2;
  }
  const lastInside = inside[inside.length - 1];
  sumSq += (nextAfter - lastInside) ** 2 - (nextAfter - endMin) ** 2;

  const rawHEff = sumSq / (endMin - startMin);
  const hEff = roundTo(rawHEff, 1);
  const letter = gradeForHEff(rawHEff, tier);
  return {
    hEff,
    grade: formatDisplayGrade(letter, false, inside.length),
    count: inside.length,
  };
}

/** Compute diagnostic AM Peak, Midday, PM Peak, and Evening weekday effective headways for a departure sequence. */
export function computeWeekdayPeriods(
  departuresMod1440Input: readonly number[],
  tier: DistanceTier,
): WeekdayPeriodBreakdown {
  return {
    amPeak: computeWindowHEff(
      departuresMod1440Input,
      WEEKDAY_PERIOD_WINDOWS.amPeak[0],
      WEEKDAY_PERIOD_WINDOWS.amPeak[1],
      tier,
    ),
    midday: computeWindowHEff(
      departuresMod1440Input,
      WEEKDAY_PERIOD_WINDOWS.midday[0],
      WEEKDAY_PERIOD_WINDOWS.midday[1],
      tier,
    ),
    pmPeak: computeWindowHEff(
      departuresMod1440Input,
      WEEKDAY_PERIOD_WINDOWS.pmPeak[0],
      WEEKDAY_PERIOD_WINDOWS.pmPeak[1],
      tier,
    ),
    evening: computeWindowHEff(
      departuresMod1440Input,
      WEEKDAY_PERIOD_WINDOWS.evening[0],
      WEEKDAY_PERIOD_WINDOWS.evening[1],
      tier,
    ),
  };
}

/** Period timing shape classification inside a fixed clock window. */
export interface PeriodTimingCue {
  /** Period coverage shape inside `[startMin, endMin)`. */
  kind: 'empty' | 'continuous' | 'starts-late' | 'ends-early';
  /** Formatted `HH:MM` of the first departure inside the window, or `null` when empty. */
  firstHhmm: string | null;
  /** Formatted `HH:MM` of the last departure inside the window, or `null` when empty. */
  lastHhmm: string | null;
}

/**
 * Minimum silent edge (minutes) before classifying a window as late-starting or early-ending;
 * floored at 45m to ignore schedule jitter and capped at 60m so 5h–9h weekend windows still catch real cutoffs.
 */
const MIN_EDGE_GAP_FLOOR_MIN = 45.0;
const MIN_EDGE_GAP_CAP_MIN = 60.0;
const MIN_EDGE_GAP_SPAN_RATIO = 0.35;

/** Minimum silent share and opposite-edge slack required when only one departure falls inside a window. */
const SINGLE_TRIP_MAJOR_GAP_RATIO = 0.5;
const SINGLE_TRIP_OPPOSITE_MAX_RATIO = 0.25;
/** Max neighbor gap (minutes) outside the window that still indicates active adjacent service for a single-trip window. */
const SINGLE_TRIP_ACTIVE_NEIGHBOR_MAX_MIN = 90.0;
/** External gap on the cut-off side must be at least 2x the active neighbor gap to count as a start/end cutoff. */
const SINGLE_TRIP_GAP_ASYMMETRY_RATIO = 2.0;

/** Cadence multipliers distinguishing true service cutoffs from wide regular intervals across 2+ trips. */
const CADENCE_MEAN_MULTIPLIER = 1.5;
const CADENCE_MAX_INTERNAL_MULTIPLIER = 1.15;
const EDGE_TO_OPPOSITE_ASYMMETRY_RATIO = 1.5;
const MULTI_TRIP_OPPOSITE_MAX_RATIO = 0.3;

/**
 * Classifies whether departures inside `[startMin, endMin)` span the period continuously
 * or run only in an early-ending / late-starting slice so period cards can show
 * `Ends at HH:MM` or `Starts at HH:MM` instead of distorted boundary-gap averages.
 */
export function summarizePeriodTiming(
  departuresMod1440Input: readonly number[],
  startMin: number,
  endMin: number,
): PeriodTimingCue {
  const span = endMin - startMin;
  if (span <= 0) {
    return {kind: 'empty', firstHhmm: null, lastHhmm: null};
  }
  const sorted = normalizeSortedDepartures(departuresMod1440Input);
  const inside = sorted.filter((t) => t >= startMin && t < endMin);
  if (inside.length === 0) {
    return {kind: 'empty', firstHhmm: null, lastHhmm: null};
  }

  const firstMin = inside[0];
  const lastMin = inside[inside.length - 1];
  const firstHhmm = formatClockHhmm(firstMin);
  const lastHhmm = formatClockHhmm(lastMin);
  // A single daily trip has no adjacent schedule to start late from or end early before.
  if (sorted.length < 2) {
    return {kind: 'continuous', firstHhmm, lastHhmm};
  }

  let prevBefore = sorted[sorted.length - 1] - MINUTES_PER_DAY;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i] < startMin) {
      prevBefore = sorted[i];
      break;
    }
  }
  let nextAfter = sorted[0] + MINUTES_PER_DAY;
  for (const d of sorted) {
    if (d >= endMin) {
      nextAfter = d;
      break;
    }
  }

  const leadGap = firstMin - startMin;
  const tailGap = endMin - lastMin;
  const minEdgeGap = Math.min(
    MIN_EDGE_GAP_CAP_MIN,
    Math.max(MIN_EDGE_GAP_FLOOR_MIN, span * MIN_EDGE_GAP_SPAN_RATIO),
  );
  const prevExternalGap = firstMin - prevBefore;
  const nextExternalGap = nextAfter - lastMin;

  if (inside.length === 1) {
    const singleMajorGap = Math.max(
      MIN_EDGE_GAP_FLOOR_MIN,
      span * SINGLE_TRIP_MAJOR_GAP_RATIO,
    );
    const activeNeighborLimit = Math.max(
      SINGLE_TRIP_ACTIVE_NEIGHBOR_MAX_MIN,
      span * SINGLE_TRIP_MAJOR_GAP_RATIO,
    );
    if (
      tailGap >= singleMajorGap &&
      leadGap <= span * SINGLE_TRIP_OPPOSITE_MAX_RATIO &&
      nextAfter - endMin >= minEdgeGap &&
      prevExternalGap <= activeNeighborLimit &&
      nextExternalGap >= prevExternalGap * SINGLE_TRIP_GAP_ASYMMETRY_RATIO
    ) {
      return {kind: 'ends-early', firstHhmm, lastHhmm};
    }
    if (
      leadGap >= singleMajorGap &&
      tailGap <= span * SINGLE_TRIP_OPPOSITE_MAX_RATIO &&
      startMin - prevBefore >= minEdgeGap &&
      nextExternalGap <= activeNeighborLimit &&
      prevExternalGap >= nextExternalGap * SINGLE_TRIP_GAP_ASYMMETRY_RATIO
    ) {
      return {kind: 'starts-late', firstHhmm, lastHhmm};
    }
    return {kind: 'continuous', firstHhmm, lastHhmm};
  }

  const meanGap = (lastMin - firstMin) / (inside.length - 1);
  let maxInternalGap = 0;
  for (let i = 0; i < inside.length - 1; i++) {
    const gap = inside[i + 1] - inside[i];
    if (gap > maxInternalGap) {
      maxInternalGap = gap;
    }
  }
  const cadenceAllowance = Math.max(
    meanGap * CADENCE_MEAN_MULTIPLIER,
    maxInternalGap * CADENCE_MAX_INTERNAL_MULTIPLIER,
  );

  if (
    tailGap >= minEdgeGap &&
    tailGap > cadenceAllowance &&
    nextAfter - endMin >= minEdgeGap &&
    nextExternalGap > cadenceAllowance &&
    tailGap >= leadGap * EDGE_TO_OPPOSITE_ASYMMETRY_RATIO &&
    leadGap <= span * MULTI_TRIP_OPPOSITE_MAX_RATIO
  ) {
    return {kind: 'ends-early', firstHhmm, lastHhmm};
  }

  if (
    leadGap >= minEdgeGap &&
    leadGap > cadenceAllowance &&
    startMin - prevBefore >= minEdgeGap &&
    prevExternalGap > cadenceAllowance &&
    leadGap >= tailGap * EDGE_TO_OPPOSITE_ASYMMETRY_RATIO &&
    tailGap <= span * MULTI_TRIP_OPPOSITE_MAX_RATIO
  ) {
    return {kind: 'starts-late', firstHhmm, lastHhmm};
  }

  return {kind: 'continuous', firstHhmm, lastHhmm};
}

/** Compute structured morning, daytime, and evening weekend effective headways for a Saturday or Sunday departure sequence. */
export function computeWeekendPeriods(
  departuresMod1440Input: readonly number[],
  tier: DistanceTier,
): WeekendPeriodBreakdown {
  return {
    morning: computeWindowHEff(
      departuresMod1440Input,
      WEEKEND_PERIOD_WINDOWS.morning[0],
      WEEKEND_PERIOD_WINDOWS.morning[1],
      tier,
    ),
    midday: computeWindowHEff(
      departuresMod1440Input,
      WEEKEND_PERIOD_WINDOWS.midday[0],
      WEEKEND_PERIOD_WINDOWS.midday[1],
      tier,
    ),
    evening: computeWindowHEff(
      departuresMod1440Input,
      WEEKEND_PERIOD_WINDOWS.evening[0],
      WEEKEND_PERIOD_WINDOWS.evening[1],
      tier,
    ),
  };
}
