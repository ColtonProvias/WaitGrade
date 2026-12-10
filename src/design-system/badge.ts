import {normGrade, shouldCondenseDaily} from '../core/tiers.js';
import {waitgradeGlyphInner, waitgradeGlyphSvg} from './logo.js';
import {GRADE_META, baseGradeKey, cellStyleForGrade, xmlEsc} from './tokens.js';

/** Visual scale preset for WaitGrade badges. */
export type BadgeSize = 'micro' | 'compact' | 'standard' | 'hero';
/** Emblem lockup placement relative to the WD/WE or DAILY cells. */
export type BadgeLockup = 'none' | 'right' | 'bottom' | 'stack_right';
/** Target background polarity controlling badge border keylines and empty hatch fill. */
export type BadgeSurface = 'light' | 'dark';
/** Width behavior when condensing equal WD and WE grades into DAILY. */
export type BadgeWidthMode = 'fixed' | 'slim';

/** Configuration options for rendering HTML and SVG WaitGrade badges. */
export interface BadgeOptions {
  /** Weekday letter grade, or null/undefined/'—' when no service operates. */
  wd: string | null | undefined;
  /** Weekend letter grade, or null/undefined/'—' when no service operates. */
  we: string | null | undefined;
  /** Size preset; defaults to `'compact'`. Unsupported sizes fall back to `'compact'`. */
  size?: BadgeSize;
  /** Emblem lockup placement; defaults to `'right'`. */
  lockup?: BadgeLockup;
  /** Surface polarity for borders, glyph contrast, and hatch colors; defaults to `'light'`. */
  surface?: BadgeSurface;
  /** Collapse identical non-empty WD and WE grades into `'DAILY'`; defaults false in HTML, true in SVG. */
  condense?: boolean;
  /** Preserve two-cell width (`'fixed'`, default) or shrink `'slim'` when condensed. */
  width?: BadgeWidthMode;
  /** Optional compact sub-caption (e.g. headway) displayed on hero/stack_right weekday cells. */
  wdSub?: string;
  /** Optional compact sub-caption displayed on hero/stack_right weekend cells. */
  weSub?: string;
  /** Caller-supplied prefix for SVG `<clipPath>`/`<pattern>` IDs to avoid DOM ID collisions. */
  uid?: string;
}

/** Parsed badge rendering parameters extracted from badge HTTP query parameters. */
export interface ParsedBadgeQuery {
  lockup: BadgeLockup;
  size: BadgeSize;
  surface: BadgeSurface;
  condense: boolean;
  width: BadgeWidthMode;
  wdSub: string | undefined;
  weSub: string | undefined;
}

interface StackRightSpec {
  readonly htmlLeftW: number;
  readonly htmlLeftSubW: number;
  readonly svgLeftW: number;
  readonly svgLeftSubW: number;
  readonly htmlRowH: number;
  readonly logoW: number;
  readonly totalH: number;
  readonly gsz: number;
  readonly pFs: number;
  readonly gFs: number;
  readonly htmlSFs: number;
  readonly svgSFs: number;
  readonly cGFs: number;
  readonly cPFs: number;
  readonly svgDailyLabelY: number;
  readonly svgDailyGradeY: number;
}

interface BottomSpec {
  readonly cellW: number;
  readonly cellH: number;
  readonly pFs: number;
  readonly gFs: number;
  readonly subFs: number;
  readonly tabW: number;
  readonly tabH: number;
  readonly gsz: number;
  readonly slimCondW: number;
}

interface HorizontalSpec {
  readonly h: number;
  readonly htmlWCell: number;
  readonly svgWCell: number;
  readonly wLogo: number;
  readonly gsz: number;
  readonly gFs: number;
  readonly pFs: number;
  readonly htmlSlimCondW: number;
  readonly svgSlimCondW: number;
  readonly cGFs: number;
  readonly cPFs: number;
}

const SANS_FONT =
  'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

const STACK_RIGHT_SPECS: Record<'compact' | 'standard', StackRightSpec> = {
  compact: {
    htmlLeftW: 58,
    htmlLeftSubW: 92,
    svgLeftW: 60,
    svgLeftSubW: 92,
    htmlRowH: 19,
    logoW: 38,
    totalH: 41,
    gsz: 23,
    pFs: 7,
    gFs: 10,
    htmlSFs: 8.5,
    svgSFs: 8,
    cGFs: 14,
    cPFs: 7,
    svgDailyLabelY: 14,
    svgDailyGradeY: 31,
  },
  standard: {
    htmlLeftW: 70,
    htmlLeftSubW: 104,
    svgLeftW: 72,
    svgLeftSubW: 104,
    htmlRowH: 24,
    logoW: 48,
    totalH: 51,
    gsz: 28,
    pFs: 8,
    gFs: 12,
    htmlSFs: 9,
    svgSFs: 9,
    cGFs: 17,
    cPFs: 8,
    svgDailyLabelY: 17,
    svgDailyGradeY: 38,
  },
};

