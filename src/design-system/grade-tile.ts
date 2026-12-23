import {normGrade} from '../core/tiers.js';
import {
  GRADE_META,
  GRADE_META_DARK,
  HATCH_DARK_BG,
  HATCH_LIGHT_BG,
  baseGradeKey,
  xmlEsc,
} from './tokens.js';

/** Canonical `1:1` square grade tile sizes (px) locked in ADR 0014. */
export type GradeTileSize = 20 | 24 | 30 | 44 | 56;

/** Options for rendering a canonical `1:1` square WaitGrade tile. */
export interface GradeTileOptions {
  /** Square side length in pixels (`20`, `24`, `30`, `44`, or `56`); defaults to `24`. */
  size?: GradeTileSize | number;
  /** Target surface polarity controlling palette and empty hatch colors; defaults to `'light'`. */
  surface?: 'light' | 'dark';
  /** Optional compact wait caption shown inside hero (`56px`) tiles (e.g. `~4.2m avg`). */
  subCaption?: string;
  /** Optional override for the accessible label. */
  ariaLabel?: string;
  /** Optional extra CSS class name appended to the HTML tile element. */
  className?: string;
}

/** Additional placement options for SVG square grade tiles. */
export interface GradeTileSvgOptions extends GradeTileOptions {
  /** Top-left X coordinate inside parent SVG (default `0`). */
  x?: number;
  /** Top-left Y coordinate inside parent SVG (default `0`). */
  y?: number;
  /** Optional `<pattern>` ID for hatched `'—'` zero-service tiles. */
  hatchId?: string;
}

const UNDERLINE_THICKNESS: Record<number, number> = {
  20: 2,
  24: 2.5,
  30: 3,
  44: 4,
  56: 5,
};

const SANS_FONT =
  'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

/** Returns `true` when the normalized display grade represents 24/7 service. */
export function is247Grade(g: string | null | undefined): boolean {
  return normGrade(g).endsWith('★');
}

/**
 * Returns the `1C-Underline` bar height in pixels for a given square tile side length.
 * Canonical ADR 0014 values: `20 -> 2`, `24 -> 2.5`, `30 -> 3`, `44 -> 4`, `56 -> 5`.
 */
export function underlineThicknessPx(size: number): number {
  const exact = UNDERLINE_THICKNESS[size];
  if (exact !== undefined) {
    return exact;
  }
  return Math.max(2, Math.round(size * 0.095 * 2) / 2);
}

/** Returns the calibrated letter font size (px) for a square tile of side `size`. */
function tileLetterFontSize(size: number, hasSub: boolean): number {
  if (size >= 56) {
    return hasSub ? 28 : 34;
  }
  if (size >= 44) {
    return hasSub ? 22 : 26;
  }
  if (size >= 30) {
    return 18;
  }
  if (size >= 24) {
    return 15;
  }
  return 13;
}

function defaultTileAriaLabel(g: string | null | undefined): string {
  const key = baseGradeKey(g);
  if (key === '—') {
    return 'WaitGrade No service';
  }
  return is247Grade(g) ? `WaitGrade ${key} 24/7` : `WaitGrade ${key}`;
}

/**
 * Renders a canonical `1:1` square WaitGrade tile as inline-safe HTML (`<span>` only).
 * Uses `1C-Underline` for 24/7 grades (never renders `★` visually) and `text-box-trim`
 * optical cap-height centering via `.grade-tile-glyph`.
 */
