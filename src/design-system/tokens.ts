import {GRADE_WORDS, baseGradeKey} from '../core/grade-labels.js';
import {formatClockHhmm, type PeriodTimingCue} from '../core/headway.js';
import {modeNounsForModes, transitFirstLast} from '../core/service-labels.js';
import type {DisplayGrade, ModeCode} from '../core/types.js';
import {formatDuration, formatEffectiveSpacing} from '../core/units.js';
import {xmlEsc} from '../core/xml-escape.js';

export {GRADE_WORDS, baseGradeKey, modeNounsForModes, transitFirstLast, xmlEsc};

/** Color, contrast-safe text, border, and editorial copy tokens for one base grade letter. */
export interface GradeToken {
  bg: string;
  fg: string;
  soft: string;
  softText: string;
  border: string;
  label: string;
  word: string;
  feel: string;
}

/**
 * WCAG AA/AAA-calibrated color palette and rider-facing copy keyed by normalized
 * base WaitGrade letter (`'A'`–`'F'` or `'—'`).
 */
export const GRADE_META: Record<'A' | 'B' | 'C' | 'D' | 'F' | '—', GradeToken> =
  {
    A: {
      bg: '#00723A',
      fg: '#FFFFFF',
      soft: '#F0F9F4',
      softText: '#065F46',
      border: '#A7F3D0',
      label: 'GREAT',
      word: GRADE_WORDS.A,
      feel: 'Just show up',
    },
    B: {
      bg: '#005EA5',
      fg: '#FFFFFF',
      soft: '#F0F7FC',
      softText: '#1E40AF',
      border: '#BFDBFE',
      label: 'GOOD',
      word: GRADE_WORDS.B,
      feel: 'Short wait',
    },
    C: {
      bg: '#D99400',
      fg: '#111827',
      soft: '#FFFBEB',
      softText: '#92400E',
      border: '#FDE68A',
      label: 'SOLID',
      word: GRADE_WORDS.C,
      feel: 'Dependable',
    },
    D: {
      bg: '#B04500',
      fg: '#FFFFFF',
      soft: '#FFF7ED',
      softText: '#9A3412',
      border: '#FED7AA',
      label: 'LIMITED',
      word: GRADE_WORDS.D,
      feel: 'Check times',
    },
    F: {
      bg: '#B91C1C',
      fg: '#FFFFFF',
      soft: '#FEF2F2',
      softText: '#991B1B',
      border: '#FECACA',
      label: 'INFREQUENT',
      word: GRADE_WORDS.F,
      feel: 'Plan ahead',
    },
    '—': {
      bg: '#F3F4F6',
      fg: '#1F2937',
      soft: '#F8FAFC',
      softText: '#374151',
      border: '#CFD4DC',
      label: 'NO SERVICE',
      word: GRADE_WORDS['—'],
      feel: 'None scheduled',
    },
  };

/** Dark-surface WCAG 2.2 AA grade fill and foreground ink tokens per ADR 0014. */
export const GRADE_META_DARK: Record<
  'A' | 'B' | 'C' | 'D' | 'F' | '—',
  {bg: string; fg: string; border: string}
> = {
  A: {bg: '#34D399', fg: '#042116', border: '#34D399'},
  B: {bg: '#60A5FA', fg: '#06172B', border: '#60A5FA'},
  C: {bg: '#F5B82E', fg: '#140E00', border: '#F5B82E'},
  D: {bg: '#F08B43', fg: '#1C0B00', border: '#F08B43'},
  F: {bg: '#F26464', fg: '#1F0505', border: '#F26464'},
  '—': {bg: '#181D24', fg: '#D1D5DB', border: '#303946'},
};

/** Canonical mode-pill background hex colors keyed by {@link ModeCode}. */
export const MODE_COLORS: Record<ModeCode, string> = {
  HSR: '#0B0D10',
  RAIL: '#0B0D10',
  METRO: '#005EA5',
  LRT: '#007A3D',
  BRT: '#0F766E',
  BUS: '#475569',
  FERRY: '#0369A1',
};

/**
 * Looks up the {@link GradeToken} for any display grade string, falling back to the `'—'`
 * zero-service token for invalid or missing grades.
 */
export function gradeToken(g: string | null | undefined): GradeToken {
  return GRADE_META[baseGradeKey(g)];
}

/**
 * Formats a positive duration in minutes into readable SI text (`18 min`, `1 hr 5 min`).
 * Returns `'—'` for `null`, `undefined`, non-finite, or non-positive values (`<= 0`).
 */
