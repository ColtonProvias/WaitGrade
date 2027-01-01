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
  wd247?: boolean;
  we: string | null | undefined;
  we247?: boolean;
  size?: BadgeSize;
  lockup?: BadgeLockup;
  surface?: BadgeSurface;
  /** Whether to condense equal WD and WE grades into Daily (defaults to `true` in `renderBadgeHtml` and `renderBadgeSvg`). */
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
  wd247: boolean;
  we247: boolean;
}

/** Monospace font stack for badge day-type labels and sublabels. */
export const MONO_FONT = 'Atkinson Hyperlegible Mono, ui-monospace, monospace';

/** Standalone external SVG embed metrics (`badge-svg.ts`) for stacked-row badges with a right-hand emblem lockup. */
export const STACK_RIGHT_SPECS = {
  compact: {
    leftW: 58,
    leftFullW: 82,
    leftSubW: 118,
    leftFullSubW: 142,
    rowH: 26,
    tile: 20,
    logoW: 36,
    totalH: 52,
    gsz: 22,
    pFs: 7,
    sFs: 7.5,
    cPFs: 7,
    dailyLabelY: 16,
    dailyTileY: 22,
  },
  standard: {
    leftW: 70,
    leftFullW: 94,
    leftSubW: 132,
    leftFullSubW: 158,
    rowH: 32,
    tile: 24,
    logoW: 44,
    totalH: 64,
    gsz: 26,
    pFs: 8,
    sFs: 8,
    cPFs: 8,
    dailyLabelY: 20,
    dailyTileY: 28,
  },
} as const;

/** Standalone external SVG embed metrics (`badge-svg.ts`) for badges with a bottom emblem tab lockup. */
export const BOTTOM_SPECS = {
  compact: {
    cellW: 48,
    cellH: 38,
    tile: 20,
    pFs: 7,
    subFs: 7.5,
    tabW: 24,
    tabH: 15,
    gsz: 11,
    slimCondW: 64,
  },
  standard: {
    cellW: 64,
    cellH: 46,
    tile: 24,
    pFs: 7.5,
    subFs: 8,
    tabW: 28,
    tabH: 16,
    gsz: 12,
    slimCondW: 80,
  },
  hero: {
    cellW: 88,
    cellH: 74,
    tile: 44,
    pFs: 8.5,
    subFs: 8,
    tabW: 36,
    tabH: 19,
    gsz: 14,
    slimCondW: 112,
  },
} as const;

/** Standalone external SVG embed metrics (`badge-svg.ts`) for horizontal badges with no or right-hand emblem lockup. */
export const HORIZONTAL_SPECS = {
  micro: {
    h: 24,
    tile: 18,
    padX: 4,
    gap: 3,
    svgWCell: 40,
    svgWFullCell: 60,
    wLogo: 22,
    gsz: 14,
    pFs: 6.5,
    svgSlimCondW: 54,
    cPFs: 6.2,
  },
  compact: {
    h: 28,
    tile: 20,
    padX: 6,
    gap: 4,
    svgWCell: 48,
    svgWFullCell: 70,
    wLogo: 26,
    gsz: 16,
    pFs: 7.5,
    svgSlimCondW: 66,
    cPFs: 7.5,
  },
  standard: {
    h: 34,
    tile: 24,
    padX: 8,
    gap: 5,
    svgWCell: 78,
    svgWFullCell: 78,
    wLogo: 32,
    gsz: 20,
    pFs: 8,
    svgSlimCondW: 78,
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
  wd247 = false,
  we247 = false,
): string {
  // Screen-reader ARIA omits parentheses around "24/7" (unlike prose `formatGradeText`).
  const fmtGradeText = (g: string, is247: boolean) => {
    const key = baseGradeKey(g);
    if (key === '—') {
      return 'No service';
    }
    return is247 ? `${key} 24/7` : key;
  };
  if (wdG === '—' && weG === '—') {
    return 'WaitGrade No service';
  }
  if (isCondensed) {
    const sub = resolveCondensedSublabel(wdSub, weSub);
    return `WaitGrade Daily ${fmtGradeText(wdG, wd247)}${sub ? ` (${sub})` : ''}`;
  }
  if (wdG === '—') {
    return `WaitGrade Weekends only, Weekend ${fmtGradeText(weG, we247)}${weSub ? ` (${weSub})` : ''}`;
  }
  if (weG === '—') {
    return `WaitGrade Weekdays only, Weekday ${fmtGradeText(wdG, wd247)}${wdSub ? ` (${wdSub})` : ''}`;
  }
  return `WaitGrade Weekday ${fmtGradeText(wdG, wd247)}${wdSub ? ` (${wdSub})` : ''}, Weekend ${fmtGradeText(weG, we247)}${weSub ? ` (${weSub})` : ''}`;
}

function parseBoolQuery(raw: string | null): boolean {
  if (!raw) {
    return false;
  }
  const lower = raw.trim().toLowerCase();
  return lower === '1' || lower === 'true' || lower === 'yes';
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
  const condense = !['0', 'false', 'no'].includes(
    (sp.get('condense') ?? '').trim().toLowerCase(),
  );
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
    wd247: parseBoolQuery(sp.get('wd_247')),
    we247: parseBoolQuery(sp.get('we_247')),
  };
}
