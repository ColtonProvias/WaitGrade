import {formatClockHhmm, type PeriodTimingCue} from '../core/headway.js';
import {normGrade} from '../core/tiers.js';
import type {DisplayGrade, ModeCode} from '../core/types.js';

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
      word: 'Great',
      feel: 'Just show up',
    },
    B: {
      bg: '#005EA5',
      fg: '#FFFFFF',
      soft: '#F0F7FC',
      softText: '#1E40AF',
      border: '#BFDBFE',
      label: 'GOOD',
      word: 'Good',
      feel: 'Short wait',
    },
    C: {
      bg: '#D99400',
      fg: '#111827',
      soft: '#FFFBEB',
      softText: '#92400E',
      border: '#FDE68A',
      label: 'SOLID',
      word: 'Solid',
      feel: 'Dependable',
    },
    D: {
      bg: '#B04500',
      fg: '#FFFFFF',
      soft: '#FFF7ED',
      softText: '#9A3412',
      border: '#FED7AA',
      label: 'LIMITED',
      word: 'Limited',
      feel: 'Check times',
    },
    F: {
      bg: '#B91C1C',
      fg: '#FFFFFF',
      soft: '#FEF2F2',
      softText: '#991B1B',
      border: '#FECACA',
      label: 'INFREQUENT',
      word: 'Infrequent',
      feel: 'Plan ahead',
    },
    '—': {
      bg: '#F3F4F6',
      fg: '#1F2937',
      soft: '#F8FAFC',
      softText: '#374151',
      border: '#CFD4DC',
      label: 'NO SERVICE',
      word: 'No service',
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

/** CSS repeating-linear-gradient hatch background for zero-service tiles on light surfaces. */
export const HATCH_LIGHT_BG =
  'repeating-linear-gradient(-45deg, #F3F4F6, #F3F4F6 3px, #CFD4DC 3px, #CFD4DC 4.5px)';

/** CSS repeating-linear-gradient hatch background for zero-service tiles on dark surfaces. */
export const HATCH_DARK_BG =
  'repeating-linear-gradient(-45deg, #181D24, #181D24 3px, #303946 3px, #303946 4.5px)';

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
 * Strips any `'★'` marker and normalizes `g` via {@link normGrade} to return its base
 * palette key (`'A'`–`'F'` or `'—'`). Unrecognized or empty inputs return `'—'`.
 */
export function baseGradeKey(
  g: string | null | undefined,
): 'A' | 'B' | 'C' | 'D' | 'F' | '—' {
  const ng = normGrade(g);
  const base = ng.replace('★', '');
  if (
    base === 'A' ||
    base === 'B' ||
    base === 'C' ||
    base === 'D' ||
    base === 'F' ||
    base === '—'
  ) {
    return base;
  }
  return '—';
}

/**
 * Looks up the {@link GradeToken} for any display grade string, falling back to the `'—'`
 * zero-service token for invalid or missing grades.
 */
export function gradeToken(g: string | null | undefined): GradeToken {
  return GRADE_META[baseGradeKey(g)];
}

/**
 * Resolves HTML CSS `background` and `color` values for a grade cell.
 * For `'—'` (zero service), returns the surface-appropriate diagonal hatch gradient and
 * contrast-matched text ink; for active grades, returns `GRADE_META` (or `GRADE_META_DARK`) solid fill colors.
 */
export function cellStyleForGrade(
  g: string | null | undefined,
  darkSurface = false,
): {bg: string; fg: string} {
  const key = baseGradeKey(g);
  if (key === '—') {
    return {
      bg: darkSurface ? HATCH_DARK_BG : HATCH_LIGHT_BG,
      fg: darkSurface ? GRADE_META_DARK['—'].fg : GRADE_META['—'].fg,
    };
  }
  const meta = darkSurface ? GRADE_META_DARK[key] : GRADE_META[key];
  return {bg: meta.bg, fg: meta.fg};
}

function stripIllegalXmlChars(value: string): string {
  let out = '';
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (
      (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) ||
      (c >= 0x7f && c <= 0x84) ||
      (c >= 0x86 && c <= 0x9f) ||
      c === 0xfffe ||
      c === 0xffff
    ) {
      if (i > start) {
        out += value.slice(start, i);
      }
      start = i + 1;
    }
  }
  return start === 0 ? value : out + value.slice(start);
}

