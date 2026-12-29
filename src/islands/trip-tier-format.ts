import {formatDuration} from '../core/units.js';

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
