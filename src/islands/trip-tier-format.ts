import {WEEKDAY_PERIOD_WINDOWS} from '../core/headway.js';
import type {GradeLetter, ServiceTierEvaluation} from '../core/types.js';
import {formatDuration} from '../core/units.js';

/** Builds display metadata cards for the four weekday time-of-day windows. */
export function buildWeekdayPeriodCards(
  weekdayPeriods: ServiceTierEvaluation['weekdayPeriods'],
) {
  if (!weekdayPeriods) {
    return null;
  }
  return [
    {
      label: 'AM Peak',
      window: '07:00–09:00',
      bounds: WEEKDAY_PERIOD_WINDOWS.amPeak,
      m: weekdayPeriods.amPeak,
    },
    {
      label: 'Midday',
      window: '10:00–15:00',
      bounds: WEEKDAY_PERIOD_WINDOWS.midday,
      m: weekdayPeriods.midday,
    },
    {
      label: 'PM Peak',
      window: '16:30–18:30',
      bounds: WEEKDAY_PERIOD_WINDOWS.pmPeak,
      m: weekdayPeriods.pmPeak,
    },
    {
      label: 'Evening',
      window: '19:00–23:00',
      bounds: WEEKDAY_PERIOD_WINDOWS.evening,
      m: weekdayPeriods.evening ?? {hEff: null, grade: '—', count: 0},
    },
  ];
}

/** Narrows a display grade string to an active letter grade, or `null` for `'—'`. */
export function toBaseGrade(g: string): GradeLetter | null {
  return g === 'A' || g === 'B' || g === 'C' || g === 'D' || g === 'F'
    ? g
    : null;
}

/** Normalizes a display grade string into a lowercase `data-grade` attribute value. */
export function gradeAttr(g: string): string {
  return g === '—' || !g ? 'none' : g.toLowerCase();
}

/** Formats a fastest-to-median ride duration range (e.g. `~18 min–26 min ride` or `~18 min ride`). */
export function formatRideSpan(
  minDurMin: number | null,
  medianDurMin: number | null,
): string | null {
  if (minDurMin === null || !Number.isFinite(minDurMin) || minDurMin <= 0) {
    return null;
  }
  const lo = Math.round(minDurMin);
  const hi =
    medianDurMin !== null && Number.isFinite(medianDurMin)
      ? Math.round(medianDurMin)
      : lo;
  if (hi - lo >= 5) {
    return `~${formatDuration(lo)}–${formatDuration(hi)} ride`;
  }
  return `~${formatDuration(lo)} ride`;
}

/** Deduplicates `' · '`-separated operator/tagline segments and appends an optional ride span. */
export function formatTierTagline(
  tagline: string,
  rideSpan: string | null,
): string {
  const parts = [...tagline.split(' · ').map((p) => p.trim()), rideSpan].filter(
    (p): p is string => Boolean(p),
  );
  return [...new Set(parts)].join(' · ');
}
