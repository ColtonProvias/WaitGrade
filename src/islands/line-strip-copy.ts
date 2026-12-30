import {formatEffectiveSpacing, formatMinutes} from '../core/units.js';

/** Formats an effective spacing value in minutes or returns an em dash when unavailable. */
export function fmtEffUnit(h: number | null): string {
  return h !== null && Number.isFinite(h)
    ? formatMinutes(h, {approx: true})
    : '—';
}

/** Formats a parenthesized effective spacing string for testimony citations. */
export function fmtEffParen(h: number | null): string {
  return h !== null && Number.isFinite(h)
    ? ` (${formatMinutes(h, {approx: true})})`
    : '';
}

/** Formats a weekday or weekend effective spacing cue with a fallback no-service label. */
export function fmtDayEffCue(
  prefix: 'Weekday' | 'Weekend',
  hEff: number | null,
  noServiceLabel: string,
): string {
  const spacing = formatEffectiveSpacing(hEff, 'short');
  return spacing ? `${prefix} ${spacing}` : noServiceLabel;
}
