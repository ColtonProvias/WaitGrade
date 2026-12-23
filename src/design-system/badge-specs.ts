import {is247Grade} from './grade-tile.js';
import {baseGradeKey} from './tokens.js';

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

/** Sans-serif font stack for badge grade letters. */
export const SANS_FONT =
  'Atkinson Hyperlegible Next, system-ui, -apple-system, sans-serif';
/** Monospace font stack for badge day-type labels and sublabels. */
export const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

/** Layout metrics for stacked-row badges with a right-hand emblem lockup. */
export const STACK_RIGHT_SPECS = {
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

/** Layout metrics for badges with a bottom emblem tab lockup. */
export const BOTTOM_SPECS = {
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

/** Layout metrics for horizontal badges with no or right-hand emblem lockup. */
export const HORIZONTAL_SPECS = {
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

/** Sanitizes a string for safe use as an SVG element ID suffix. */
export function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Resolves weekday, weekend, and daily text labels for the given verbosity mode. */
export function resolveLabels(mode: BadgeLabelMode): {
  wd: string;
  we: string;
  daily: string;
} {
  return mode === 'full'
    ? {wd: 'Weekday', we: 'Weekend', daily: 'Daily'}
    : {wd: 'WD', we: 'WE', daily: 'DAILY'};
}

/** Merges weekday and weekend sublabels into a single condensed Daily sublabel. */
export function resolveCondensedSublabel(wdSub: string, weSub: string): string {
  if (wdSub && (!weSub || wdSub === weSub)) {
    return wdSub;
  }
  if (wdSub && weSub) {
    return `${wdSub}/${weSub}`;
  }
  return wdSub || weSub;
}

/** Formats an accessible ARIA label / SVG title describing the badge grades. */
export function formatBadgeAriaLabel(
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
