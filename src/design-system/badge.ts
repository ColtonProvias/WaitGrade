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
import {is247Grade, underlineThicknessPx} from './grade-tile.js';
import {waitgradeGlyphSvg} from './logo.js';
import {baseGradeKey, cellStyleForGrade, xmlEsc} from './tokens.js';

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

function renderHtmlGlyphWithUnderline(
  g: string,
  fg: string,
  fs: number,
  uH: number,
): string {
  const key = baseGradeKey(g);
  const star = key !== '—' && is247Grade(g);
  const bar = star
    ? `<span aria-hidden="true" style="display:block;width:72%;height:${uH}px;background:${fg};border-radius:0.5px;margin-top:1px;"></span>`
    : '';
  return (
    `<span class="badge-grade-mark" style="display:inline-flex;flex-direction:column;align-items:center;line-height:1;">` +
    `<span style="font-size:${fs}px;font-weight:800;line-height:1;">${xmlEsc(key)}</span>${bar}</span>`
  );
}

/**
 * Renders an inline-safe `<span>` WaitGrade badge HTML fragment with accessible ARIA semantics.
 * Defaults to `labelMode: 'full'` (`Weekday`/`Weekend`/`Daily`) and `1C-Underline` for 24/7 grades.
 */
export function renderBadgeHtml(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? false;
  const matchPairWidth = (opts.width ?? 'fixed') === 'fixed';
  const labelMode: BadgeLabelMode = opts.labelMode ?? 'full';
  const lbl = resolveLabels(labelMode);
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';

  const keyline = darkSurface ? '#F3F4F6' : '#111827';
  const logoBoxBg = darkSurface ? '#E5E7EB' : '#1F2937';
  const glyphOnDark = !darkSurface;
  const wdC = cellStyleForGrade(wdG, darkSurface);
  const weC = cellStyleForGrade(weG, darkSurface);
  const isCondensed = condense && shouldCondenseDaily(wdG, weG);
  const a11yAttrs = `role="img" aria-label="${xmlEsc(formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub))}"`;
  const cellPad = labelMode === 'full' ? '0 7px' : '0 4px';

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const hasSub = Boolean(wdSub || weSub);
    const minLeftW =
      labelMode === 'full'
        ? hasSub
          ? spec.leftFullSubW
          : spec.leftFullW
        : hasSub
          ? spec.leftSubW
          : spec.leftW;
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);
    const uH = Math.max(1.5, underlineThicknessPx(20) * 0.8);

    if (isCondensed) {
      const subTxt = resolveCondensedSublabel(wdSub, weSub);
      const subHtml = subTxt
        ? `<span class="mono" style="font-size:${spec.sFs}px;font-weight:700;">${xmlEsc(subTxt)}</span>`
        : '';
      return (
        `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;min-height:${spec.totalH}px;border:1.5px solid ${keyline};border-radius:3px;overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
        `<span style="min-width:${minLeftW}px;padding:3px 7px;background:${wdC.bg};color:${wdC.fg};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;line-height:1.05;white-space:nowrap;">` +
        `<span class="mono" style="font-size:${spec.cPFs}px;font-weight:800;letter-spacing:0.4px;">${lbl.daily}</span>` +
        `<span style="display:inline-flex;align-items:center;gap:4px;">${renderHtmlGlyphWithUnderline(wdG, wdC.fg, spec.cGFs, uH)}${subHtml}</span></span>` +
        `<span style="width:${spec.logoW}px;flex:0 0 ${spec.logoW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span></span>`
      );
    }

    const row = (
      text: string,
      g: string,
      sub: string,
      c: {bg: string; fg: string},
      topBorder: boolean,
    ) => {
      const subHtml = sub
        ? `<span class="mono" style="font-size:${spec.sFs}px;font-weight:600;">${xmlEsc(sub)}</span>`
        : '';
      return (
        `<span style="min-height:${spec.rowH}px;padding:1px 7px;background:${c.bg};color:${c.fg};${topBorder ? `border-top:1.5px solid ${keyline};` : ''}display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;">` +
        `<span class="mono" style="font-size:${spec.pFs}px;font-weight:700;">${text}</span>` +
        `${renderHtmlGlyphWithUnderline(g, c.fg, spec.gFs, 1.5)}${subHtml}</span>`
      );
    };
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;min-height:${spec.totalH}px;border:1.5px solid ${keyline};border-radius:3px;overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
      `<span style="min-width:${minLeftW}px;display:flex;flex-direction:column;">` +
      `${row(lbl.wd, wdG, wdSub, wdC, false)}${row(lbl.we, weG, weSub, weC, true)}</span>` +
      `<span style="width:${spec.logoW}px;flex:0 0 ${spec.logoW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span></span>`
    );
  }

  if (lockup === 'bottom') {
    const spec =
      size === 'hero' || size === 'standard'
        ? BOTTOM_SPECS[size]
        : BOTTOM_SPECS.compact;
    const effCondW = matchPairWidth ? spec.cellW * 2 : spec.slimCondW;
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);
    const uH = size === 'hero' ? 2.5 : 1.5;

    const topCell = (
      text: string,
      g: string,
      sub: string,
      c: {bg: string; fg: string},
      w: number,
      leftBorder: boolean,
    ) => {
      const subHtml =
        size === 'hero' && sub
          ? `<span class="mono" style="font-size:${spec.subFs}px;font-weight:700;line-height:1.1;margin-top:2px;">${xmlEsc(sub)}</span>`
          : '';
      return (
        `<span style="min-width:${w}px;height:${spec.cellH}px;padding:${cellPad};background:${c.bg};color:${c.fg};${leftBorder ? `border-left:1.5px solid ${keyline};` : ''}display:flex;flex-direction:${size === 'hero' ? 'column' : 'row'};align-items:center;justify-content:center;gap:${size === 'hero' ? '1px' : '4px'};white-space:nowrap;">` +
        `<span style="display:inline-flex;align-items:center;gap:4px;"><span class="mono" style="font-size:${spec.pFs}px;font-weight:700;">${text}</span>` +
        `${renderHtmlGlyphWithUnderline(g, c.fg, spec.gFs, uH)}</span>${subHtml}</span>`
      );
    };

    const topRow = isCondensed
      ? topCell(
          lbl.daily,
          wdG,
          resolveCondensedSublabel(wdSub, weSub),
          wdC,
          effCondW,
          false,
        )
      : `${topCell(lbl.wd, wdG, wdSub, wdC, spec.cellW, false)}${topCell(lbl.we, weG, weSub, weC, spec.cellW, true)}`;
    return (
      `<span ${a11yAttrs} style="display:inline-flex;flex-direction:column;align-items:center;flex-shrink:0;">` +
      `<span class="stamp" style="display:inline-flex;align-items:stretch;border:1.5px solid ${keyline};border-radius:3px;overflow:hidden;">${topRow}</span>` +
      `<span style="width:${spec.tabW}px;height:${spec.tabH}px;background:${logoBoxBg};border:1.5px solid ${keyline};border-top:none;border-radius:0 0 3px 3px;margin-top:-1.5px;display:flex;align-items:center;justify-content:center;">${glyph}</span></span>`
    );
  }

  // Horizontal lockups: 'none' | 'right'
  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const wCond = matchPairWidth ? spec.htmlWCell * 2 : spec.htmlSlimCondW;
  const uH = 1.5;
  const logoCell =
    lockup === 'right' && spec.wLogo > 0
      ? `<span style="width:${spec.wLogo}px;flex:0 0 ${spec.wLogo}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${waitgradeGlyphSvg(spec.gsz, glyphOnDark)}</span>`
      : '';

  if (isCondensed) {
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.h}px;border:1.5px solid ${keyline};border-radius:3px;overflow:hidden;flex-shrink:0;background:${wdC.bg};">` +
      `<span style="min-width:${wCond}px;padding:${cellPad};background:${wdC.bg};color:${wdC.fg};display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${spec.cPFs}px;font-weight:800;letter-spacing:0.3px;">${lbl.daily}</span>${renderHtmlGlyphWithUnderline(wdG, wdC.fg, spec.cGFs, uH)}</span>` +
      `${logoCell}</span>`
    );
  }

  return (
    `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.h}px;border:1.5px solid ${keyline};border-radius:3px;overflow:hidden;flex-shrink:0;background:#FFFFFF;">` +
    `<span style="min-width:${spec.htmlWCell}px;padding:${cellPad};background:${wdC.bg};color:${wdC.fg};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${spec.pFs}px;font-weight:700;">${lbl.wd}</span>${renderHtmlGlyphWithUnderline(wdG, wdC.fg, spec.gFs, uH)}</span>` +
    `<span style="min-width:${spec.htmlWCell}px;padding:${cellPad};background:${weC.bg};color:${weC.fg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${spec.pFs}px;font-weight:700;">${lbl.we}</span>${renderHtmlGlyphWithUnderline(weG, weC.fg, spec.gFs, uH)}</span>` +
    `${logoCell}</span>`
  );
}