const BOTTOM_SPECS: Record<'compact' | 'standard' | 'hero', BottomSpec> = {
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
    cellW: 58,
    cellH: 30,
    pFs: 7.5,
    gFs: 12,
    subFs: 8,
    tabW: 26,
    tabH: 15,
    gsz: 11,
    slimCondW: 84,
  },
  hero: {
    cellW: 88,
    cellH: 50,
    pFs: 8.5,
    gFs: 22,
    subFs: 9.5,
    tabW: 32,
    tabH: 18,
    gsz: 13,
    slimCondW: 124,
  },
};

const HORIZONTAL_SPECS: Record<
  'micro' | 'compact' | 'standard',
  HorizontalSpec
> = {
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
    htmlWCell: 56,
    svgWCell: 57.5,
    wLogo: 30,
    gsz: 21,
    gFs: 12,
    pFs: 8.5,
    htmlSlimCondW: 78,
    svgSlimCondW: 82,
    cGFs: 13,
    cPFs: 8.5,
  },
};

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function defaultUid(
  wd: string,
  we: string,
  lockup: string,
  size: string,
  surface: string,
): string {
  return safeId(`wg_${wd}_${we}_${lockup}_${size}_${surface}`);
}

function formatBadgeAriaLabel(
  wdG: string,
  weG: string,
  isCondensed: boolean,
  wdSub = '',
  weSub = '',
): string {
  const fmtGradeText = (g: string) => {
    if (g === '—') {
      return 'No service';
    }
    return g.endsWith('★') ? `${g.slice(0, -1)} 24/7` : g;
  };
  if (isCondensed) {
    const sub = resolveCondensedSublabel(wdSub, weSub);
    return `WaitGrade Daily ${fmtGradeText(wdG)}${sub ? ` (${sub})` : ''}`;
  }
  return `WaitGrade Weekday ${fmtGradeText(wdG)}${wdSub ? ` (${wdSub})` : ''}, Weekend ${fmtGradeText(weG)}${weSub ? ` (${weSub})` : ''}`;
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

function renderHatchPattern(hatchId: string, darkSurface: boolean): string {
  const hatchBg = darkSurface ? '#1E293B' : '#F1F5F9';
  const hatchLine = darkSurface ? '#334155' : '#CBD5E1';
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
  const hatchPattern = renderHatchPattern(opts.hatchId, opts.darkSurface);
  const clipRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3"/>`;
  const borderRect = `<rect x="0.75" y="0.75" width="${opts.width - 1.5}" height="${frameH - 1.5}" rx="3" fill="none" stroke="${opts.keyline}" stroke-width="1.5"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width}" height="${opts.height}" viewBox="0 0 ${opts.width} ${opts.height}" role="img" aria-label="${escapedTitle}">` +
    `<title>${escapedTitle}</title>` +
    `<defs>${hatchPattern}<clipPath id="${opts.clipId}">${clipRect}</clipPath></defs>` +
    `<g clip-path="url(#${opts.clipId})">${opts.body}</g>` +
    borderRect +
    (opts.extra ?? '') +
    `</svg>`
  );
}

/**
 * Parses URL query parameters into validated badge rendering options with safe defaults.
 * Unrecognized lockup, size, surface, or width values silently fall back to their defaults
 * (`lockup=right`, `size=compact`, `surface=light`, `condense=true`, `width=fixed`).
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
  const normSub = (key: string): string | undefined => {
    const raw = sp.get(key)?.trim();
    if (!raw) {
      return undefined;
    }
    return raw.length > 24 ? raw.slice(0, 24) : raw;
  };
  const wdSub = normSub('wd_sub');
  const weSub = normSub('we_sub');
  return {lockup, size, surface, condense, width, wdSub, weSub};
}

/**
 * Renders an inline-safe `<span>` WaitGrade badge HTML fragment with accessible ARIA semantics.
 * Defaults to uncondensed (`condense=false`) unless explicitly enabled; all user-controlled
 * grade and caption strings are XML-escaped. Returns only `<span>` elements (never blocks).
 */
