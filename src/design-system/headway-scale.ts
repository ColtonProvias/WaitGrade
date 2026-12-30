import {TIER_THRESHOLDS, gradeForHEff} from '../core/tiers.js';
import type {DistanceTier, GradeLetter} from '../core/types.js';
import {formatMinutes} from '../core/units.js';
import {GRADE_META, GRADE_META_DARK, xmlEsc} from './tokens.js';

/** Linear axis metadata for one WaitGrade distance tier. */
export interface HeadwayScaleSpec {
  readonly tier: DistanceTier;
  readonly label: string;
  readonly maxMin: number;
  readonly maxLabel: string;
  readonly cutoffs: readonly [number, number, number, number];
}

/** Configuration for rendering the ADR 0014 linear headway scale track. */
export interface HeadwayScaleOptions {
  /** Corridor distance tier controlling the linear scale ceiling and cutoffs. */
  tier: DistanceTier;
  /** Weekday effective headway in minutes (`null` omits the Weekday marker). */
  weekdayHEff?: number | null;
  /** Weekend effective headway in minutes (`null` omits the Weekend marker). */
  weekendHEff?: number | null;
  /** Optional override for Weekday grade letter (defaults to `gradeForHEff`). */
  weekdayGrade?: GradeLetter | null;
  /** Optional override for Weekend grade letter (defaults to `gradeForHEff`). */
  weekendGrade?: GradeLetter | null;
  /** Surface polarity (`'light'` or `'dark'`). When omitted in HTML, uses theme-aware CSS vars. */
  surface?: 'light' | 'dark';
  /** SVG viewBox width in pixels (default `390` for crisp mobile scaling). */
  width?: number;
  /** Optional CSS class appended to the HTML wrapper element. */
  className?: string;
}

/** Strictly linear headway scale specs matching ADR 0014 section 6. */
export const HEADWAY_SCALE_SPECS: Record<DistanceTier, HeadwayScaleSpec> = {
  Urban: {
    tier: 'Urban',
    label: 'Urban scale · < 20 km · effective spacing (min)',
    maxMin: 30,
    maxLabel: '30+',
    cutoffs: [4, 7, 10, 15],
  },
  Regional: {
    tier: 'Regional',
    label: 'Regional scale · 20–100 km · effective spacing (min)',
    maxMin: 45,
    maxLabel: '45+',
    cutoffs: [8, 15, 20, 30],
  },
  'Inter-City': {
    tier: 'Inter-City',
    label: 'Inter-City scale · 100–550 km · effective spacing (min)',
    maxMin: 120,
    maxLabel: '120+',
    cutoffs: [15, 30, 45, 90],
  },
  'Long-Distance': {
    tier: 'Long-Distance',
    label: 'Long-Distance scale · > 550 km · effective spacing (min)',
    maxMin: 240,
    maxLabel: '240+',
    cutoffs: [30, 60, 90, 180],
  },
};

const SANS_FONT =
  'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

interface ScaleCallout {
  readonly id: 'wd' | 'we';
  readonly label: string;
  readonly hEff: number;
  readonly grade: GradeLetter;
  readonly anchorX: number;
  readonly pillW: number;
  pillX: number;
}

function fmtHeadwayLabel(hEff: number): string {
  return formatMinutes(hEff);
}

