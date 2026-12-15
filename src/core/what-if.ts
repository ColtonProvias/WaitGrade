import {modeNounsForModes} from '../design-system/tokens.js';
import {MINUTES_PER_DAY} from './constants.js';
import {findWidestRawAndUnforgivenGaps} from './grade-explain.js';
import {
  computeHEff,
  computeWeekdayPeriods,
  computeWeekendPeriods,
  formatClockHhmm,
  mod1440,
  roundTo,
} from './headway.js';
import {formatWeekendGrade, isWeekendCliff, pickWorseDay} from './tiers.js';
import type {
  DisplayGrade,
  DistanceTier,
  OdDayEvaluation,
  ServiceTierEvaluation,
  TripSnapshot,
  WeekdayPeriodBreakdown,
  WeekendPeriodBreakdown,
} from './types.js';

/** Service day scope targeted by a client-side schedule simulation. */
export type SimDay = 'wd' | 'we';

/** Supported deterministic schedule simulation preset identifiers. */
export type SimPresetId =
  'even' | 'fill1' | 'eve' | 'match' | 'c10' | 'c15' | 'c20' | 'c30' | 'c60';

/** Validated simulation preset specification parsed from or serialized to `?sim=`. */
export interface SimSpec {
  readonly day: SimDay;
  readonly preset: SimPresetId;
}

/** UI metadata and availability state for a single what-if simulation preset. */
export interface SimPresetOption {
  readonly id: SimPresetId;
  readonly label: string;
  readonly shortTitle: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}

/** Complete before/after evaluation produced by {@link simulateSchedule}. */
export interface SimResult {
  readonly spec: SimSpec;
  readonly presetTitle: string;
  readonly kickerLabel: string;
  readonly bindingDayLabel: 'Weekday' | 'Saturday' | 'Sunday';
  readonly beforeWdGrade: DisplayGrade;
  readonly beforeWeGrade: DisplayGrade;
  readonly afterWdGrade: DisplayGrade;
  readonly afterWeGrade: DisplayGrade;
  readonly beforeHEff: number | null;
  readonly afterHEff: number | null;
  readonly deltaHEff: number | null;
  readonly beforeTrips: number;
  readonly afterTrips: number;
  readonly deltaTrips: number;
  readonly deltaSatTrips?: number;
  readonly deltaSunTrips?: number;
  readonly beforeDepartures: readonly number[];
  readonly afterDepartures: readonly number[];
  readonly weekendCliffBefore: boolean;
  readonly weekendCliffAfter: boolean;
  readonly weekendCliffResolved: boolean;
  readonly summaryProse: string;
  readonly testimonyAddendum: string;
  readonly weekdayPeriodsAfter?: WeekdayPeriodBreakdown;
  readonly weekendPeriodsAfter?: WeekendPeriodBreakdown;
}

const SIM_PARAM_RE = /^(wd|we):(even|fill1|eve|match|c10|c15|c20|c30|c60)$/;

const CLOCKFACE_STEPS: Readonly<
  Record<'c10' | 'c15' | 'c20' | 'c30' | 'c60', number>
> = {
  c10: 10,
  c15: 15,
  c20: 20,
  c30: 30,
  c60: 60,
};

const CLOCKFACE_BY_TIER: Readonly<
  Record<DistanceTier, readonly SimPresetOption[]>
> = {
  Urban: [
    {id: 'c10', label: 'Every 10m (C)', shortTitle: 'Every 10m'},
    {id: 'c15', label: 'Every 15m (D)', shortTitle: 'Every 15m'},
  ],
  Regional: [
    {id: 'c15', label: 'Every 15m (B)', shortTitle: 'Every 15m'},
    {id: 'c20', label: 'Every 20m (C)', shortTitle: 'Every 20m'},
  ],
  'Inter-City': [
    {id: 'c30', label: 'Every 30m (B)', shortTitle: 'Every 30m'},
    {id: 'c60', label: 'Every 60m (D)', shortTitle: 'Every 60m'},
  ],
  'Long-Distance': [
    {id: 'c60', label: 'Every 60m (B)', shortTitle: 'Every 60m'},
  ],
};

const DEFAULT_PRESET_META: Readonly<
  Record<SimPresetId, {readonly label: string; readonly shortTitle: string}>