export function renderBadgeHtml(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? false;
  const matchPairWidth = (opts.width ?? 'fixed') === 'fixed';
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';

  const keyline = darkSurface ? '#FFFFFF' : '#0B0D10';
  const logoBoxBg = darkSurface ? '#FFFFFF' : '#0B0D10';
  const glyphOnDark = !darkSurface;

  const {bg: wdBg, fg: wdFg} = cellStyleForGrade(wdG, darkSurface);
  const {bg: weBg, fg: weFg} = cellStyleForGrade(weG, darkSurface);
  const isCondensed = condense && shouldCondenseDaily(wdG, weG);
  const a11yAttrs = `role="img" aria-label="${xmlEsc(formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub))}"`;

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const hasSub = Boolean(wdSub || weSub);
    const leftW = hasSub ? spec.htmlLeftSubW : spec.htmlLeftW;
    const pFs = `${spec.pFs}px`;
    const gFs = `${spec.gFs}px`;
    const sFs = `${spec.htmlSFs}px`;
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);

    if (isCondensed) {
      const subTxt = resolveCondensedSublabel(wdSub, weSub);
      const subHtml = subTxt
        ? `<span class="mono" style="font-size:${sFs};font-weight:700;margin-top:1px;">${xmlEsc(subTxt)}</span>`
        : '';
      return (
        `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.totalH}px;` +
        `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
        `<span style="width:${leftW}px;flex:0 0 ${leftW}px;background:${wdBg};color:${wdFg};` +
        `display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px 4px;line-height:1.05;white-space:nowrap;">` +
        `<span class="mono" style="font-size:${spec.cPFs}px;font-weight:800;letter-spacing:0.6px;">DAILY</span>` +
        `<span style="display:flex;align-items:baseline;gap:4px;"><span style="font-size:${spec.cGFs}px;font-weight:800;line-height:1;">${xmlEsc(wdG)}</span>${subHtml}</span>` +
        `</span>` +
        `<span style="width:${spec.logoW}px;flex:0 0 ${spec.logoW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
        `</span>`
      );
    }

    const subWdHtml = wdSub
      ? `<span class="mono" style="font-size:${sFs};font-weight:600;margin-left:3px;">${xmlEsc(wdSub)}</span>`
      : '';
    const subWeHtml = weSub
      ? `<span class="mono" style="font-size:${sFs};font-weight:600;margin-left:3px;">${xmlEsc(weSub)}</span>`
      : '';
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.totalH}px;` +
      `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${logoBoxBg};">` +
      `<span style="width:${leftW}px;flex:0 0 ${leftW}px;display:flex;flex-direction:column;">` +
      `<span style="height:${spec.htmlRowH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${pFs};font-weight:700;">WD</span><span style="font-size:${gFs};font-weight:800;">${xmlEsc(wdG)}</span>${subWdHtml}</span>` +
      `<span style="height:${spec.htmlRowH}px;background:${weBg};color:${weFg};border-top:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${pFs};font-weight:700;">WE</span><span style="font-size:${gFs};font-weight:800;">${xmlEsc(weG)}</span>${subWeHtml}</span>` +
      `</span>` +
      `<span style="width:${spec.logoW}px;flex:0 0 ${spec.logoW}px;background:${logoBoxBg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
      `</span>`
    );
  }

  if (lockup === 'bottom') {
    const spec =
      size === 'hero' || size === 'standard'
        ? BOTTOM_SPECS[size]
        : BOTTOM_SPECS.compact;
    const pFs = `${spec.pFs}px`;
    const gFs = `${spec.gFs}px`;
    const subFs = `${spec.subFs}px`;
    const effCondW = matchPairWidth ? spec.cellW * 2 : spec.slimCondW;
    const glyph = waitgradeGlyphSvg(spec.gsz, glyphOnDark);

    if (isCondensed) {
      const subTxt = resolveCondensedSublabel(wdSub, weSub);
      const subHtml = subTxt
        ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(subTxt)}</span>`
        : '';
      const topBox =
        size === 'hero'
          ? `<span style="width:${effCondW}px;flex:0 0 ${effCondW}px;height:${spec.cellH}px;background:${wdBg};color:${wdFg};padding:4px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:5px;"><span class="mono" style="font-size:${pFs};font-weight:800;letter-spacing:0.4px;">DAILY</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(wdG)}</span></span>${subHtml}</span>`
          : `<span style="width:${effCondW}px;flex:0 0 ${effCondW}px;height:${spec.cellH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:4px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};font-weight:800;letter-spacing:0.4px;">DAILY</span>${xmlEsc(wdG)}</span>`;
      return (
        `<span ${a11yAttrs} style="display:inline-flex;flex-direction:column;align-items:center;flex-shrink:0;">` +
        `<span class="stamp" style="display:inline-flex;align-items:stretch;border:1.5px solid ${keyline};overflow:hidden;">${topBox}</span>` +
        `<span style="width:${spec.tabW}px;height:${spec.tabH}px;background:${logoBoxBg};border:1.5px solid ${keyline};border-top:none;` +
        `border-radius:0 0 3px 3px;margin-top:-1.5px;display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
        `</span>`
      );
    }

    const subWdHtml = wdSub
      ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(wdSub)}</span>`
      : '';
    const subWeHtml = weSub
      ? `<span class="mono" style="font-size:${subFs};font-weight:700;line-height:1.1;">${xmlEsc(weSub)}</span>`
      : '';

    const topWd =
      size === 'hero'
        ? `<span style="width:${spec.cellW}px;flex:0 0 ${spec.cellW}px;background:${wdBg};color:${wdFg};padding:4px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:3px;"><span class="mono" style="font-size:${pFs};font-weight:800;">WD</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(wdG)}</span></span>${subWdHtml}</span>`
        : `<span style="width:${spec.cellW}px;flex:0 0 ${spec.cellW}px;height:${spec.cellH}px;background:${wdBg};color:${wdFg};display:flex;align-items:center;justify-content:center;gap:2px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};">WD</span>${xmlEsc(wdG)}</span>`;
    const topWe =
      size === 'hero'
        ? `<span style="width:${spec.cellW}px;flex:0 0 ${spec.cellW}px;background:${weBg};color:${weFg};border-left:1.5px solid ${keyline};padding:4px;display:flex;flex-direction:column;align-items:center;justify-content:center;"><span style="display:flex;align-items:baseline;gap:3px;"><span class="mono" style="font-size:${pFs};font-weight:800;">WE</span><span style="font-size:${gFs};font-weight:800;line-height:1;">${xmlEsc(weG)}</span></span>${subWeHtml}</span>`
        : `<span style="width:${spec.cellW}px;flex:0 0 ${spec.cellW}px;height:${spec.cellH}px;background:${weBg};color:${weFg};border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;gap:2px;font-size:${gFs};font-weight:800;white-space:nowrap;"><span class="mono" style="font-size:${pFs};">WE</span>${xmlEsc(weG)}</span>`;

    return (
      `<span ${a11yAttrs} style="display:inline-flex;flex-direction:column;align-items:center;flex-shrink:0;">` +
      `<span class="stamp" style="display:inline-flex;align-items:stretch;border:1.5px solid ${keyline};overflow:hidden;">${topWd}${topWe}</span>` +
      `<span style="width:${spec.tabW}px;height:${spec.tabH}px;background:${logoBoxBg};border:1.5px solid ${keyline};border-top:none;` +
      `border-radius:0 0 3px 3px;margin-top:-1.5px;display:flex;align-items:center;justify-content:center;">${glyph}</span>` +
      `</span>`
    );
  }

  // Horizontal lockups: 'none' | 'right'
  const spec =
    size === 'micro' || size === 'standard'
      ? HORIZONTAL_SPECS[size]
      : HORIZONTAL_SPECS.compact;
  const wCond = matchPairWidth ? spec.htmlWCell * 2 : spec.htmlSlimCondW;
  const logoCell =
    lockup === 'right' && spec.wLogo > 0
      ? `<span style="width:${spec.wLogo}px;flex:0 0 ${spec.wLogo}px;background:${logoBoxBg};` +
        `border-left:1.5px solid ${keyline};display:flex;align-items:center;justify-content:center;">${waitgradeGlyphSvg(spec.gsz, glyphOnDark)}</span>`
      : '';

  if (isCondensed) {
    return (
      `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.h}px;` +
      `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:${wdBg};">` +
      `<span style="width:${wCond}px;flex:0 0 ${wCond}px;background:${wdBg};color:${wdFg};` +
      `font-size:${spec.cGFs}px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;">` +
      `<span class="mono" style="font-size:${spec.cPFs}px;font-weight:800;letter-spacing:0.4px;">DAILY</span>${xmlEsc(wdG)}</span>` +
      `${logoCell}</span>`
    );
  }

  return (
    `<span class="stamp" ${a11yAttrs} style="display:inline-flex;align-items:stretch;height:${spec.h}px;` +
    `border:1.5px solid ${keyline};overflow:hidden;flex-shrink:0;background:#FFFFFF;">` +
    `<span style="width:${spec.htmlWCell}px;flex:0 0 ${spec.htmlWCell}px;background:${wdBg};color:${wdFg};` +
    `font-size:${spec.gFs}px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:2px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${spec.pFs}px;">WD</span>${xmlEsc(wdG)}</span>` +
    `<span style="width:${spec.htmlWCell}px;flex:0 0 ${spec.htmlWCell}px;background:${weBg};color:${weFg};` +
    `border-left:1.5px solid ${keyline};font-size:${spec.gFs}px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:2px;white-space:nowrap;">` +
    `<span class="mono" style="font-size:${spec.pFs}px;">WE</span>${xmlEsc(weG)}</span>` +
    `${logoCell}</span>`
  );
}

/**
 * Renders a self-contained XML SVG WaitGrade badge for `/badge/*.svg` endpoints and embeds.
 * Defaults to condensed (`condense=true`); all text fields are XML-escaped and SVG element IDs
 * are sanitized from `opts.uid` (or deterministically derived from options when omitted).
 */
export function renderBadgeSvg(opts: BadgeOptions): string {
  const wdG = normGrade(opts.wd);
  const weG = normGrade(opts.we);
  const size = opts.size ?? 'compact';
  const lockup = opts.lockup ?? 'right';
  const darkSurface = opts.surface === 'dark';
  const condense = opts.condense ?? true;
  const fixedWidth = (opts.width ?? 'fixed') === 'fixed';
  const wdSub = opts.wdSub ?? '';
  const weSub = opts.weSub ?? '';
  const uid = opts.uid
    ? safeId(opts.uid)
    : defaultUid(wdG, weG, lockup, size, opts.surface ?? 'light');

  const keyline = darkSurface ? '#FFFFFF' : '#0B0D10';
  const logoBoxBg = darkSurface ? '#FFFFFF' : '#0B0D10';
  const glyphOnDark = !darkSurface;
  const isCondensed = condense && shouldCondenseDaily(wdG, weG);

  const hatchId = `hatch_${uid}`;
  const clipId = `clip_${uid}`;

  const svgFill = (g: string): {fill: string; fg: string} => {
    const base = baseGradeKey(g);
    if (base === '—') {
      return {
        fill: `url(#${hatchId})`,
        fg: darkSurface ? '#E2E8F0' : '#0F172A',
      };
    }
    return {fill: GRADE_META[base].bg, fg: GRADE_META[base].fg};
  };

  const wdC = svgFill(wdG);
  const weC = svgFill(weG);
  const titleText = formatBadgeAriaLabel(wdG, weG, isCondensed, wdSub, weSub);

  if (lockup === 'stack_right') {
    const spec =
      STACK_RIGHT_SPECS[size === 'standard' ? 'standard' : 'compact'];
    const hasSub = Boolean(wdSub || weSub);
    const leftW = hasSub ? spec.svgLeftSubW : spec.svgLeftW;
    const totalW = leftW + spec.logoW;
    const rowH = spec.totalH / 2;
    const glyphX = leftW + (spec.logoW - spec.gsz) / 2;
    const glyphY = (spec.totalH - spec.gsz) / 2;
    const subTxt = resolveCondensedSublabel(wdSub, weSub);
    const condSubSvg = subTxt
      ? `<tspan font-family="${MONO_FONT}" font-size="${spec.svgSFs}" font-weight="700"> ${xmlEsc(subTxt)}</tspan>`
      : '';
    const wdSubSvg = wdSub
      ? `<tspan font-family="${MONO_FONT}" font-size="${spec.svgSFs}" font-weight="600"> ${xmlEsc(wdSub)}</tspan>`
      : '';
    const weSubSvg = weSub
      ? `<tspan font-family="${MONO_FONT}" font-size="${spec.svgSFs}" font-weight="600"> ${xmlEsc(weSub)}</tspan>`
      : '';

    const innerBody = isCondensed
      ? `<rect x="0" y="0" width="${leftW}" height="${spec.totalH}" fill="${wdC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${spec.svgDailyLabelY}" font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle" letter-spacing="0.6">DAILY</text>` +
        `<text x="${leftW / 2}" y="${spec.svgDailyGradeY}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800" fill="${wdC.fg}" text-anchor="middle">${xmlEsc(wdG)}${condSubSvg}</text>` +
        waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark)
      : `<rect x="0" y="0" width="${leftW}" height="${rowH}" fill="${wdC.fill}"/>` +
        `<rect x="0" y="${rowH}" width="${leftW}" height="${rowH}" fill="${weC.fill}"/>` +
        `<rect x="${leftW}" y="0" width="${spec.logoW}" height="${spec.totalH}" fill="${logoBoxBg}"/>` +
        `<line x1="0" y1="${rowH}" x2="${leftW}" y2="${rowH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<line x1="${leftW}" y1="0" x2="${leftW}" y2="${spec.totalH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${leftW / 2}" y="${rowH / 2 + spec.gFs * 0.36}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
        `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WD </tspan>${xmlEsc(wdG)}${wdSubSvg}</text>` +
        `<text x="${leftW / 2}" y="${rowH + rowH / 2 + spec.gFs * 0.36}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
        `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WE </tspan>${xmlEsc(weG)}${weSubSvg}</text>` +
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
    const baseY = spec.cellH / 2 + spec.gFs * 0.36;

    const topCells = isCondensed
      ? `<rect x="0" y="0" width="${topW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<text x="${topW / 2}" y="${hasHeroCondSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
        `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}" font-weight="800">DAILY </tspan>${xmlEsc(wdG)}</text>` +
        (hasHeroCondSub
          ? `<text x="${topW / 2}" y="40.5" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(condSubTxt)}</text>`
          : '')
      : `<rect x="0" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${wdC.fill}"/>` +
        `<rect x="${spec.cellW}" y="0" width="${spec.cellW}" height="${spec.cellH}" fill="${weC.fill}"/>` +
        `<line x1="${spec.cellW}" y1="0" x2="${spec.cellW}" y2="${spec.cellH}" stroke="${keyline}" stroke-width="1.5"/>` +
        `<text x="${spec.cellW / 2}" y="${hasHeroWdSub ? 26.5 : baseY}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
        `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WD </tspan>${xmlEsc(wdG)}</text>` +
        (hasHeroWdSub
          ? `<text x="${spec.cellW / 2}" y="40.5" text-anchor="middle" fill="${wdC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(wdSub)}</text>`
          : '') +
        `<text x="${spec.cellW + spec.cellW / 2}" y="${hasHeroWeSub ? 26.5 : baseY}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
        `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WE </tspan>${xmlEsc(weG)}</text>` +
        (hasHeroWeSub
          ? `<text x="${spec.cellW + spec.cellW / 2}" y="40.5" text-anchor="middle" fill="${weC.fg}" font-family="${MONO_FONT}" font-size="${spec.subFs}" font-weight="700">${xmlEsc(weSub)}</text>`
          : '');

    const tabSvg =
      `<rect x="${tabX}" y="${spec.cellH - 0.75}" width="${spec.tabW}" height="${spec.tabH}" rx="2.5" fill="${logoBoxBg}" stroke="${keyline}" stroke-width="1.5"/>` +
      waitgradeGlyphInner(spec.gsz, glyphX, glyphY, glyphOnDark);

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
      extra: tabSvg,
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

  const mainSvg = isCondensed
    ? `<rect x="0" y="0" width="${wMain}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<text x="${wMain / 2}" y="${spec.h / 2 + spec.cGFs * 0.35}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.cGFs}" font-weight="800">` +
      `<tspan font-family="${MONO_FONT}" font-size="${spec.cPFs}" font-weight="800">DAILY </tspan>${xmlEsc(wdG)}</text>`
    : `<rect x="0" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${wdC.fill}"/>` +
      `<rect x="${spec.svgWCell}" y="0" width="${spec.svgWCell}" height="${spec.h}" fill="${weC.fill}"/>` +
      `<line x1="${spec.svgWCell}" y1="0" x2="${spec.svgWCell}" y2="${spec.h}" stroke="${keyline}" stroke-width="1.5"/>` +
      `<text x="${spec.svgWCell / 2}" y="${spec.h / 2 + spec.gFs * 0.35}" text-anchor="middle" fill="${wdC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
      `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WD </tspan>${xmlEsc(wdG)}</text>` +
      `<text x="${spec.svgWCell + spec.svgWCell / 2}" y="${spec.h / 2 + spec.gFs * 0.35}" text-anchor="middle" fill="${weC.fg}" font-family="${SANS_FONT}" font-size="${spec.gFs}" font-weight="800">` +
      `<tspan font-family="${MONO_FONT}" font-size="${spec.pFs}">WE </tspan>${xmlEsc(weG)}</text>`;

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
