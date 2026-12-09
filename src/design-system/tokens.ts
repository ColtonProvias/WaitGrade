import {normGrade} from '../core/tiers.js';
import type {DisplayGrade, ModeCode} from '../core/types.js';

/** Color, contrast, and descriptive label tokens for a single WaitGrade letter. */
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

/** Visual palette and editorial labels keyed by base WaitGrade letter. */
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
      bg: '#D45500',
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

/** CSS repeating-linear-gradient hatch background for no-service light tiles. */
export const HATCH_LIGHT_BG =
  'repeating-linear-gradient(-45deg, #F1F5F9, #F1F5F9 3px, #CBD5E1 3px, #CBD5E1 4.5px)';

/** CSS repeating-linear-gradient hatch background for no-service dark tiles. */
export const HATCH_DARK_BG =
  'repeating-linear-gradient(-45deg, #1E293B, #1E293B 3px, #334155 3px, #334155 4.5px)';

/** Canonical pill background colors keyed by transit ModeCode. */
export const MODE_COLORS: Record<ModeCode, string> = {
  HSR: '#0B0D10',
  RAIL: '#0B0D10',
  METRO: '#005EA5',
  LRT: '#007A3D',
  BRT: '#0F766E',
  BUS: '#475569',
  FERRY: '#0369A1',
};

/** Timeline line stroke colors keyed by transit ModeCode. */
export const TIMELINE_COLORS: Record<ModeCode, string> = {
  HSR: '#005EA5',
  RAIL: '#005EA5',
  METRO: '#005EA5',
  LRT: '#007A3D',
  BRT: '#0F766E',
  BUS: '#475569',
  FERRY: '#0369A1',
};

/** Strips any 24/7 `★` marker from a display grade to return its base letter key. */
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

/** Returns the GradeToken metadata corresponding to any display grade string. */
export function gradeToken(g: string | null | undefined): GradeToken {
  return GRADE_META[baseGradeKey(g)];
}

/** Resolves background and foreground colors for a badge grade cell by surface. */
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

/** Escapes XML/HTML special characters for safe SVG and markup interpolation. */
export function xmlEsc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Formats a duration in minutes into compact rider-friendly text (`18m`, `1h05m`). */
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

/** Formats distance in kilometers with one decimal under 10 km or integer above. */
export function fmtKm(km: number): string {
  return km >= 10 ? `${Math.round(km)}km` : `${km.toFixed(1)}km`;
}

/** Formats minutes mod 1440 as zero-padded `HH:MM` clock time. */
export function fmtHhmm(min: number): string {
  const mi = ((Math.round(min) % 1440) + 1440) % 1440;
  const hh = Math.floor(mi / 60);
  const mm = mi % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Find first and last departures along a 03:30-anchored service day so post-midnight owls stay grouped at night.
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

/** Returns a plain-English rider convenience headline for a WD/WE grade pair. */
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
