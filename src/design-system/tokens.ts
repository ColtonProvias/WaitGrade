import {formatClockHhmm} from '../core/headway.js';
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
      bg: '#007A3D',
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
      bg: '#E5A000',
      fg: '#0B0D10',
      soft: '#FFFBEB',
      softText: '#92400E',
      border: '#FDE68A',
      label: 'SOLID',
      word: 'Solid',
      feel: 'Dependable',
    },
    D: {
      bg: '#B54700',
      fg: '#FFFFFF',
      soft: '#FFF7ED',
      softText: '#9A3412',
      border: '#FED7AA',
      label: 'INCONVENIENT',
      word: 'Inconvenient',
      feel: 'Check schedule',
    },
    F: {
      bg: '#C41E22',
      fg: '#FFFFFF',
      soft: '#FEF2F2',
      softText: '#991B1B',
      border: '#FECACA',
      label: 'POOR',
      word: 'Poor',
      feel: 'Plan ahead',
    },
    '—': {
      bg: '#E2E8F0',
      fg: '#0F172A',
      soft: '#F8FAFC',
      softText: '#334155',
      border: '#CBD5E1',
      label: 'NO SERVICE',
      word: 'No service',
      feel: 'Does not run',
    },
  };

/** CSS repeating-linear-gradient hatch background for zero-service tiles on light surfaces. */
export const HATCH_LIGHT_BG =
  'repeating-linear-gradient(-45deg, #F1F5F9, #F1F5F9 3px, #CBD5E1 3px, #CBD5E1 4.5px)';

/** CSS repeating-linear-gradient hatch background for zero-service tiles on dark surfaces. */
export const HATCH_DARK_BG =
  'repeating-linear-gradient(-45deg, #1E293B, #1E293B 3px, #334155 3px, #334155 4.5px)';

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

/** Schedule-bar accent stroke colors keyed by {@link ModeCode}. */
export const TIMELINE_COLORS: Record<ModeCode, string> = {
  HSR: '#005EA5',
  RAIL: '#005EA5',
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
 * contrast-matched text ink; for active grades, returns `GRADE_META` solid fill colors.
 */
export function cellStyleForGrade(
  g: string | null | undefined,
  darkSurface = false,
): {bg: string; fg: string} {
  const key = baseGradeKey(g);
  if (key === '—') {
    return {
      bg: darkSurface ? HATCH_DARK_BG : HATCH_LIGHT_BG,
      fg: darkSurface ? '#E2E8F0' : '#0F172A',
    };
  }
  const meta = GRADE_META[key];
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

/** Returns a concise rider-facing convenience summary headline for a weekday/weekend grade pair. */
export function convenienceHeadline(
  wdGrade: DisplayGrade | string,
  weGrade: DisplayGrade | string,
): string {
  const wd = baseGradeKey(wdGrade);
  const we = baseGradeKey(weGrade);

  if (wd === '—' && we === '—') {
    return 'No trains operate between these stations in the current schedule.';
  }
  if (wd === '—') {
    return 'Weekends only — no weekday service runs on this corridor.';
  }
  if (we === '—') {
    return 'Weekdays only — no weekend service runs on this corridor.';
  }
  if (wd === 'A' && we === 'A') {
    return 'Extremely convenient every day — just walk up and board.';
  }
  if ((wd === 'A' || wd === 'B') && (we === 'A' || we === 'B' || we === 'C')) {
    return 'Very convenient on weekdays — just show up without checking a schedule.';
  }
  if (wd === 'A' || wd === 'B') {
    return 'Convenient on weekdays — check departure times on weekends.';
  }
  if (wd === 'C' && (we === 'A' || we === 'B' || we === 'C')) {
    return 'Dependable service all week with predictable waits.';
  }
  if (wd === 'C') {
    return 'Dependable on weekdays; plan ahead slightly on weekends.';
  }
  if (wd === 'D' && we === 'F') {
    return 'Timed departures on weekdays — sparse service on weekends.';
  }
  if (wd === 'D') {
    return 'Scheduled departures — worth checking departure times before leaving.';
  }
  return 'Infrequent service — check departure times and plan ahead.';
}
