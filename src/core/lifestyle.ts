import {gradeToken, transitFirstLast} from '../design-system/tokens.js';
import {WEEKDAY_PERIOD_WINDOWS, summarizePeriodTiming} from './headway.js';
import {
  displayGradeRank,
  isWeekendCliff as checkWeekendCliff,
  normGrade,
} from './tiers.js';
import type {
  DisplayGrade,
  DistanceTier,
  ModeCode,
  ServiceTierEvaluation,
  TimeWindowMetrics,
} from './types.js';
import {formatCutoff, formatEffectiveSpacing} from './units.js';

/** Identifier for one of the three rider lifestyle readout cards. */
export type LifestyleCardId = 'commute' | 'midday' | 'weekend';

/** Visual tone for optional lifestyle card tags. */
export type LifestyleTagTone = 'cliff' | 'info';

/** Single rider-facing lifestyle convenience card derived from existing corridor metrics. */
export interface LifestyleCard {
  readonly id: LifestyleCardId;
  readonly title: string;
  readonly grade: DisplayGrade;
  readonly summary: string;
  readonly tag?: string;
  readonly tagTone?: LifestyleTagTone;
  readonly note?: string;
}

/** Three-card real-life convenience readout and weekend cliff metadata for one corridor tier. */
export interface LifestyleReadout {
  readonly cards: readonly [LifestyleCard, LifestyleCard, LifestyleCard];
  readonly isWeekendCliff: boolean;
  readonly isWeekendsOnly: boolean;
  readonly is247: boolean;
  readonly cliffLabel: string | null;
}

function pickWorsePeak(
  amPeak: TimeWindowMetrics,
  pmPeak: TimeWindowMetrics,
): TimeWindowMetrics {
  const amRank = displayGradeRank(amPeak.grade);
  const pmRank = displayGradeRank(pmPeak.grade);
  if (pmRank > amRank) {
    return pmPeak;
  }
  if (amRank > pmRank) {
    return amPeak;
  }
  const amH = amPeak.hEff ?? Number.POSITIVE_INFINITY;
  const pmH = pmPeak.hEff ?? Number.POSITIVE_INFINITY;
  return pmH > amH ? pmPeak : amPeak;
}

function deriveCommuteCard(activeTier: ServiceTierEvaluation): LifestyleCard {
  const periods = activeTier.weekdayPeriods;
  if (!periods) {
    const fallbackGrade = normGrade(activeTier.summary.weekdayGrade);
    if (fallbackGrade === '—') {
      return {
        id: 'commute',
        title: '9–5 Commute',
        grade: '—',
        summary: 'No weekday peak service',
      };
    }
    const token = gradeToken(fallbackGrade);
    const cue = formatEffectiveSpacing(activeTier.summary.weekdayHEff, 'full');
    return {
      id: 'commute',
      title: '9–5 Commute',
      grade: fallbackGrade,
      summary: cue
        ? `${token.word} (${cue}) · Weekday schedule`
        : `${token.word} · Weekday schedule`,
    };
  }

  const am = periods.amPeak;
  const pm = periods.pmPeak;
  const worse = pickWorsePeak(am, pm);
  const grade = normGrade(worse.grade);

  if (am.grade === '—' && pm.grade === '—') {
    return {
      id: 'commute',
      title: '9–5 Commute',
      grade: '—',
      summary: 'No weekday peak service',
    };
  }

  if (grade === '—') {
    const missingLabel = am.grade === '—' ? 'No AM peak' : 'No PM peak';
    return {
      id: 'commute',
      title: '9–5 Commute',
      grade: '—',
      summary: `${missingLabel} · AM ${am.grade} · PM ${pm.grade}`,
    };
  }

  const token = gradeToken(grade);
  const cue = formatEffectiveSpacing(worse.hEff, 'full');
  const lead = cue ? `${token.word} (${cue})` : token.word;
  return {
    id: 'commute',
    title: '9–5 Commute',
    grade,
    summary: `${lead} · AM ${am.grade} · PM ${pm.grade}`,
  };
}

function deriveMiddayCard(activeTier: ServiceTierEvaluation): LifestyleCard {
  const periods = activeTier.weekdayPeriods;
  const wdHeadline = normGrade(activeTier.summary.weekdayGrade);

  if (!periods) {
    if (wdHeadline === '—') {
      return {
        id: 'midday',
        title: 'Midday & Errands',
        grade: '—',
        summary: 'No midday service',
      };
    }
    const token = gradeToken(wdHeadline);
    const cue = formatEffectiveSpacing(activeTier.summary.weekdayHEff, 'full');
    return {
      id: 'midday',
      title: 'Midday & Errands',
      grade: wdHeadline,
      summary: cue
        ? `${token.word} (${cue}) · Weekday schedule`
        : `${token.word} · Weekday schedule`,
    };
  }

  const midday = periods.midday;
  const grade = normGrade(midday.grade);
  const peakRuns =
    periods.amPeak.grade !== '—' ||
    periods.pmPeak.grade !== '—' ||
    wdHeadline !== '—';

  if (grade === '—') {
    return {
      id: 'midday',
      title: 'Midday & Errands',
      grade: '—',
      summary: peakRuns
        ? 'No midday service · Peak-only route'
        : 'No midday service',
    };
  }

  const token = gradeToken(grade);
  const cue = formatEffectiveSpacing(midday.hEff, 'full');
  const tripWord = midday.count === 1 ? 'trip' : 'trips';
  const lead = cue ? `${token.word} (${cue})` : token.word;
  return {
    id: 'midday',
    title: 'Midday & Errands',
    grade,
    summary: `${lead} · 10:00–15:00 · ${midday.count} ${tripWord}`,
  };
}