> = {
  even: {label: 'Same-Fleet Re-space', shortTitle: 'Same-Fleet Re-space'},
  fill1: {label: '+1 Widest Lull', shortTitle: '+1 Widest Lull'},
  match: {label: 'Match Weekday', shortTitle: 'Match Weekday'},
  eve: {label: 'Close Evening Cliff', shortTitle: 'Close Evening Cliff'},
  c10: {label: 'Every 10m', shortTitle: 'Every 10m'},
  c15: {label: 'Every 15m', shortTitle: 'Every 15m'},
  c20: {label: 'Every 20m', shortTitle: 'Every 20m'},
  c30: {label: 'Every 30m', shortTitle: 'Every 30m'},
  c60: {label: 'Every 60m', shortTitle: 'Every 60m'},
};

/**
 * Strictly parses a `?sim=` query token against the allowlisted `<day>:<preset>` grammar.
 * Fails closed to `null` for empty, missing, or unrecognized values.
 */
export function parseSimParam(raw: string | null | undefined): SimSpec | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const match = SIM_PARAM_RE.exec(raw);
  if (!match) {
    return null;
  }
  return {
    day: match[1] as SimDay,
    preset: match[2] as SimPresetId,
  };
}

/**
 * Serializes a validated {@link SimSpec} into its canonical `<day>:<preset>` URL token.
 */
export function formatSimParam(spec: SimSpec): string {
  return `${spec.day}:${spec.preset}`;
}

function selectBindingWeekendDay(activeTier: ServiceTierEvaluation): {
  day: OdDayEvaluation;
  label: 'Saturday' | 'Sunday';
} {
  const {saturday: sat, sunday: sun, summary: sum} = activeTier;
  const picked = pickWorseDay(sat, sun);
  const satIsWorse =
    (sum.weekendGrade === 'A' || sat.hEff === sun.hEff) &&
    sat.is247 !== sun.is247
      ? !sat.is247
      : picked === sat;
  return satIsWorse
    ? {day: sat, label: 'Saturday'}
    : {day: sun, label: 'Sunday'};
}

function resolveTFastMin(
  day: OdDayEvaluation,
  fallbackDay: OdDayEvaluation,
  tripFastestDurMin: number | null,
): number {
  if (day.countRaw > 0 || day.tFastMin > 0) {
    return day.tFastMin;
  }
  if (fallbackDay.tFastMin > 0) {
    return fallbackDay.tFastMin;
  }
  return tripFastestDurMin ?? 0;
}

function resolveWindowMetrics(
  day: OdDayEvaluation,
  tFastMin: number,
): {wMin: number; mMin: number} {
  const defaultW = Math.max(720, 1080 - tFastMin);
  const wMin = day.wMin > 0 ? day.wMin : defaultW;
  const mMin = day.mMin >= 0 ? day.mMin : Math.max(0, MINUTES_PER_DAY - wMin);
  return {wMin, mMin};
}

function normalizeDepartureKey(minute: number): number {
  const val = roundTo(mod1440(minute), 6);
  return val >= MINUTES_PER_DAY ? 0 : val;
}

function normalizeRound1(minute: number): number {
  const val = roundTo(mod1440(minute), 1);
  return val >= MINUTES_PER_DAY ? 0 : val;
}

function normalizeSortedUnique(departures: readonly number[]): number[] {
  const unique = new Set<number>();
  for (const d of departures) {
    unique.add(normalizeDepartureKey(d));
  }
  return Array.from(unique).sort((a, b) => a - b);
}

function findCollisionFreeSlot(
  ideal: number,
  activeStart: number,
  wMin: number,
  used: ReadonlySet<number>,
): number {
  const lo = activeStart;
  const hi = activeStart + wMin;
  for (let step = 1; step <= 200; step++) {
    const delta = step * 0.1;
    for (const signed of [ideal + delta, ideal - delta]) {
      if (signed >= lo - 1e-4 && signed < hi - 1e-4) {
        const rounded = normalizeRound1(signed);
        if (!used.has(normalizeDepartureKey(rounded))) {
          return rounded;
        }
      }
    }
  }
  for (let step = 1; step <= 2000; step++) {
    const candidate = roundTo(mod1440(ideal + step * 0.001), 3);
    const fixed = candidate >= MINUTES_PER_DAY ? 0 : candidate;
    if (!used.has(normalizeDepartureKey(fixed))) {
      return fixed;
    }
  }
  return normalizeRound1(ideal);
}