function buildCallouts(
  opts: HeadwayScaleOptions,
  spec: HeadwayScaleSpec,
  padL: number,
  plotW: number,
): ScaleCallout[] {
  const xm = (m: number) =>
    padL + (Math.max(0, Math.min(spec.maxMin, m)) / spec.maxMin) * plotW;
  const list: ScaleCallout[] = [];
  if (
    opts.weekdayHEff !== null &&
    opts.weekdayHEff !== undefined &&
    Number.isFinite(opts.weekdayHEff) &&
    opts.weekdayHEff > 0
  ) {
    const grade =
      opts.weekdayGrade ?? gradeForHEff(opts.weekdayHEff, opts.tier);
    const label = `Weekday ${fmtHeadwayLabel(opts.weekdayHEff)}`;
    list.push({
      id: 'wd',
      label,
      hEff: opts.weekdayHEff,
      grade,
      anchorX: xm(opts.weekdayHEff),
      pillW: Math.max(88, Math.round(label.length * 6.9 + 16)),
      pillX: 0,
    });
  }
  if (
    opts.weekendHEff !== null &&
    opts.weekendHEff !== undefined &&
    Number.isFinite(opts.weekendHEff) &&
    opts.weekendHEff > 0
  ) {
    const grade =
      opts.weekendGrade ?? gradeForHEff(opts.weekendHEff, opts.tier);
    const label = `Weekend ${fmtHeadwayLabel(opts.weekendHEff)}`;
    list.push({
      id: 'we',
      label,
      hEff: opts.weekendHEff,
      grade,
      anchorX: xm(opts.weekendHEff),
      pillW: Math.max(88, Math.round(label.length * 6.9 + 16)),
      pillX: 0,
    });
  }

  // Initial clamp within chart bounds, then single-row horizontal overlap shift only.
  const maxRight = padL + plotW;
  for (const c of list) {
    c.pillX = Math.max(
      padL,
      Math.min(maxRight - c.pillW, c.anchorX - c.pillW / 2),
    );
  }
  if (list.length === 2) {
    list.sort((a, b) => a.anchorX - b.anchorX);
    const [left, right] = list;
    const minGap = 6;
    const overlap = left.pillX + left.pillW + minGap - right.pillX;
    if (overlap > 0) {
      const half = overlap / 2;
      left.pillX = Math.max(padL, left.pillX - half);
      right.pillX = left.pillX + left.pillW + minGap;
      if (right.pillX + right.pillW > maxRight) {
        right.pillX = maxRight - right.pillW;
        left.pillX = Math.max(padL, right.pillX - minGap - left.pillW);
      }
    }
  }
  return list;
}

function gradeZoneColors(
  grade: GradeLetter,
  palette: Record<GradeLetter | '—', {bg: string; fg: string; border: string}>,
  useThemeVars: boolean,
): {bg: string; fg: string} {
  const t = palette[grade];
  if (!useThemeVars) {
    return {bg: t.bg, fg: t.fg};
  }
  const k = grade.toLowerCase();
  return {
    bg: `var(--wg-${k}-bg, ${t.bg})`,
    fg: `var(--wg-${k}-fg, ${t.fg})`,
  };
}

