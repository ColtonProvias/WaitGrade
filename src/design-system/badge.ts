import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {is247Grade, underlineThicknessPx} from './grade-tile.js';
import {waitgradeGlyphInner, waitgradeGlyphSvg} from './logo.js';
import {
  GRADE_META,
  GRADE_META_DARK,
  baseGradeKey,
  cellStyleForGrade,
  xmlEsc,
} from './tokens.js';

/** Visual scale preset for WaitGrade badges. */
export type BadgeSize = 'micro' | 'compact' | 'standard' | 'hero';
/** Emblem lockup placement relative to the day-type grade cells. */
export type BadgeLockup = 'none' | 'right' | 'bottom' | 'stack_right';
/** Target background polarity controlling badge border keylines and empty hatch fill. */
export type BadgeSurface = 'light' | 'dark';
/** Width behavior when condensing equal WD and WE grades into Daily. */
export type BadgeWidthMode = 'fixed' | 'slim';
/** Day-type label verbosity (`'full'` = Weekday/Weekend/Daily, `'compact'` = WD/WE/DAILY). */
export type BadgeLabelMode = 'full' | 'compact';

/** Configuration options for rendering HTML and SVG WaitGrade badges. */
export interface BadgeOptions {
  wd: string | null | undefined;
  we: string | null | undefined;
  size?: BadgeSize;
  lockup?: BadgeLockup;
  surface?: BadgeSurface;
  condense?: boolean;
  width?: BadgeWidthMode;
  labelMode?: BadgeLabelMode;
  wdSub?: string;
  weSub?: string;
  uid?: string;
}

/** Parsed badge rendering parameters extracted from badge HTTP query parameters. */
export interface ParsedBadgeQuery {
  lockup: BadgeLockup;
  size: BadgeSize;
  surface: BadgeSurface;
  condense: boolean;
  width: BadgeWidthMode;
  labelMode: BadgeLabelMode | undefined;
  wdSub: string | undefined;
  weSub: string | undefined;
}

const SANS_FONT =
  'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

const STACK_RIGHT_SPECS = {
  compact: {
    leftW: 60,
    leftFullW: 78,
    leftSubW: 108,
    leftFullSubW: 128,
    rowH: 20,
    logoW: 38,
    totalH: 41,
    gsz: 22,
    pFs: 7,
    gFs: 10.5,
    sFs: 8,
    cGFs: 14,
    cPFs: 7,
    dailyLabelY: 13,
    dailyGradeY: 31,
  },
  standard: {
    leftW: 72,
    leftFullW: 92,
    leftSubW: 120,
    leftFullSubW: 142,
    rowH: 25,
    logoW: 48,
    totalH: 51,
    gsz: 28,
    pFs: 8,
    gFs: 12.5,
    sFs: 8.5,
    cGFs: 17,
    cPFs: 8,
    dailyLabelY: 16,
    dailyGradeY: 38,
  },
} as const;

const BOTTOM_SPECS = {
  compact: {
    cellW: 48,
    cellH: 22,
    pFs: 7,
    gFs: 10.5,
    subFs: 7.5,
    tabW: 22,
    tabH: 14,
    gsz: 10,
    slimCondW: 68,
  },
  standard: {
    cellW: 66,
    cellH: 30,
    pFs: 7.5,
    gFs: 12,
    subFs: 8,
    tabW: 26,
    tabH: 15,
    gsz: 11,
    slimCondW: 88,
  },
  hero: {
    cellW: 96,
    cellH: 52,
    pFs: 8.5,
    gFs: 22,
    subFs: 9.5,
    tabW: 34,
    tabH: 18,
    gsz: 13,
    slimCondW: 136,
  },
} as const;