export function fmtDur(mins: number | null | undefined): string {
  return formatDuration(mins);
}

/** Formats minutes mod 1440 as zero-padded `HH:MM` clock time via {@link formatClockHhmm}. */
export function fmtHhmm(min: number): string {
  return formatClockHhmm(min);
}

/**
 * Threshold (effective headway minutes) above which a single departure in a window
 * renders `Departs at HH:MM` instead of an inflated overnight-boundary wait average.
 */
const SINGLE_TRIP_DISPLAY_CUTOFF_MIN = 360;

/** Formats the secondary metadata line for a time-of-day diagnostic card. */
export function formatPeriodMeta(
  metrics: {hEff: number | null; count: number},
  timing: PeriodTimingCue,
  pluralNoun: string,
): string {
  const tripWord = metrics.count === 1 ? 'trip' : 'trips';
  if (metrics.hEff === null || metrics.count === 0) {
    return `No ${pluralNoun} · ${metrics.count} ${tripWord}`;
  }
  if (timing.kind === 'ends-early' && timing.lastHhmm) {
    return `Ends at ${timing.lastHhmm} · ${metrics.count} ${tripWord}`;
  }
  if (timing.kind === 'starts-late' && timing.firstHhmm) {
    return `Starts at ${timing.firstHhmm} · ${metrics.count} ${tripWord}`;
  }
  if (
    metrics.count === 1 &&
    metrics.hEff >= SINGLE_TRIP_DISPLAY_CUTOFF_MIN &&
    timing.firstHhmm
  ) {
    return `Departs at ${timing.firstHhmm} · 1 trip`;
  }
  const spacing = formatEffectiveSpacing(metrics.hEff, 'full');
  if (!spacing) {
    return `No ${pluralNoun} · ${metrics.count} ${tripWord}`;
  }
  return `${spacing} · ${metrics.count} ${tripWord}`;
}

/** Returns a concise rider-facing convenience summary headline for a weekday/weekend grade pair. */
export function convenienceHeadline(
  wdGrade: DisplayGrade | string,
  weGrade: DisplayGrade | string,
  modes?: readonly string[] | null,
): string {
  const wd = baseGradeKey(wdGrade);
  const we = baseGradeKey(weGrade);
  const nouns = modeNounsForModes(modes ?? ['rail']);
  const wd247 = String(wdGrade).includes('★');
  const we247 = String(weGrade).includes('★');
  const all247Suffix =
    wd247 && we247 ? ' (24/7)' : wd247 ? ' (24/7 weekdays)' : '';

  if (wd === '—' && we === '—') {
    return `No ${nouns.plural} operate between these stations in the current schedule.`;
  }
  if (wd === '—') {
    return 'Weekends only — no weekday service runs on this corridor.';
  }
  if (we === '—') {
    return 'Weekdays only — no weekend service runs on this corridor.';
  }
  if (wd === 'A' && we === 'A') {
    return wd247 && we247
      ? 'Extremely convenient 24/7 every day — just walk up and board anytime.'
      : 'Extremely convenient every day — just walk up and board.';
  }
  if ((wd === 'A' || wd === 'B') && (we === 'A' || we === 'B' || we === 'C')) {
    return `Very convenient on weekdays${all247Suffix} — just show up without checking a schedule.`;
  }
  if (wd === 'A' || wd === 'B') {
    return `Convenient on weekdays${wd247 ? ' (runs 24/7)' : ''} — check departure times on weekends.`;
  }
  if (wd === 'C' && (we === 'A' || we === 'B' || we === 'C')) {
    return `Dependable service all week${all247Suffix} with predictable waits.`;
  }
  if (wd === 'C') {
    return `Dependable on weekdays${wd247 ? ' (runs 24/7)' : ''}; plan ahead slightly on weekends.`;
  }
  if (wd === 'D' && we === 'F') {
    return `Timed departures on weekdays${wd247 ? ' (runs 24/7)' : ''} — sparse service on weekends.`;
  }
  if (wd === 'D') {
    return `Scheduled departures${all247Suffix} — worth checking departure times before leaving.`;
  }
  if (wd247 && we247) {
    return 'Infrequent 24/7 service — runs round the clock, but with long gaps, so check departure times.';
  }
  if (wd247) {
    return 'Infrequent 24/7 weekday service — runs round the clock, but with long gaps, so check departure times.';
  }
  return 'Infrequent service — check departure times and plan ahead.';
}