function renderScaleSvgInternal(
  opts: HeadwayScaleOptions,
  useThemeVars: boolean,
  omitHeader = false,
): string {
  const spec = HEADWAY_SCALE_SPECS[opts.tier];
  const dark = opts.surface === 'dark';
  const palette = dark ? GRADE_META_DARK : GRADE_META;
  const mutedInk = useThemeVars
    ? 'var(--ink-muted, #4B5563)'
    : dark
      ? '#9CA3AF'
      : '#4B5563';
  const borderInk = useThemeVars
    ? 'var(--border-light, #D8DCE2)'
    : dark
      ? '#2B3340'
      : '#D8DCE2';
  const barBorder = useThemeVars
    ? 'var(--border-mid, #374151)'
    : dark
      ? '#4B5563'
      : '#374151';

  const w = Math.max(280, opts.width ?? 420);
  const h = omitHeader ? 74 : 90;
  const padL = 10;
  const padR = 10;
  const plotW = w - padL - padR;
  const xm = (m: number) =>
    padL + (Math.max(0, Math.min(spec.maxMin, m)) / spec.maxMin) * plotW;

  const topShift = omitHeader ? 0 : 16;
  const barY = 30 + topShift;
  const barH = 18;
  const pillY = 6 + topShift;
  const pillH = 17;
  const bounds = TIER_THRESHOLDS[opts.tier].bounds;
  const edges: Array<{start: number; end: number; grade: GradeLetter}> = [];
  let prev = 0;
  for (const [limit, letter] of bounds) {
    edges.push({start: prev, end: limit, grade: letter});
    prev = limit;
  }
  edges.push({start: prev, end: spec.maxMin, grade: 'F'});

  const zonesSvg = edges
    .map((z) => {
      const x0 = xm(z.start);
      const x1 = xm(z.end);
      const zw = x1 - x0;
      const t = gradeZoneColors(z.grade, palette, useThemeVars);
      const cx = x0 + zw / 2;
      return (
        `<rect x="${x0.toFixed(2)}" y="${barY}" width="${zw.toFixed(2)}" height="${barH}" fill="${t.bg}"/>` +
        `<text x="${cx.toFixed(2)}" y="${(barY + barH / 2 + 3.9).toFixed(2)}" text-anchor="middle" dominant-baseline="alphabetic" font-family="${SANS_FONT}" font-size="11" font-weight="800" fill="${t.fg}">${z.grade}</text>`
      );
    })
    .join('');

  // Cutoff tick marks strictly BELOW the bar.
  const tickStops: Array<{
    m: number;
    label: string;
    anchor: 'start' | 'middle' | 'end';
  }> = [
    {m: 0, label: '0', anchor: 'start'},
    ...spec.cutoffs.map((c) => ({
      m: c,
      label: `${c}`,
      anchor: 'middle' as const,
    })),
    {m: spec.maxMin, label: spec.maxLabel, anchor: 'end'},
  ];
  const ticksSvg = tickStops
    .map((t) => {
      const tx = xm(t.m);
      return (
        `<line x1="${tx.toFixed(2)}" y1="${barY + barH}" x2="${tx.toFixed(2)}" y2="${barY + barH + 5}" stroke="${barBorder}" stroke-width="1.1"/>` +
        `<text x="${tx.toFixed(2)}" y="${barY + barH + 17}" text-anchor="${t.anchor}" font-family="${MONO_FONT}" font-size="9.5" font-weight="700" fill="${mutedInk}">${xmlEsc(t.label)}</text>`
      );
    })
    .join('');

  // 2px gap separates label pills from pointers so markers always read as linear-scale
  // positions even when a pill shifts away or two pointers share one pill's footprint.
  const TRI_HALF_W = 4;
  const TRI_PILL_GAP = 2;
  const callouts = buildCallouts(opts, spec, padL, plotW);
  const calloutsSvg = callouts
    .map((c) => {
      const t = gradeZoneColors(c.grade, palette, useThemeVars);
      const triX = Math.max(
        padL + TRI_HALF_W,
        Math.min(padL + plotW - TRI_HALF_W, c.anchorX),
      );
      const triTopY = pillY + pillH + TRI_PILL_GAP;
      const triBotY = barY;
      return (
        `<g>` +
        `<rect x="${c.pillX.toFixed(2)}" y="${pillY}" width="${c.pillW}" height="${pillH}" rx="2" fill="${t.bg}"/>` +
        `<text x="${(c.pillX + c.pillW / 2).toFixed(2)}" y="${(pillY + pillH / 2 + 3.2).toFixed(2)}" text-anchor="middle" dominant-baseline="alphabetic" font-family="${MONO_FONT}" font-size="9.5" font-weight="700" fill="${t.fg}">${xmlEsc(c.label)}</text>` +
        `<polygon points="${(triX - TRI_HALF_W).toFixed(2)},${triTopY} ${(triX + TRI_HALF_W).toFixed(2)},${triTopY} ${triX.toFixed(2)},${triBotY}" fill="${t.bg}"/>` +
        `</g>`
      );
    })
    .join('');

  const headerSvg = omitHeader
    ? ''
    : `<text x="${padL}" y="13" font-family="${MONO_FONT}" font-size="10" font-weight="700" letter-spacing="0.2" fill="${mutedInk}">${xmlEsc(spec.label)}</text>`;
  const ariaParts = [spec.label];
  for (const c of callouts) {
    ariaParts.push(`${c.label} (Grade ${c.grade})`);
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="headway-scale-svg" role="img" aria-label="${xmlEsc(ariaParts.join(' · '))}">` +
    headerSvg +
    calloutsSvg +
    zonesSvg +
    `<rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="2" fill="none" stroke="${borderInk}" stroke-width="1"/>` +
    ticksSvg +
    `</svg>`
  );
}

/**
 * Renders the ADR 0014 strictly linear headway scale track as a standalone responsive SVG.
 * Includes tier scale label, single-row side-by-side Weekday/Weekend callouts above the bar
 * (horizontal overlap-shift only, compact downward triangles touching bar top edge),
 * centered WCAG AA grade letters inside each zone, and cutoff tick marks below the bar only.
 */
export function renderHeadwayScaleSvg(opts: HeadwayScaleOptions): string {
  return renderScaleSvgInternal(opts, false, false);
}

/**
 * Renders the ADR 0014 linear headway scale track inside a lightweight HTML wrapper.
 * Renders the tier label in crisp HTML above a constrained 420×74 SVG using theme-aware CSS vars.
 */
export function renderHeadwayScaleHtml(opts: HeadwayScaleOptions): string {
  const spec = HEADWAY_SCALE_SPECS[opts.tier];
  const cls = ['headway-scale', opts.className ?? ''].filter(Boolean).join(' ');
  const useThemeVars = opts.surface === undefined;
  return (
    `<div class="${xmlEsc(cls)}">` +
    `<div class="headway-scale-head"><span class="headway-scale-tier">${xmlEsc(spec.label)}</span></div>` +
    `${renderScaleSvgInternal(opts, useThemeVars, true)}</div>`
  );
}