const HORIZONTAL_SPECS = {
  micro: {
    h: 19,
    htmlWCell: 34,
    svgWCell: 35.5,
    wLogo: 19,
    gsz: 13,
    gFs: 9.5,
    pFs: 6.5,
    htmlSlimCondW: 54,
    svgSlimCondW: 56,
    cGFs: 9.5,
    cPFs: 6.2,
  },
  compact: {
    h: 22,
    htmlWCell: 48,
    svgWCell: 49.5,
    wLogo: 24,
    gsz: 17,
    gFs: 10.5,
    pFs: 7.5,
    htmlSlimCondW: 66,
    svgSlimCondW: 69,
    cGFs: 11,
    cPFs: 7.5,
  },
  standard: {
    h: 28,
    htmlWCell: 72,
    svgWCell: 74,
    wLogo: 30,
    gsz: 21,
    gFs: 12,
    pFs: 8,
    htmlSlimCondW: 92,
    svgSlimCondW: 96,
    cGFs: 13,
    cPFs: 8,
  },
} as const;

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function resolveLabels(mode: BadgeLabelMode): {
  wd: string;
  we: string;
  daily: string;
} {
  return mode === 'full'
    ? {wd: 'Weekday', we: 'Weekend', daily: 'Daily'}
    : {wd: 'WD', we: 'WE', daily: 'DAILY'};
}

function resolveCondensedSublabel(wdSub: string, weSub: string): string {
  if (wdSub && (!weSub || wdSub === weSub)) {
    return wdSub;
  }
  if (wdSub && weSub) {
    return `${wdSub}/${weSub}`;
  }
  return wdSub || weSub;
}

function formatBadgeAriaLabel(
  wdG: string,
  weG: string,
  isCondensed: boolean,
  wdSub = '',
  weSub = '',
): string {
  const fmtGradeText = (g: string) => {
    const key = baseGradeKey(g);
    if (key === '—') {
      return 'No service';
    }
    return is247Grade(g) ? `${key} 24/7` : key;
  };
  if (wdG === '—' && weG === '—') {
    return 'WaitGrade No service';
  }
  if (isCondensed) {
    const sub = resolveCondensedSublabel(wdSub, weSub);
    return `WaitGrade Daily ${fmtGradeText(wdG)}${sub ? ` (${sub})` : ''}`;
  }
  if (wdG === '—') {
    return `WaitGrade Weekends only, Weekend ${fmtGradeText(weG)}${weSub ? ` (${weSub})` : ''}`;
  }
  if (weG === '—') {
    return `WaitGrade Weekdays only, Weekday ${fmtGradeText(wdG)}${wdSub ? ` (${wdSub})` : ''}`;
  }
  return `WaitGrade Weekday ${fmtGradeText(wdG)}${wdSub ? ` (${wdSub})` : ''}, Weekend ${fmtGradeText(weG)}${weSub ? ` (${weSub})` : ''}`;
}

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

function renderSvgUnderline(
  cx: number,
  baseY: number,
  g: string,
  fg: string,
  fs: number,
  uH: number,
): string {
  const key = baseGradeKey(g);
  if (key === '—' || !is247Grade(g)) {
    return '';
  }
  const w = Math.max(7, fs * 0.72);
  return `<rect x="${(cx - w / 2).toFixed(2)}" y="${(baseY + 1.5).toFixed(2)}" width="${w.toFixed(2)}" height="${uH}" rx="0.5" fill="${fg}"/>`;
}

function renderHatchPattern(hatchId: string, darkSurface: boolean): string {
  const hatchBg = darkSurface ? '#181D24' : '#F3F4F6';
  const hatchLine = darkSurface ? '#303946' : '#CFD4DC';
  return (
    `<pattern id="${hatchId}" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">` +
    `<rect width="6" height="6" fill="${hatchBg}"/>` +
    `<line x1="0" y1="0" x2="0" y2="6" stroke="${hatchLine}" stroke-width="2"/>` +
    `</pattern>`
  );
}

interface SvgDocumentOptions {
  readonly width: number;
  readonly height: number;
  readonly frameHeight?: number;
  readonly title: string;
  readonly keyline: string;
  readonly hatchId: string;
  readonly clipId: string;
  readonly darkSurface: boolean;
  readonly body: string;
  readonly extra?: string;
}

