import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {
  BOTTOM_SPECS,
  HORIZONTAL_SPECS,
  STACK_RIGHT_SPECS,
  formatBadgeAriaLabel,
  resolveCondensedSublabel,
  resolveLabels,
  type BadgeLabelMode,
  type BadgeOptions,
} from './badge-specs.js';
import {renderGradeTileHtml} from './grade-tile.js';
import {waitgradeGlyphSvg} from './logo.js';
import {xmlEsc} from './tokens.js';

export {parseBadgeQuery} from './badge-specs.js';
export type {
  BadgeLabelMode,
  BadgeLockup,
  BadgeOptions,
  BadgeSize,
  BadgeSurface,
  BadgeWidthMode,
  ParsedBadgeQuery,
} from './badge-specs.js';
export {renderBadgeSvg} from './badge-svg.js';

/**
 * Renders an inline-safe `<span>` WaitGrade badge HTML fragment using canonical
 * `1:1` square grade tiles (`renderGradeTileHtml`) and semantic CSS classes
 * styled in `src/styles/badge-stamp.css` (zero inline `style` attributes).
 */
export function renderBadgeHtml(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const surface = opts.surface;
  const darkSurface = surface === 'dark';
  const condense = opts.condense ?? false;
  const slim = (opts.width ?? 'fixed') !== 'fixed';
  const labelMode: BadgeLabelMode = opts.labelMode ?? 'full';
  const lbl = resolveLabels(labelMode);
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';
  const glyphOnDark = !darkSurface;
  const only = opts.only;
  const isCondensed = !only && condense && shouldCondenseDaily(wdG, weG);
  const a11yAttrs = `role="img" aria-label="${xmlEsc(formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub, only))}"`;

  const lockupClass =
    lockup === 'stack_right'
      ? 'wg-stamp--stack-right'
      : lockup === 'bottom'
        ? 'wg-stamp--bottom'
        : 'wg-stamp--right';
  const rootCls = [
    'stamp',
    'wg-stamp',
    lockupClass,
    `wg-stamp--${size}`,
    surface ? `wg-stamp--${surface}` : '',
    isCondensed ? 'wg-stamp--condensed' : '',
    slim ? 'wg-stamp--slim' : '',
    labelMode === 'full' ? 'wg-stamp--full-lbl' : 'wg-stamp--short-lbl',
  ]
    .filter(Boolean)
    .join(' ');

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);
    const hasSub = Boolean(wdSub || weSub);
    const bodyCls = hasSub ? 'wg-stamp-stack has-sub' : 'wg-stamp-stack';

    if (isCondensed) {
      const subTxt = resolveCondensedSublabel(wdSub, weSub);
      const subHtml = subTxt
        ? `<span class="mono wg-stamp-sub">${xmlEsc(subTxt)}</span>`
        : '';
      return (
        `<span class="${rootCls}" ${a11yAttrs}>` +
        `<span class="wg-stamp-cell wg-stamp-cell--cond">` +
        `<span class="mono wg-stamp-lbl">${lbl.daily}</span>` +
        `<span class="wg-stamp-inline">${renderGradeTileHtml(wdG, {size: spec.tile, surface})}${subHtml}</span></span>` +
        `<span class="wg-stamp-logo">${glyph}</span></span>`
      );
    }

    const row = (text: string, g: string, sub: string, second: boolean) => {
      const subHtml = sub
        ? `<span class="mono wg-stamp-sub">${xmlEsc(sub)}</span>`
        : '';
      const rowCls = second ? 'wg-stamp-row wg-stamp-row--div' : 'wg-stamp-row';
      return (
        `<span class="${rowCls}">` +
        `<span class="mono wg-stamp-lbl">${text}</span>` +
        `${renderGradeTileHtml(g, {size: spec.tile, surface})}${subHtml}</span>`
      );
    };
    return (
      `<span class="${rootCls}" ${a11yAttrs}>` +
      `<span class="${bodyCls}">${row(lbl.wd, wdG, wdSub, false)}${row(lbl.we, weG, weSub, true)}</span>` +
      `<span class="wg-stamp-logo">${glyph}</span></span>`
    );
  }

  if (lockup === 'bottom') {
    const spec =
      size === 'hero' || size === 'standard'
        ? BOTTOM_SPECS[size]
        : BOTTOM_SPECS.compact;
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);
    const topCell = (text: string, g: string, sub: string, second: boolean) => {
      const cellCls = second
        ? 'wg-stamp-cell wg-stamp-cell--div'
        : 'wg-stamp-cell';
      return (
        `<span class="${cellCls}">` +
        `<span class="mono wg-stamp-lbl">${text}</span>` +
        `${renderGradeTileHtml(g, {size: spec.tile, surface, subCaption: size === 'hero' ? sub : undefined})}</span>`
      );
    };
    const topRow = isCondensed
      ? topCell(lbl.daily, wdG, resolveCondensedSublabel(wdSub, weSub), false)
      : `${topCell(lbl.wd, wdG, wdSub, false)}${topCell(lbl.we, weG, weSub, true)}`;
    return (
      `<span class="${rootCls}" ${a11yAttrs}>` +
      `<span class="wg-stamp-top">${topRow}</span>` +
      `<span class="wg-stamp-logo">${glyph}</span></span>`
    );
  }

  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const logoCell =
    lockup === 'right' && spec.wLogo > 0
      ? `<span class="wg-stamp-logo">${waitgradeGlyphSvg(spec.gsz, glyphOnDark)}</span>`
      : '';

  if (only === 'wd' || only === 'we') {
    const onlyLabel = only === 'wd' ? lbl.wd : lbl.we;
    const onlyGrade = only === 'wd' ? wdG : weG;
    return (
      `<span class="${rootCls}" ${a11yAttrs}>` +
      `<span class="wg-stamp-cell">` +
      `<span class="mono wg-stamp-lbl">${onlyLabel}</span>${renderGradeTileHtml(onlyGrade, {size: spec.tile, surface})}</span>` +
      `${logoCell}</span>`
    );
  }

  if (isCondensed) {
    return (
      `<span class="${rootCls}" ${a11yAttrs}>` +
      `<span class="wg-stamp-cell wg-stamp-cell--cond">` +
      `<span class="mono wg-stamp-lbl">${lbl.daily}</span>${renderGradeTileHtml(wdG, {size: spec.tile, surface})}</span>` +
      `${logoCell}</span>`
    );
  }

  return (
    `<span class="${rootCls}" ${a11yAttrs}>` +
    `<span class="wg-stamp-cell">` +
    `<span class="mono wg-stamp-lbl">${lbl.wd}</span>${renderGradeTileHtml(wdG, {size: spec.tile, surface})}</span>` +
    `<span class="wg-stamp-cell wg-stamp-cell--div">` +
    `<span class="mono wg-stamp-lbl">${lbl.we}</span>${renderGradeTileHtml(weG, {size: spec.tile, surface})}</span>` +
    `${logoCell}</span>`
  );
}
