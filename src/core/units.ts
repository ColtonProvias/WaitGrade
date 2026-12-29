/**
 * Canonical SI-unit and frequency-metric formatting helpers for WaitGrade.
 *
 * Every user-facing duration, headway, distance, and delta string should flow
 * through this module so `min`, `hr`, `km`, and `m` stay unambiguous across
 * HTML, SVG, OG cards, and scripts.
 */

/** Canonical footnote explaining effective spacing for riders. */
export const EFFECTIVE_SPACING_FOOTNOTE =
  'Effective spacing equals how often vehicles run when evenly spaced; uneven gaps raise it.';

/** Output density variants for {@link formatEffectiveSpacing}. */
export type EffectiveSpacingStyle = 'full' | 'short' | 'bare';

/** Formatting options for {@link formatMinutes}. */
export interface FormatMinutesOptions {
  /** Prefix with `~` to indicate an approximate or effective value. */
  approx?: boolean;
  /** Round to the nearest integer even below 10 minutes. */
  integer?: boolean;
}

/** Formatting options for {@link formatDistanceKm}. */
export interface FormatDistanceKmOptions {
  /** Prefix the kilometer value with `~`. */
  approx?: boolean;
  /** Append a parenthetical mile conversion (e.g. `16 km (9.9 mi)`). */
  includeMiles?: boolean;
  /** Mark the parenthetical mile conversion as estimated (`, est.`). */
  estimated?: boolean;
}

const KM_TO_MILES = 0.621371;

/**
 * Formats a numeric minute value without a unit suffix: 1 decimal below `10`
 * (`4.2`), rounded integer at or above `10` (`14`, `28`). Values just below
 * `10` such as `9.96` check the unrounded threshold and format as `'10.0'`.
 */
export function formatMinutesValue(mins: number): string {
  const abs = Math.abs(mins);
  const rounded = abs >= 10 ? Math.round(mins).toString() : mins.toFixed(1);
  if (Object.is(rounded, '-0') || rounded === '-0.0') {
    return '0.0';
  }
  return rounded;
}

/**
 * Formats a minute value with the SI `min` unit (e.g. `4.2 min`, `~14 min`, `5 min`).
 */
export function formatMinutes(
  mins: number,
  opts?: FormatMinutesOptions,
): string {
  const val = opts?.integer
    ? Math.round(mins).toString()
    : formatMinutesValue(mins);
  const prefix = opts?.approx ? '~' : '';
  return `${prefix}${val} min`;
}

/**
 * Formats effective headway spacing (`H_eff`) using canonical wording:
 * - `'full'`: `~4.2 min effective spacing`
 * - `'short'`: `~4.2 min effective`
 * - `'bare'`: `~4.2 min`
 *
 * Returns `null` when `hEff` is absent, non-finite, or non-positive.
 */
export function formatEffectiveSpacing(
  hEff: number | null | undefined,
  style: EffectiveSpacingStyle = 'full',
): string | null {
  if (
    hEff === null ||
    hEff === undefined ||
    !Number.isFinite(hEff) ||
    hEff <= 0
  ) {
    return null;
  }
  const val = formatMinutesValue(hEff);
  if (style === 'short') {
    return `~${val} min effective`;
  }
  if (style === 'bare') {
    return `~${val} min`;
  }
  return `~${val} min effective spacing`;
}

/**
 * Formats a positive duration in minutes into readable SI text (`18 min`,
 * `1 hr`, `1 hr 5 min`). Returns `'—'` for `null`, `undefined`, non-finite, or
 * non-positive values (`<= 0`).
 */
export function formatDuration(mins: number | null | undefined): string {
  if (
    mins === null ||
    mins === undefined ||
    !Number.isFinite(mins) ||
    mins <= 0
  ) {
    return '—';
  }
  const m = Math.round(mins);
  if (m < 60) {
    return `${m} min`;
  }
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h} hr` : `${h} hr ${rem} min`;
}

/**
 * Formats a duration in minutes as hours with trailing `.0` stripped
 * (e.g. `1080` → `'18 hr'`, `1050` → `'17.5 hr'`, `390` → `'6.5 hr'`).
 */
export function formatHours(mins: number): string {
  const rounded = Math.round((mins / 60) * 10) / 10;
  const numStr = Number.isInteger(rounded)
    ? rounded.toFixed(0)
    : rounded.toFixed(1);
  return `${numStr} hr`;
}

/**
 * Formats a distance in kilometers with 1 decimal below `10 km` (`1.7 km`) and
 * rounded integer at or above `10 km` (`59 km`). Optionally appends miles.
 */
export function formatDistanceKm(
  km: number,
  opts?: FormatDistanceKmOptions,
): string {
  const kmVal = km >= 10 ? Math.round(km).toString() : km.toFixed(1);
  const kmStr = `${opts?.approx ? '~' : ''}${kmVal} km`;
  if (!opts?.includeMiles) {
    return kmStr;
  }
  const mi = km * KM_TO_MILES;
  const miVal = mi >= 10 ? Math.round(mi).toString() : mi.toFixed(1);
  const est = opts.estimated ? ', est.' : '';
  return `${kmStr} (${miVal} mi${est})`;
}

/** Formats a distance in meters rounded to the nearest integer (e.g. `420 m`). */
export function formatMeters(meters: number): string {
  return `${Math.round(meters)} m`;
}

/** Formats a grade threshold cutoff comparison (e.g. `≤ 15 min`, `> 30 min`). */
export function formatCutoff(op: '≤' | '>' | '<', limitMin: number): string {
  return `${op} ${Math.round(limitMin)} min`;
}

/**
 * Formats a signed change in minutes (e.g. `+6 min`, `-2.5 min`, `0 min`)
 * using {@link formatMinutesValue} for the magnitude.
 */
export function formatDeltaMinutes(delta: number): string {
  if (!Number.isFinite(delta) || delta === 0) {
    return '0 min';
  }
  const mag = formatMinutesValue(Math.abs(delta));
  if (mag === '0' || mag === '0.0') {
    return '0 min';
  }
  const sign = delta > 0 ? '+' : '-';
  return `${sign}${mag} min`;
}