function respaceEvenly(
  day: OdDayEvaluation,
  tFastMin: number,
): number[] | null {
  if (day.countActive < 2) {
    return null;
  }
  const rawUnique = normalizeSortedUnique(day.departuresMod1440);
  if (rawUnique.length < 2) {
    return null;
  }

  const {wMin, mMin} = resolveWindowMetrics(day, tFastMin);
  const excIntervals: Array<[number, number]> = [];
  if (day.excisedWindow && mMin > 1e-3) {
    const eStart = mod1440(day.excisedWindow[0]);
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

  const owlDepartures: number[] = [];
  for (const d of rawUnique) {
    const inside = excIntervals.some(
      ([es, ee]) => d > es + 1e-4 && d < ee - 1e-4,
    );
    if (inside) {
      owlDepartures.push(d);
    }
  }

  const activeTargetCount = rawUnique.length - owlDepartures.length;
  if (activeTargetCount <= 0) {
    return null;
  }

  const activeStart = day.excisedWindow
    ? mod1440(day.excisedWindow[0] + mMin)
    : (rawUnique[0] ?? 360);
  const step = wMin / activeTargetCount;

  const placed = [...owlDepartures];
  const used = new Set<number>(owlDepartures.map(normalizeDepartureKey));
  for (let i = 0; i < activeTargetCount; i++) {
    const ideal = activeStart + i * step;
    let candidate = normalizeRound1(ideal);
    if (used.has(normalizeDepartureKey(candidate))) {
      candidate = findCollisionFreeSlot(ideal, activeStart, wMin, used);
    }
    used.add(normalizeDepartureKey(candidate));
    placed.push(candidate);
  }
  return placed.sort((a, b) => a - b);
}

function closeEveningCliff(
  departuresMod1440: readonly number[],
  winStart: number,
  winEnd: number,
  maxGap: number,
): number[] {
  const existing = normalizeSortedUnique(departuresMod1440);
  const points = existing.filter((d) => d >= winStart && d <= winEnd);

  for (let iter = 0; iter < 256; iter++) {
    const pts = [winStart, ...points, winEnd];
    let widestIdx = -1;
    let widestGap = maxGap + 1e-6;
    for (let i = 0; i < pts.length - 1; i++) {
      const gap = pts[i + 1] - pts[i];
      if (gap > widestGap) {
        widestGap = gap;
        widestIdx = i;
      }
    }
    if (widestIdx === -1) {
      break;
    }
    const lo = pts[widestIdx];
    const hi = pts[widestIdx + 1];
    const mid = roundTo((lo + hi) / 2, 1);
    if (mid <= lo + 1e-4 || mid >= hi - 1e-4) {
      break;
    }
    points.push(mid);
    points.sort((a, b) => a - b);
  }

  const combined = new Set<number>(existing);
  for (const p of points) {
    combined.add(normalizeDepartureKey(p));
  }
  return Array.from(combined).sort((a, b) => a - b);
}

function buildClockfaceDepartures(stepMin: number): number[] {
  const out: number[] = [];
  for (let t = 360; t <= 1380; t += stepMin) {
    out.push(t);
  }
  return out;
}

function formatWait(hEff: number | null): string {
  if (hEff === null || !Number.isFinite(hEff)) {
    return 'no service';
  }
  return `~${hEff.toFixed(1)}m`;
}

function formatSignedDelta(delta: number): string {
  if (delta > 0) {
    return `+${delta}`;
  }
  return `${delta}`;
}

function resolvePresetMeta(
  tier: DistanceTier,
  preset: SimPresetId,
): {readonly label: string; readonly shortTitle: string} {
  const tierMatch = CLOCKFACE_BY_TIER[tier].find((opt) => opt.id === preset);
  if (tierMatch) {
    return {label: tierMatch.label, shortTitle: tierMatch.shortTitle};
  }
  return DEFAULT_PRESET_META[preset];
}

function buildSummaryAndAddendum(params: {
  spec: SimSpec;
  presetTitle: string;
  bindingDayLabel: 'Weekday' | 'Saturday' | 'Sunday';
  beforeWdGrade: DisplayGrade;
  beforeWeGrade: DisplayGrade;
  afterWdGrade: DisplayGrade;
  afterWeGrade: DisplayGrade;
  beforeHEff: number | null;
  afterHEff: number | null;
  beforeTrips: number;
  afterTrips: number;
  deltaTrips: number;
  deltaSatTrips?: number;
  deltaSunTrips?: number;
  insertedMin?: number;
  maxEveningGap?: number;
  modeSingular: string;
  modePlural: string;
}): {summaryProse: string; testimonyAddendum: string} {
  const {
    spec,
    presetTitle,
    bindingDayLabel,
    beforeWdGrade,
    beforeWeGrade,
    afterWdGrade,
    afterWeGrade,
    beforeHEff,
    afterHEff,
    beforeTrips,
    afterTrips,
    deltaTrips,
    deltaSatTrips,
    deltaSunTrips,
    insertedMin,
    maxEveningGap,
    modeSingular,
    modePlural,
  } = params;

  const isWd = spec.day === 'wd';
  const targetDayText = isWd ? 'Weekday' : 'Weekend';
  const beforeTargetGrade = isWd ? beforeWdGrade : beforeWeGrade;
  const afterTargetGrade = isWd ? afterWdGrade : afterWeGrade;
  const beforeWait = formatWait(beforeHEff);
  const afterWait = formatWait(afterHEff);
  const signedDelta = formatSignedDelta(deltaTrips);

  let actionSentence = '';
  let addendumDelta = `${beforeTrips} → ${afterTrips} ${modePlural} (${signedDelta})`;

  switch (spec.preset) {
    case 'even':
      actionSentence = `Re-spacing active-day ${bindingDayLabel} departures evenly keeps ${afterTrips} ${modePlural} (${signedDelta} trips) and shifts effective spacing from ${beforeWait} to ${afterWait} (${beforeTargetGrade} → ${afterTargetGrade}).`;
      break;
    case 'fill1':
      actionSentence = `Adding 1 ${modeSingular} at ${formatClockHhmm(insertedMin ?? 0)} inside the widest un-forgiven gap raises ${bindingDayLabel} service from ${beforeTrips} to ${afterTrips} ${modePlural} (+1) and shifts effective spacing from ${beforeWait} to ${afterWait} (${beforeTargetGrade} → ${afterTargetGrade}).`;
      break;
    case 'match': {
      const satD = deltaSatTrips ?? 0;
      const sunD = deltaSunTrips ?? 0;
      const changedDays: string[] = [];
      if (satD !== 0) {
        changedDays.push(`Saturday (${formatSignedDelta(satD)})`);
      }
      if (sunD !== 0) {
        changedDays.push(`Sunday (${formatSignedDelta(sunD)})`);
      }
      const changeSummary =
        changedDays.length > 0
          ? `copies Weekday departures onto ${changedDays.join(' and ')}`
          : 'finds Saturday and Sunday already matching or beating Weekday spacing';
      actionSentence = `Matching Weekday departures ${changeSummary}, shifting Weekend service from ${beforeWeGrade} (${beforeWait}) to ${afterWeGrade} (${afterWait}).`;
      addendumDelta = `Sat ${formatSignedDelta(satD)}, Sun ${formatSignedDelta(sunD)}`;
      break;
    }
    case 'eve': {
      const gapNote =
        maxEveningGap !== undefined ? `above ${maxEveningGap}m` : 'overnight';
      actionSentence = `Closing evening gaps ${gapNote} adds ${deltaTrips} ${modePlural} (${beforeTrips} → ${afterTrips} on ${bindingDayLabel}) and moves ${targetDayText} effective spacing from ${beforeWait} to ${afterWait} (${beforeTargetGrade} → ${afterTargetGrade}).`;
      break;
    }
    case 'c10':
    case 'c15':
    case 'c20':
    case 'c30':
    case 'c60': {
      const step = CLOCKFACE_STEPS[spec.preset];
      actionSentence = `Running uniform ${step}m clockface departures from 06:00 to 23:00 (${afterTrips} ${modePlural}, ${signedDelta} on ${bindingDayLabel}) sets ${targetDayText} effective spacing to ${afterWait} (${beforeTargetGrade} → ${afterTargetGrade}).`;
      break;
    }
    default:
      break;
  }

  const consistencySuffix =
    afterWdGrade === afterWeGrade && afterWdGrade !== '—'
      ? ` Achieves consistent ${afterWdGrade} service all week.`
      : ` Resulting rating: WD ${afterWdGrade} | WE ${afterWeGrade}.`;

  const summaryProse = `${actionSentence}${consistencySuffix}`;
  const testimonyAddendum = `What-If Simulation (${presetTitle}, ${targetDayText}): ${addendumDelta} shifts ${targetDayText} effective spacing from ${beforeWait} (${beforeTargetGrade}) to ${afterWait} (${afterTargetGrade}), yielding WD ${afterWdGrade} | WE ${afterWeGrade}.`;

  return {summaryProse, testimonyAddendum};
}

/**
 * Returns the ordered list of client-side what-if simulation presets applicable to `trip`
 * and `activeTier` on `day`, with UI labels and disabled states when preconditions fail.
 */
export function getAvailableSimPresets(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
  day: SimDay,
): SimPresetOption[] {
  const bindingDay =
    day === 'wd' ? activeTier.weekday : selectBindingWeekendDay(activeTier).day;
  const tFastMin = resolveTFastMin(
    bindingDay,
    activeTier.weekday,
    trip.fastestDurMin,
  );
  const {mMin} = resolveWindowMetrics(bindingDay, tFastMin);
  const canEven =
    bindingDay.countActive >= 2 && bindingDay.departuresMod1440.length >= 2;
  const {widestUnforgiven} = findWidestRawAndUnforgivenGaps(
    bindingDay.departuresMod1440,
    bindingDay.excisedWindow,
    mMin,
  );

  const options: SimPresetOption[] = [
    {
      id: 'even',
      label: 'Same-Fleet Re-space',
      shortTitle: 'Same-Fleet Re-space',
      ...(canEven
        ? {}
        : {
            disabled: true,
            disabledReason:
              'Needs at least 2 active-day trips to re-space evenly.',
          }),
    },
    {
      id: 'fill1',
      label: '+1 Widest Lull',
      shortTitle: '+1 Widest Lull',
      ...(widestUnforgiven
        ? {}
        : {
            disabled: true,
            disabledReason:
              'Needs at least 2 departures to locate an un-forgiven gap.',
          }),
    },
  ];

  if (day === 'we' && activeTier.weekday.countRaw > 0) {
    options.push({
      id: 'match',
      label: 'Match Weekday',
      shortTitle: 'Match Weekday',
    });
  }

  if (trip.tier === 'Urban' || trip.tier === 'Regional') {
    options.push({
      id: 'eve',
      label: 'Close Evening Cliff',
      shortTitle: 'Close Evening Cliff',
    });
  }

  options.push(...CLOCKFACE_BY_TIER[trip.tier]);
  return options;
}

/**
 * Deterministically simulates a schedule intervention (`spec`) on `trip` / `activeTier`
 * using WaitGrade's exact {@link computeHEff}, {@link pickWorseDay}, and {@link formatWeekendGrade}
 * scoring engine. Returns `null` when preconditions fail (for example `even` with `countActive < 2`,
 * `match` on `'wd'` or empty weekday, or `eve` on `Inter-City` / `Long-Distance`).
 */
export function simulateSchedule(
  trip: TripSnapshot,
  activeTier: ServiceTierEvaluation,
  spec: SimSpec,
): SimResult | null {
  const tier = trip.tier;
  const sum = activeTier.summary;
  const wd = activeTier.weekday;
  const sat = activeTier.saturday;
  const sun = activeTier.sunday;
  const nouns = modeNounsForModes(trip.modes);

  const presetMeta = resolvePresetMeta(tier, spec.preset);
  const kickerLabel = `SIMULATED · ${presetMeta.shortTitle.toUpperCase()}`;

  const beforeWdGrade = sum.weekdayGrade;
  const beforeWeGrade = sum.weekendGrade;
  const weekendCliffBefore = isWeekendCliff(beforeWdGrade, beforeWeGrade);

  if (spec.day === 'wd') {
    if (spec.preset === 'match') {
      return null;
    }

    const tFastMin = resolveTFastMin(wd, sat, trip.fastestDurMin);
    const {mMin} = resolveWindowMetrics(wd, tFastMin);
    let afterDeps: number[] | null;
    let insertedMin: number | undefined;
    let maxEveningGap: number | undefined;

    if (spec.preset === 'even') {
      afterDeps = respaceEvenly(wd, tFastMin);
    } else if (spec.preset === 'fill1') {
      const {widestUnforgiven} = findWidestRawAndUnforgivenGaps(
        wd.departuresMod1440,
        wd.excisedWindow,
        mMin,
      );
      if (!widestUnforgiven) {
        return null;
      }
      insertedMin = normalizeRound1(widestUnforgiven.midpointMin);
      afterDeps = [...wd.departuresMod1440, insertedMin];
    } else if (spec.preset === 'eve') {
      if (tier !== 'Urban' && tier !== 'Regional') {
        return null;
      }
      maxEveningGap = tier === 'Urban' ? 15 : 30;
      afterDeps = closeEveningCliff(
        wd.departuresMod1440,
        1140,
        1380,
        maxEveningGap,
      );
    } else {
      afterDeps = buildClockfaceDepartures(CLOCKFACE_STEPS[spec.preset]);
    }

    if (!afterDeps) {
      return null;
    }

    const wdAfter = computeHEff(afterDeps, tFastMin, tier);
    const beforeHEff = wd.hEff ?? sum.weekdayHEff;
    const afterHEff = wdAfter.hEff;
    const deltaHEff =
      beforeHEff !== null && afterHEff !== null
        ? roundTo(afterHEff - beforeHEff, 4)
        : null;
    const beforeTrips = wd.countRaw;
    const afterTrips = wdAfter.countRaw;
    const deltaTrips = afterTrips - beforeTrips;
    const afterWdGrade = wdAfter.displayGrade;
    const afterWeGrade = beforeWeGrade;
    const weekendCliffAfter = isWeekendCliff(afterWdGrade, afterWeGrade);

    const {summaryProse, testimonyAddendum} = buildSummaryAndAddendum({
      spec,
      presetTitle: presetMeta.label,
      bindingDayLabel: 'Weekday',
      beforeWdGrade,
      beforeWeGrade,
      afterWdGrade,
      afterWeGrade,
      beforeHEff,
      afterHEff,
      beforeTrips,
      afterTrips,
      deltaTrips,
      insertedMin,
      maxEveningGap,
      modeSingular: nouns.singular,
      modePlural: nouns.plural,
    });

    return {
      spec,
      presetTitle: presetMeta.label,
      kickerLabel,
      bindingDayLabel: 'Weekday',
      beforeWdGrade,
      beforeWeGrade,
      afterWdGrade,
      afterWeGrade,
      beforeHEff,
      afterHEff,
      deltaHEff,
      beforeTrips,
      afterTrips,
      deltaTrips,
      beforeDepartures: [...wd.departuresMod1440],
      afterDepartures: wdAfter.departuresMod1440,
      weekendCliffBefore,
      weekendCliffAfter,
      weekendCliffResolved: weekendCliffBefore && !weekendCliffAfter,
      summaryProse,
      testimonyAddendum,
      weekdayPeriodsAfter: computeWeekdayPeriods(
        wdAfter.departuresMod1440,
        tier,
      ),
    };
  }

  // Weekend ('we') simulation path
  const bindingBefore = selectBindingWeekendDay(activeTier);
  const satTFast = resolveTFastMin(sat, wd, trip.fastestDurMin);
  const sunTFast = resolveTFastMin(sun, wd, trip.fastestDurMin);
  const bindingTFast = bindingBefore.label === 'Saturday' ? satTFast : sunTFast;
  const {mMin: bindingMMin} = resolveWindowMetrics(
    bindingBefore.day,
    bindingTFast,
  );

  let satDepsAfter: number[] = [...sat.departuresMod1440];
  let sunDepsAfter: number[] = [...sun.departuresMod1440];
  let insertedMin: number | undefined;
  let maxEveningGap: number | undefined;

  if (spec.preset === 'even') {
    if (bindingBefore.day.countActive < 2) {
      return null;
    }
    const satEven = sat.countActive >= 2 ? respaceEvenly(sat, satTFast) : null;
    const sunEven = sun.countActive >= 2 ? respaceEvenly(sun, sunTFast) : null;
    if (
      (bindingBefore.label === 'Saturday' && !satEven) ||
      (bindingBefore.label === 'Sunday' && !sunEven)
    ) {
      return null;
    }
    if (satEven) {
      satDepsAfter = satEven;
    }
    if (sunEven) {
      sunDepsAfter = sunEven;
    }
  } else if (spec.preset === 'fill1') {
    const {widestUnforgiven} = findWidestRawAndUnforgivenGaps(
      bindingBefore.day.departuresMod1440,
      bindingBefore.day.excisedWindow,
      bindingMMin,
    );
    if (!widestUnforgiven) {
      return null;
    }
    insertedMin = normalizeRound1(widestUnforgiven.midpointMin);
    if (bindingBefore.label === 'Saturday') {
      satDepsAfter = [...sat.departuresMod1440, insertedMin];
    } else {
      sunDepsAfter = [...sun.departuresMod1440, insertedMin];
    }
  } else if (spec.preset === 'match') {
    if (wd.countRaw <= 0 || wd.departuresMod1440.length === 0) {
      return null;
    }
    const satWorse =
      sat.countRaw === 0 ||
      sat.hEff === null ||
      !Number.isFinite(sat.hEff) ||
      (wd.hEff !== null && sat.hEff > wd.hEff + 1e-9);
    const sunWorse =
      sun.countRaw === 0 ||
      sun.hEff === null ||
      !Number.isFinite(sun.hEff) ||
      (wd.hEff !== null && sun.hEff > wd.hEff + 1e-9);
    if (satWorse) {
      satDepsAfter = [...wd.departuresMod1440];
    }
    if (sunWorse) {
      sunDepsAfter = [...wd.departuresMod1440];
    }
  } else if (spec.preset === 'eve') {
    if (tier !== 'Urban' && tier !== 'Regional') {
      return null;
    }
    maxEveningGap = tier === 'Urban' ? 15 : 30;
    satDepsAfter = closeEveningCliff(
      sat.departuresMod1440,
      1080,
      1380,
      maxEveningGap,
    );
    sunDepsAfter = closeEveningCliff(
      sun.departuresMod1440,
      1080,
      1380,
      maxEveningGap,
    );
  } else {
    const clock = buildClockfaceDepartures(CLOCKFACE_STEPS[spec.preset]);
    satDepsAfter = clock;
    sunDepsAfter = [...clock];
  }

  const satAfter = computeHEff(satDepsAfter, satTFast, tier);
  const sunAfter = computeHEff(sunDepsAfter, sunTFast, tier);
  const worseAfter = pickWorseDay(satAfter, sunAfter);
  const weFmt = formatWeekendGrade(
    worseAfter.grade,
    satAfter.is247,
    sunAfter.is247,
    worseAfter.countRaw,
  );

  const afterBindingDay =
    bindingBefore.label === 'Saturday' ? satAfter : sunAfter;
  const beforeHEff = bindingBefore.day.hEff ?? sum.weekendHEff;
  const afterHEff = worseAfter.hEff;
  const deltaHEff =
    beforeHEff !== null && afterHEff !== null
      ? roundTo(afterHEff - beforeHEff, 4)
      : null;

  const beforeTrips = bindingBefore.day.countRaw;
  const afterTrips = afterBindingDay.countRaw;
  const deltaTrips = afterTrips - beforeTrips;
  const deltaSatTrips = satAfter.countRaw - sat.countRaw;
  const deltaSunTrips = sunAfter.countRaw - sun.countRaw;

  const afterWdGrade = beforeWdGrade;
  const afterWeGrade = weFmt.displayGrade;
  const weekendCliffAfter = isWeekendCliff(afterWdGrade, afterWeGrade);

  const {summaryProse, testimonyAddendum} = buildSummaryAndAddendum({
    spec,
    presetTitle: presetMeta.label,
    bindingDayLabel: bindingBefore.label,
    beforeWdGrade,
    beforeWeGrade,
    afterWdGrade,
    afterWeGrade,
    beforeHEff,
    afterHEff,
    beforeTrips,
    afterTrips,
    deltaTrips,
    deltaSatTrips,
    deltaSunTrips,
    insertedMin,
    maxEveningGap,
    modeSingular: nouns.singular,
    modePlural: nouns.plural,
  });

  return {
    spec,
    presetTitle: presetMeta.label,
    kickerLabel,
    bindingDayLabel: bindingBefore.label,
    beforeWdGrade,
    beforeWeGrade,
    afterWdGrade,
    afterWeGrade,
    beforeHEff,
    afterHEff,
    deltaHEff,
    beforeTrips,
    afterTrips,
    deltaTrips,
    deltaSatTrips,
    deltaSunTrips,
    beforeDepartures: [...bindingBefore.day.departuresMod1440],
    afterDepartures: afterBindingDay.departuresMod1440,
    weekendCliffBefore,
    weekendCliffAfter,
    weekendCliffResolved: weekendCliffBefore && !weekendCliffAfter,
    summaryProse,
    testimonyAddendum,
    weekendPeriodsAfter: computeWeekendPeriods(
      worseAfter.departuresMod1440,
      tier,
    ),
  };
}
