import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {GRADE_META, GRADE_META_DARK, baseGradeKey, xmlEsc} from './tokens.js';

/** Canonical `1:1` square grade tile sizes (px) locked in ADR 0014. */
export type GradeTileSize = 20 | 24 | 30 | 44 | 56;

/** Options for rendering a canonical `1:1` square WaitGrade tile. */
export interface GradeTileOptions {
  /** Square side length in pixels (`20`, `24`, `30`, `44`, or `56`); defaults to `24`. */
  size?: GradeTileSize | number;
  /** Target surface polarity controlling palette and empty hatch colors. When omitted in HTML, uses theme-aware CSS vars. */
  surface?: 'light' | 'dark';
  /** Optional compact wait caption shown inside hero (`56px`) tiles (e.g. `~4.2m avg`). */
  subCaption?: string;
  /** Optional hero descriptor word (`Great`/`Good`/`Solid`/`Limited`/`Infreq.`/`None`) on `>= 56px` tiles. */
  showWord?: boolean;
  /** Optional override for the accessible label. */
  ariaLabel?: string;
  /** Optional extra CSS class name appended to the HTML tile element. */
  className?: string;
}

/** Options for rendering a paired Weekday/Weekend (or condensed Daily) square grade tile group. */
export interface GradePairOptions {
  /** Weekday grade string (e.g. `'A'`, `'B★'`, `'—'`). */
  wd: string | null | undefined;
  /** Weekend grade string (e.g. `'B'`, `'F★'`, `'—'`). */
  we: string | null | undefined;
  /** Square side length in pixels; defaults to `24`. */
  size?: GradeTileSize | number;
  /** Condense identical Weekday & Weekend grades to `Daily` (never condenses `—/—`). */
  condense?: boolean;
  /** Layout direction: `'stacked'` puts label above tile, `'inline'` puts label beside tile. */
  layout?: 'stacked' | 'inline';
  /** Show visible `Weekday` / `Weekend` / `Daily` micro-labels (default `true`). */
  showLabels?: boolean;
  /** Center condensed `Daily` across the full Weekday+Weekend pair column width. */
  fixedWidth?: boolean;
  /** Optional explicit surface polarity; omitted uses theme-aware CSS variables. */
  surface?: 'light' | 'dark';
  /** When set, renders only the Weekday or Weekend column (bypasses `condense`). */
  only?: 'wd' | 'we';
  /** Optional extra CSS class name on the wrapper element. */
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

function dataGradeAttr(key: string): string {
  return key === '—' ? 'none' : key.toLowerCase();
}

/**
 * Renders a canonical `1:1` square WaitGrade tile as inline-safe HTML (`<span>` only).
 * Uses `1C-Underline` for 24/7 grades (never renders `★` visually) and `text-box-trim`
 * optical cap-height centering via `.grade-tile-glyph`.
 * When `opts.surface` is omitted, uses `data-grade` CSS variables for automatic light/dark switching.
 */
export function renderGradeTileHtml(
  grade: string | null | undefined,
  opts?: GradeTileOptions,
): string {
  const size = opts?.size ?? 24;
  const hasExplicitSurface = opts?.surface !== undefined;
  const key = baseGradeKey(grade);
  const gradeAttr = dataGradeAttr(key);
  const is247 = key !== '—' && is247Grade(grade);
  const sub = size >= 44 && opts?.subCaption ? opts.subCaption.trim() : '';
  const hasSub = sub.length > 0;
  const showWord = Boolean(opts?.showWord && size >= 56 && !hasSub);
  const aria = opts?.ariaLabel ?? defaultTileAriaLabel(grade);
  const fullAria = is247 && !aria.includes('24/7') ? `${aria} (24/7)` : aria;

  const cls = [
    'grade-tile',
    `grade-tile--${size}`,
    is247 ? 'is-247' : '',
    key === '—' ? 'is-empty' : '',
    hasSub ? 'has-sub' : '',
    showWord ? 'has-word' : '',
    opts?.className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const descWords: Record<string, string> = {
    A: 'Great',
    B: 'Good',
    C: 'Solid',
    D: 'Limited',
    F: 'Infreq.',
    '—': 'None',
  };
  const surfaceAttr = hasExplicitSurface
    ? ` data-surface="${opts.surface}"`
    : '';
  const underlineHtml = is247
    ? '<span class="grade-tile-underline" aria-hidden="true"></span>'
    : '';
  const subHtml = hasSub
    ? `<span class="mono grade-tile-sub">${xmlEsc(sub)}</span>`
    : showWord
      ? `<span class="grade-tile-desc">${xmlEsc(descWords[key] ?? '')}</span>`
      : '';

  return (
    `<span class="${cls}" data-grade="${gradeAttr}"${surfaceAttr} role="img" aria-label="${xmlEsc(fullAria)}">` +
    `<span class="grade-tile-glyph">${xmlEsc(key)}</span>` +
    `${subHtml}${underlineHtml}</span>`
  );
}

/**
 * Renders paired Weekday/Weekend (or condensed Daily) `1:1` square grade tiles
 * with spelled-out site labels per ADR 0014 §4–5. Never condenses `—/—`.
 */
export function renderGradePairHtml(opts: GradePairOptions): string {
  const size = opts.size ?? 24;
  const layout = opts.layout ?? 'stacked';
  const showLabels = opts.showLabels ?? true;
  const wdKey = baseGradeKey(opts.wd);
  const weKey = baseGradeKey(opts.we);
  const only = opts.only;
  const isCondensed = Boolean(
    !only &&
    opts.condense &&
    shouldCondenseDaily(normGrade(opts.wd), normGrade(opts.we)),
  );
  const wd247 = wdKey !== '—' && is247Grade(opts.wd);
  const we247 = weKey !== '—' && is247Grade(opts.we);
  const wdWord =
    wdKey === '—' ? 'No service' : `${wdKey}${wd247 ? ' 24/7' : ''}`;
  const weWord =
    weKey === '—' ? 'No service' : `${weKey}${we247 ? ' 24/7' : ''}`;
  const ariaLabel =
    only === 'wd'
      ? `Weekday ${wdWord}`
      : only === 'we'
        ? `Weekend ${weWord}`
        : isCondensed
          ? `Daily ${wdWord}`
          : `Weekday ${wdWord}, Weekend ${weWord}`;

  const cls = [
    'wg-grade-pair',
    layout === 'inline' ? 'wg-grade-pair--inline' : '',
    opts.fixedWidth ? 'wg-grade-pair--table' : '',
    opts.className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const renderCol = (label: string, grade: string | null | undefined) => {
    const tile = renderGradeTileHtml(grade, {
      size,
      surface: opts.surface,
      ariaLabel: `${label} ${baseGradeKey(grade)}`,
    });
    const lblHtml = showLabels
      ? `<span class="wg-grade-pair-lbl" aria-hidden="true">${label}</span>`
      : '';
    return `<span class="wg-grade-pair-col">${lblHtml}${tile}</span>`;
  };

  const inner =
    only === 'wd'
      ? renderCol('Weekday', opts.wd)
      : only === 'we'
        ? renderCol('Weekend', opts.we)
        : isCondensed
          ? renderCol('Daily', opts.wd)
          : `${renderCol('Weekday', opts.wd)}${renderCol('Weekend', opts.we)}`;

  return `<span class="${cls}" role="group" aria-label="${xmlEsc(ariaLabel)}">${inner}</span>`;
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