function wrapSvgDocument(opts: SvgDocumentOptions): string {
  const frameH = opts.frameHeight ?? opts.height;
  const escapedTitle = xmlEsc(opts.title);
  const clipRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3"/>`;
  const borderRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3" fill="none" stroke="${opts.keyline}" stroke-width="1.5"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width}" height="${opts.height}" viewBox="0 0 ${opts.width} ${opts.height}" role="img" aria-label="${escapedTitle}">` +
    `<title>${escapedTitle}</title>` +
    `<defs>${renderHatchPattern(opts.hatchId, opts.darkSurface)}<clipPath id="${opts.clipId}">${clipRect}</clipPath></defs>` +
    `<g clip-path="url(#${opts.clipId})">${opts.body}</g>` +
    borderRect +
    (opts.extra ?? '') +
    `</svg>`
  );
}

/**
 * Parses URL query parameters into validated badge rendering options with safe defaults.
 */
export function parseBadgeQuery(url: URL): ParsedBadgeQuery {
  const sp = url.searchParams;
  const lockupRaw = (sp.get('lockup') ?? 'right').toLowerCase();
  const lockup: BadgeLockup =
    lockupRaw === 'bottom' || lockupRaw === 'stack_right' ? lockupRaw : 'right';
  const sizeRaw = (sp.get('size') ?? 'compact').toLowerCase();
  const size: BadgeSize =
    sizeRaw === 'micro' || sizeRaw === 'standard' || sizeRaw === 'hero'
      ? sizeRaw
      : 'compact';
  const surface: BadgeSurface =
    (sp.get('surface') ?? 'light').toLowerCase() === 'dark' ? 'dark' : 'light';
  const condense = (sp.get('condense') ?? '1') !== '0';
  const width: BadgeWidthMode =
    (sp.get('width') ?? 'fixed').toLowerCase() === 'slim' ? 'slim' : 'fixed';
  const lmRaw = sp.get('label_mode')?.toLowerCase();
  const labelMode: BadgeLabelMode | undefined =
    lmRaw === 'full' || lmRaw === 'compact' ? lmRaw : undefined;
  const normSub = (key: string): string | undefined => {
    const raw = sp.get(key)?.trim();
    if (!raw) {
      return undefined;
    }
    return raw.length > 24 ? raw.slice(0, 24) : raw;
  };
  return {
    lockup,
    size,
    surface,
    condense,
    width,
    labelMode,
    wdSub: normSub('wd_sub'),
    weSub: normSub('we_sub'),
  };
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

/**
 * Renders a self-contained XML SVG WaitGrade badge for `/badge/*.svg` endpoints and embeds.
 * Defaults to `'compact'` labels on `micro`/`compact` and `'full'` labels on `standard`/`hero`.
 * Never renders `★` visually; uses `1C-Underline` bars for 24/7 service.
 */
export function renderBadgeSvg(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? true;
  const fixedWidth = (opts.width ?? 'fixed') === 'fixed';
  const labelMode: BadgeLabelMode =
    opts.labelMode ??
    (size === 'micro' || size === 'compact' ? 'compact' : 'full');
  const lbl = resolveLabels(labelMode);
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';
  const uid = opts.uid
    ? safeId(opts.uid)
    : safeId(`wg_${wdG}_${weG}_${lockup}_${size}_${opts.surface ?? 'light'}`);

  const keyline = darkSurface ? '#F3F4F6' : '#111827';
  const logoBoxBg = darkSurface ? '#E5E7EB' : '#1F2937';
  const glyphOnDark = !darkSurface;
  const isCondensed = condense && shouldCondenseDaily(wdG, weG);
  const hatchId = `hatch_${uid}`;
  const clipId = `clip_${uid}`;

  const svgFill = (g: string): {fill: string; fg: string; key: string} => {
    const key = baseGradeKey(g);
    if (key === '—') {
      return {
        fill: `url(#${hatchId})`,
        fg: darkSurface ? GRADE_META_DARK['—'].fg : GRADE_META['—'].fg,
        key,
      };
    }
    const meta = darkSurface ? GRADE_META_DARK[key] : GRADE_META[key];
    return {fill: meta.bg, fg: meta.fg, key};
  };

  const wdC = svgFill(wdG);
  const weC = svgFill(weG);
  const titleText = formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub);

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const hasSub = Boolean(wdSub || weSub);
    const leftW =
      labelMode === 'full'
        ? hasSub
          ? spec.leftFullSubW
          : spec.leftFullW
        : hasSub
          ? spec.leftSubW
          : spec.leftW;
    const totalW = leftW + spec.logoW;
    const rowH = spec.totalH / 2;
    const glyphX = leftW + (spec.logoW - spec.gsz) / 2;
    const glyphY = (spec.totalH - spec.gsz) / 2;
    const subTxt = resolveCondensedSublabel(wdSub, weSub);
    const wdBaseY = rowH / 2 + spec.gFs * 0.355;
    const weBaseY = rowH + rowH / 2 + spec.gFs * 0.355;

    const innerBody = isCondensed
      ? `<rect x="0" y="0" width="${leftW}" height="${spec.totalH}" fill="${wdC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${spec.dailyLabelY}" font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle" letter-spacing="0.5">${lbl.daily}</text>` +
        `<text x="${leftW / 2}" y="${spec.dailyGradeY}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle">${xmlEsc(wdC.key)}${subTxt ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="700"> ${xmlEsc(subTxt)}</tspan>` : ''}</text>` +
        renderSvgUnderline(
          leftW / 2,
          spec.dailyGradeY,
          wdG,
          wdC.fg,
          spec.cGFs,
          2,
        ) +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark)
      : `<rect x="0" y="0" width="${leftW}" height="${rowH}" fill="${wdC.fill}"/>` +
        `<rect x="0" y="${rowH}" width="${leftW}" height="${rowH}" fill="${weC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="0" y1="${rowH}" x2="${leftW}" y2="${rowH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${wdBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}${wdSub ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="600"> ${xmlEsc(wdSub)}</tspan>` : ''}</text>` +
        renderSvgUnderline(leftW / 2, wdBaseY, wdG, wdC.fg, spec.gFs, 1.5) +
        `<text x="${leftW / 2}" y="${weBaseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}${weSub ? `<tspan font-family="${MONO_FONT}" font-size="${spec.sFs}" font-weight="600"> ${xmlEsc(weSub)}</tspan>` : ''}</text>` +
        renderSvgUnderline(leftW / 2, weBaseY, weG, weC.fg, spec.gFs, 1.5) +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark);

    return wrapSvgDocument({
      width: totalW,
      height: spec.totalH,
      title: titleText,
      keyline,
      hatchId,
      clipId,
      darkSurface,
      body: innerBody,
    });
  }

  if (lockup === 'bottom') {
    const spec =
      size === 'hero' || size === 'standard'
        ? BOTTOM_SPECS[size]
        : BOTTOM_SPECS.compact;
    const topW = isCondensed
      ? fixedWidth
        ? spec.cellW * 2
        : spec.slimCondW
      : spec.cellW * 2;
    const totalH = spec.cellH + spec.tabH;
    const tabX = (topW - spec.tabW) / 2;
    const glyphX = (topW - spec.gsz) / 2;
    const glyphY = spec.cellH + (spec.tabH - spec.gsz) / 2;
    const condSubTxt = resolveCondensedSublabel(wdSub, weSub);
    const hasHeroCondSub = size === 'hero' && Boolean(condSubTxt);
    const hasHeroWdSub = size === 'hero' && Boolean(wdSub);
    const hasHeroWeSub = size === 'hero' && Boolean(weSub);
    const baseY = spec.cellH / 2 + spec.gFs * 0.355;
    const uH = size === 'hero' ? 2.5 : 1.5;

    const topCells = isCondensed
      ? `<rect x="0" y="0" width="${topW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<text x="${topW / 2}" y="${hasHeroCondSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}" font-weight="800">${lbl.daily} </tspan>${xmlEsc(wdC.key)}</text>` +
        renderSvgUnderline(
          topW / 2,
          hasHeroCondSub ? 26.5 : baseY,
          wdG,
          wdC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroCondSub
          ? `<text x="${topW / 2}" y="42" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(condSubTxt)}</text>`
          : '')
      : `<rect x="0" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<rect x="${spec.cellW}" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${weC.fill}"/>` +
        `<line x1="${spec.cellW}" y1="0" x2="${spec.cellW}" y2="${spec.cellH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${spec.cellW / 2}" y="${hasHeroWdSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}</text>` +
        renderSvgUnderline(
          spec.cellW / 2,
          hasHeroWdSub ? 26.5 : baseY,
          wdG,
          wdC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroWdSub
          ? `<text x="${spec.cellW / 2}" y="42" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(wdSub)}</text>`
          : '') +
        `<text x="${spec.cellW + spec.cellW / 2}" y="${hasHeroWeSub ? 26.5 : baseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}</text>` +
        renderSvgUnderline(
          spec.cellW + spec.cellW / 2,
          hasHeroWeSub ? 26.5 : baseY,
          weG,
          weC.fg,
          spec.gFs,
          uH,
        ) +
        (hasHeroWeSub
          ? `<text x="${spec.cellW + spec.cellW / 2}" y="42" text-anchor="middle" fill="${weC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(weSub)}</text>`
          : '');

    return wrapSvgDocument({
      width: topW,
      height: totalH,
      frameHeight: spec.cellH,
      title: titleText,
      keyline,
      hatchId,
      clipId,
      darkSurface,
      body: topCells,
      extra:
        `<rect x="${tabX}" y="${spec.cellH - 0.75}" width="${spec.tabW}" height="${spec.tabH}" rx="2.5" fill="${logoBoxBg}" stroke="${keyline}" stroke-width="1.5"/>` +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark),
    });
  }

  // Horizontal lockups: 'none' | 'right'
  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const hasLogo = lockup === 'right' && spec.wLogo > 0;
  const effLogoW = hasLogo ? spec.wLogo : 0;
  const wMain = isCondensed
    ? fixedWidth
      ? spec.svgWCell * 2
      : spec.svgSlimCondW
    : spec.svgWCell * 2;
  const totalW = wMain + effLogoW;
  const condBaseY = spec.h / 2 + spec.cGFs * 0.355;
  const splitBaseY = spec.h / 2 + spec.gFs * 0.355;

  const mainSvg = isCondensed
    ? `<rect x="0" y="0" width="${wMain}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<text x="${wMain / 2}" y="${condBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800">${lbl.daily} </tspan>${xmlEsc(wdC.key)}</text>` +
      renderSvgUnderline(wMain / 2, condBaseY, wdG, wdC.fg, spec.cGFs, 1.5)
    : `<rect x="0" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<rect x="${spec.svgWCell}" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${weC.fill}"/>` +
      `<line x1="${spec.svgWCell}" y1="0" x2="${spec.svgWCell}" y2="${spec.h}" stroke="${keyline}" stroke-width="1.5"/>` +
      `<text x="${spec.svgWCell / 2}" y="${splitBaseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.wd} </tspan>${xmlEsc(wdC.key)}</text>` +
      renderSvgUnderline(
        spec.svgWCell / 2,
        splitBaseY,
        wdG,
        wdC.fg,
        spec.gFs,
        1.5,
      ) +
      `<text x="${spec.svgWCell + spec.svgWCell / 2}" y="${splitBaseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800"><tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">${lbl.we} </tspan>${xmlEsc(weC.key)}</text>` +
      renderSvgUnderline(
        spec.svgWCell + spec.svgWCell / 2,
        splitBaseY,
        weG,
        weC.fg,
        spec.gFs,
        1.5,
      );

  const logoSvg = hasLogo
    ? `<rect x="${wMain}" y="0" width="${effLogoW}" height="${spec.h}" fill="${logoBoxBg}"/>` +
      `<line x1="${wMain}" y1="0" x2="${wMain}" y2="${spec.h}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(
        spec.gsz,
        wMain + (effLogoW - spec.gsz) / 2,
        (spec.h - spec.gsz) / 2,
        glyphOnDark,
      )
    : '';

  return wrapSvgDocument({
    width: totalW,
    height: spec.h,
    title: titleText,
    keyline,
    hatchId,
    clipId,
    darkSurface,
    body: `${mainSvg}${logoSvg}`,
  });
}