export function renderGradeTileHtml(
  grade: string | null | undefined,
  opts?: GradeTileOptions,
): string {
  const size = opts?.size ?? 24;
  const dark = opts?.surface === 'dark';
  const key = baseGradeKey(grade);
  const is247 = key !== '—' && is247Grade(grade);
  const sub = size >= 44 && opts?.subCaption ? opts.subCaption.trim() : '';
  const hasSub = sub.length > 0;
  const letterFs = tileLetterFontSize(size, hasSub);
  const subFs = size >= 56 ? 8.5 : 7.5;
  const uH = underlineThicknessPx(size);
  const uInset = Number((size * 0.17).toFixed(2));
  const uBottom = is247 ? Math.max(2, Math.round(size * 0.08 * 2) / 2) : 0;

  const meta = dark ? GRADE_META_DARK[key] : GRADE_META[key];
  const bg = key === '—' ? (dark ? HATCH_DARK_BG : HATCH_LIGHT_BG) : meta.bg;
  const border =
    key === '—'
      ? `1px dashed ${dark ? GRADE_META_DARK['—'].border : GRADE_META['—'].border}`
      : 'none';

  const aria = opts?.ariaLabel ?? defaultTileAriaLabel(grade);
  const fullAria = is247 && !aria.includes('24/7') ? `${aria} (24/7)` : aria;
  const cls = [
    'grade-tile',
    is247 ? 'is-247' : '',
    key === '—' ? 'is-empty' : '',
    hasSub ? 'has-sub' : '',
    opts?.className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const underlineHtml = is247
    ? `<span class="grade-tile-underline" aria-hidden="true" style="position:absolute;left:${uInset}px;right:${uInset}px;bottom:${uBottom}px;height:${uH}px;background:${meta.fg};border-radius:0.5px;"></span>`
    : '';
  const subHtml = hasSub
    ? `<span class="mono grade-tile-sub" style="font-size:${subFs}px;font-weight:700;line-height:1;letter-spacing:-0.01em;margin-top:2px;white-space:nowrap;">${xmlEsc(sub)}</span>`
    : '';
  const pb = is247 ? Math.max(2, Math.round(uH * 0.9)) : 0;

  return (
    `<span class="${cls}" role="img" aria-label="${xmlEsc(fullAria)}" ` +
    `style="position:relative;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;` +
    `width:${size}px;height:${size}px;min-width:${size}px;min-height:${size}px;border-radius:3px;` +
    `background:${bg};color:${meta.fg};border:${border};line-height:1;box-sizing:border-box;` +
    `flex-shrink:0;overflow:hidden;vertical-align:middle;padding-bottom:${pb}px;">` +
    `<span class="grade-tile-glyph" style="font-size:${letterFs}px;font-weight:800;line-height:1;display:block;">${xmlEsc(key)}</span>` +
    `${subHtml}${underlineHtml}</span>`
  );
}

/**
 * Renders a canonical `1:1` square WaitGrade tile as an SVG `<g>` fragment.
 * Uses `dominant-baseline="alphabetic"` with `y = boxCenterY + fontSize * 0.355`
 * and `1C-Underline` for 24/7 service (never renders `★` visually).
 */
export function renderGradeTileSvg(
  grade: string | null | undefined,
  opts?: GradeTileSvgOptions,
): string {
  const size = opts?.size ?? 24;
  const x = opts?.x ?? 0;
  const y = opts?.y ?? 0;
  const dark = opts?.surface === 'dark';
  const key = baseGradeKey(grade);
  const is247 = key !== '—' && is247Grade(grade);
  const sub = size >= 44 && opts?.subCaption ? opts.subCaption.trim() : '';
  const hasSub = sub.length > 0;
  const letterFs = tileLetterFontSize(size, hasSub);
  const subFs = size >= 56 ? 8.5 : 7.5;
  const uH = underlineThicknessPx(size);
  const uInset = size * 0.17;
  const uW = size - uInset * 2;
  const uBottom = Math.max(2, Math.round(size * 0.08 * 2) / 2);

  const meta = dark ? GRADE_META_DARK[key] : GRADE_META[key];
  const fill = key === '—' && opts?.hatchId ? `url(#${opts.hatchId})` : meta.bg;
  const strokeAttr =
    key === '—'
      ? ` stroke="${dark ? GRADE_META_DARK['—'].border : GRADE_META['—'].border}" stroke-width="1" stroke-dasharray="2.5 2"`
      : '';

  const cx = x + size / 2;
  const cy = y + size / 2;
  const visualCenterY = hasSub
    ? y + size * 0.4 - (is247 ? uH * 0.2 : 0)
    : cy - (is247 ? uH * 0.45 : 0);
  const textY = visualCenterY + letterFs * 0.355;

  const underlineSvg = is247
    ? `<rect x="${(x + uInset).toFixed(2)}" y="${(y + size - uBottom - uH).toFixed(2)}" width="${uW.toFixed(2)}" height="${uH}" rx="0.5" fill="${meta.fg}"/>`
    : '';
  const subSvg = hasSub
    ? `<text x="${cx.toFixed(2)}" y="${(y + size * 0.69 + subFs * 0.355 - (is247 ? uH * 0.3 : 0)).toFixed(2)}" text-anchor="middle" dominant-baseline="alphabetic" font-family="${MONO_FONT}" font-size="${subFs}" font-weight="700" fill="${meta.fg}">${xmlEsc(sub)}</text>`
    : '';

  const aria = opts?.ariaLabel ?? defaultTileAriaLabel(grade);
  const fullAria = is247 && !aria.includes('24/7') ? `${aria} (24/7)` : aria;

  return (
    `<g role="img" aria-label="${xmlEsc(fullAria)}">` +
    `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${size}" height="${size}" rx="3" fill="${fill}"${strokeAttr}/>` +
    `<text x="${cx.toFixed(2)}" y="${textY.toFixed(2)}" text-anchor="middle" dominant-baseline="alphabetic" font-family="${SANS_FONT}" font-size="${letterFs}" font-weight="800" fill="${meta.fg}">${xmlEsc(key)}</text>` +
    `${subSvg}${underlineSvg}</g>`
  );
}
