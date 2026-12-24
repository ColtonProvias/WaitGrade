import {fmtDur} from '../design-system/tokens.js';

/** Formats a fastest-to-median ride duration range (e.g. `~18m–26m ride` or `~18m ride`). */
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
    return `~${fmtDur(lo)}–${fmtDur(hi)} ride`;
  }
  return `~${fmtDur(lo)} ride`;
}

/** Formats a compact average-wait caption (`~4.2m`) for `56px` hero grade tiles. */
export function formatSubCaption(hEff: number | null): string | undefined {
  if (hEff === null || !Number.isFinite(hEff) || hEff <= 0) {
    return undefined;
  }
  return `~${(hEff / 2).toFixed(1)}m`;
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