/** Escapes `&`, `<`, `>`, `"`, and `'` and strips illegal XML 1.0 control characters for safe SVG/XML output. */
export function xmlEsc(value: string): string {
  return stripIllegalXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Formats a positive duration in minutes into compact rider text (`18m`, `1h05m`).
 * Returns `'—'` for `null`, `undefined`, or non-positive values (`<= 0`).
 */
export function fmtDur(mins: number | null | undefined): string {
  if (mins === null || mins === undefined || mins <= 0) {
    return '—';
  }
  const m = Math.round(mins);
  if (m < 60) {
    return `${m}m`;
  }
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h${String(rem).padStart(2, '0')}m`;
}

/** Formats distance in kilometers with 1 decimal place below `10 km` and rounded integers from `10 km` up. */
export function fmtKm(km: number): string {
  return km >= 10 ? `${Math.round(km)}km` : `${km.toFixed(1)}km`;
}

/** Formats minutes mod 1440 as zero-padded `HH:MM` clock time via {@link formatClockHhmm}. */
export function fmtHhmm(min: number): string {
  return formatClockHhmm(min);
}

/**
 * Computes `[first, last]` formatted `HH:MM` departures along a `03:30`-anchored transit
 * service day so post-midnight owl trips sort after evening departures rather than before morning.
 * Returns `null` when `departures` is empty.
 */
export function transitFirstLast(
  departures: readonly number[],
): [string, string] | null {
  if (!departures || departures.length === 0) {
    return null;
  }
  const ordered = [...departures].sort((a, b) => {
    const aa = (((a - 210) % 1440) + 1440) % 1440;
    const bb = (((b - 210) % 1440) + 1440) % 1440;
    return aa - bb;
  });
  return [fmtHhmm(ordered[0]), fmtHhmm(ordered[ordered.length - 1])];
}

/** Grammatically matched lowercase and capitalized nouns for a station or route's transit mode(s). */
export interface ModeNouns {
  /** Plural lowercase noun: `trains`, `buses`, `ferries`, or `departures`. */
  plural: string;
  /** Singular lowercase noun: `train`, `bus`, `ferry`, or `departure`. */
  singular: string;
  /** Uppercase bar pill label suffix: `TRAINS`, `BUSES`, `FERRIES`, or `DEPARTURES`. */
  pillUpper: string;
}

/**
 * Resolves mode-appropriate nouns (`trains` / `buses` / `ferries` / `departures`) from a
 * corridor or station's set of transit modes. Mixed modes (for example rail + BRT/ferry) use
 * the neutral fallback `departures`.
 */
export function modeNounsForModes(modes?: readonly string[] | null): ModeNouns {
  const uniq = new Set(
    (modes ?? []).map((m) => m.trim().toUpperCase()).filter(Boolean),
  );
  const isRailLike = (m: string) =>
    m === 'HSR' ||
    m === 'RAIL' ||
    m === 'METRO' ||
    m === 'LRT' ||
    m === 'LIGHT-RAIL' ||
    m === 'TRAM';
  const isBusLike = (m: string) => m === 'BRT' || m === 'BUS';

  if (uniq.size === 1) {
    const [only] = Array.from(uniq);
    if (isBusLike(only)) {
      return {plural: 'buses', singular: 'bus', pillUpper: 'BUSES'};
    }
    if (only === 'FERRY') {
      return {plural: 'ferries', singular: 'ferry', pillUpper: 'FERRIES'};
    }
    if (isRailLike(only)) {
      return {plural: 'trains', singular: 'train', pillUpper: 'TRAINS'};
    }
  }
  if (uniq.size > 1) {
    const all = Array.from(uniq);
    if (all.every(isRailLike)) {
      return {plural: 'trains', singular: 'train', pillUpper: 'TRAINS'};
    }
    if (all.every(isBusLike)) {
      return {plural: 'buses', singular: 'bus', pillUpper: 'BUSES'};
    }
    if (all.every((m) => m === 'FERRY')) {
      return {plural: 'ferries', singular: 'ferry', pillUpper: 'FERRIES'};
    }
    return {
      plural: 'departures',
      singular: 'departure',
      pillUpper: 'DEPARTURES',
    };
  }
  return {plural: 'departures', singular: 'departure', pillUpper: 'DEPARTURES'};
}

/**
 * Formats the plain-English random-arrival average wait cue (`~2.6m avg wait`) corresponding
 * to a 1-decimal effective headway (`H_eff / 2`). Returns `null` when `hEff` is absent.
 */
export function formatAvgWaitCue(
  hEff: number | null | undefined,
): string | null {
  if (
    hEff === null ||
    hEff === undefined ||
    !Number.isFinite(hEff) ||
    hEff <= 0
  ) {
    return null;
  }
  const half = hEff / 2;
  const rounded = half >= 10 ? Math.round(half).toString() : half.toFixed(1);
  return `~${rounded}m avg wait`;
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
  const cue = formatAvgWaitCue(metrics.hEff);
  return `every ~${metrics.hEff.toFixed(1)}m${cue ? ` (${cue})` : ''} · ${metrics.count} ${tripWord}`;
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