function formatWeekdayEveningPart(
  activeTier: ServiceTierEvaluation,
): string | null {
  const evening = activeTier.weekdayPeriods?.evening;
  if (!evening) {
    return null;
  }
  const eveGrade = normGrade(evening.grade);
  if (eveGrade === '—' || evening.count === 0) {
    return 'No weekday evening';
  }
  const timing = summarizePeriodTiming(
    activeTier.weekday.departuresMod1440,
    WEEKDAY_PERIOD_WINDOWS.evening[0],
    WEEKDAY_PERIOD_WINDOWS.evening[1],
  );
  if (timing.kind === 'ends-early' && timing.lastHhmm) {
    return `Weekday eve ends ${timing.lastHhmm}`;
  }
  if (timing.kind === 'starts-late' && timing.firstHhmm) {
    return `Weekday eve starts ${timing.firstHhmm}`;
  }
  if (
    evening.count === 1 &&
    evening.hEff !== null &&
    evening.hEff >= 360 &&
    timing.firstHhmm
  ) {
    return `Weekday eve at ${timing.firstHhmm}`;
  }
  const compactCue = formatEffectiveSpacing(evening.hEff, 'short');
  return compactCue
    ? `Weekday eve ${eveGrade} (${compactCue})`
    : `Weekday eve ${eveGrade}`;
}

function deriveWeekendCard(
  activeTier: ServiceTierEvaluation,
  tier: DistanceTier,
): {
  card: LifestyleCard;
  isWeekendCliff: boolean;
  isWeekendsOnly: boolean;
  is247: boolean;
  cliffLabel: string | null;
} {
  const wdGrade = normGrade(activeTier.summary.weekdayGrade);
  const weGrade = normGrade(activeTier.summary.weekendGrade);
  const wd247 = Boolean(
    activeTier.summary.is247Weekday || wdGrade.includes('★'),
  );
  const we247 = Boolean(
    activeTier.summary.is247Weekend || weGrade.includes('★'),
  );
  const is247 = wd247 || we247;
  const isWeekendsOnly = wdGrade === '—' && weGrade !== '—';
  const weekendCliff = checkWeekendCliff(wdGrade, weGrade);
  const cliffLabel = weekendCliff
    ? `Weekend Cliff (WD ${wdGrade} → WE ${weGrade})`
    : null;

  const sunSpan = transitFirstLast(activeTier.sunday.departuresMod1440);
  const satSpan = transitFirstLast(activeTier.saturday.departuresMod1440);
  const evePart = formatWeekdayEveningPart(activeTier);

  let startPart: string;
  if (we247) {
    startPart = 'Runs 24/7';
  } else if (weGrade === '—') {
    if (satSpan && !sunSpan) {
      startPart = `Sat starts ${satSpan[0]} · No Sun service`;
    } else if (sunSpan && !satSpan) {
      startPart = `Sun starts ${sunSpan[0]} · No Sat service`;
    } else {
      startPart = 'No weekend service';
    }
  } else if (sunSpan) {
    startPart = `Sun starts ${sunSpan[0]}`;
  } else if (satSpan) {
    startPart = `Sat starts ${satSpan[0]}`;
  } else {
    startPart = 'Weekend service';
  }

  let tailPart = evePart;
  if (!tailPart && weGrade !== '—') {
    const weToken = gradeToken(weGrade);
    const weCue = formatEffectiveSpacing(
      activeTier.summary.weekendHEff,
      'full',
    );
    tailPart = weCue ? `${weToken.word} (${weCue})` : weToken.word;
  }

  const summary = tailPart ? `${startPart} · ${tailPart}` : startPart;
  const maxGapMin = tier === 'Regional' ? 60 : 30;
  const note = is247
    ? we247
      ? `24/7 all-night coverage (max gap ${formatCutoff('≤', maxGapMin)})`
      : `Weekdays: 24/7 all-night coverage (max gap ${formatCutoff('≤', maxGapMin)})`
    : undefined;

  const tag = cliffLabel ?? (isWeekendsOnly ? 'Weekends only' : undefined);
  const tagTone: LifestyleTagTone | undefined = cliffLabel
    ? 'cliff'
    : isWeekendsOnly
      ? 'info'
      : undefined;

  return {
    card: {
      id: 'weekend',
      title: 'Weekends & Late Night',
      grade: weGrade,
      summary,
      ...(tag ? {tag} : {}),
      ...(tagTone ? {tagTone} : {}),
      ...(note ? {note} : {}),
    },
    isWeekendCliff: weekendCliff,
    isWeekendsOnly,
    is247,
    cliffLabel,
  };
}

/**
 * Derives the 3-card real-life schedule convenience readout (`9–5 Commute`,
 * `Midday & Errands`, and `Weekends & Late Night`) from an existing corridor
 * tier evaluation without altering any headline WaitGrade values.
 */
export function deriveLifestyleReadout(
  activeTier: ServiceTierEvaluation,
  tier: DistanceTier,
  _modes?: readonly ModeCode[],
): LifestyleReadout {
  const commute = deriveCommuteCard(activeTier);
  const midday = deriveMiddayCard(activeTier);
  const weekend = deriveWeekendCard(activeTier, tier);

  return {
    cards: [commute, midday, weekend.card],
    isWeekendCliff: weekend.isWeekendCliff,
    isWeekendsOnly: weekend.isWeekendsOnly,
    is247: weekend.is247,
    cliffLabel: weekend.cliffLabel,
  };
}
