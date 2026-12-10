import type {FeedRouteRecord} from '../core/types.js';

/** Canonical transit line badge styling and labels normalized from GTFS route data. */
export interface NormalizedFeedService {
  /** Stable identifier used for route grouping and sorting (e.g. `'7'`, `'GS'`, GTFS `route.id`). */
  key: string;
  /** Compact rider-facing route code (e.g. `'7'`, `'S'`, `'Caltrain Local'`). */
  shortName: string;
  /** Optional descriptive line/branch name omitted when redundant with `shortName`. */
  longName?: string;
  /** Hex background color compliant with agency identity defaults. */
  color: string;
  /** Foreground text hex color chosen for legible contrast against `color`. */
  textColor?: string;
}

/**
 * Returns true when a normalized route `shortName` is 2 or fewer trimmed characters
 * and should render as a circular subway-style bullet rather than a rectangular pill.
 */
export function isBulletShortName(shortName: string): boolean {
  return shortName.trim().length <= 2;
}

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const MTA_SUBWAY_COLORS: Record<string, {color: string; textColor?: string}> = {
  '1': {color: '#D62820', textColor: '#FFFFFF'},
  '2': {color: '#D62820', textColor: '#FFFFFF'},
  '3': {color: '#D62820', textColor: '#FFFFFF'},
  '4': {color: '#008033', textColor: '#FFFFFF'},
  '5': {color: '#008033', textColor: '#FFFFFF'},
  '6': {color: '#008033', textColor: '#FFFFFF'},
  '7': {color: '#B933AD', textColor: '#FFFFFF'},
  A: {color: '#0039A6', textColor: '#FFFFFF'},
  C: {color: '#0039A6', textColor: '#FFFFFF'},
  E: {color: '#0039A6', textColor: '#FFFFFF'},
  SI: {color: '#0039A6', textColor: '#FFFFFF'},
  SIR: {color: '#0039A6', textColor: '#FFFFFF'},
  B: {color: '#FF6319', textColor: '#0B0D10'},
  D: {color: '#FF6319', textColor: '#0B0D10'},
  F: {color: '#FF6319', textColor: '#0B0D10'},
  M: {color: '#FF6319', textColor: '#0B0D10'},
  G: {color: '#6CBE45', textColor: '#0B0D10'},
  J: {color: '#996633', textColor: '#FFFFFF'},
  Z: {color: '#996633', textColor: '#FFFFFF'},
  L: {color: '#6D6E71', textColor: '#FFFFFF'},
  N: {color: '#FCCC0A', textColor: '#0B0D10'},
  Q: {color: '#FCCC0A', textColor: '#0B0D10'},
  R: {color: '#FCCC0A', textColor: '#0B0D10'},
  W: {color: '#FCCC0A', textColor: '#0B0D10'},
  S: {color: '#6D6E71', textColor: '#FFFFFF'},
};

const MTA_SUBWAY_ORDER = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  'A',
  'C',
  'E',
  'B',
  'D',
  'F',
  'M',
  'G',
  'J',
  'Z',
  'L',
  'N',
  'Q',
  'R',
  'W',
  'S',
  'SI',
  'SIR',
];

const BART_COLORS: Record<string, {color: string; textColor?: string}> = {
  Yellow: {color: '#F5C400', textColor: '#0B0D10'},
  Red: {color: '#E11A2B', textColor: '#FFFFFF'},
  Blue: {color: '#0099D8', textColor: '#0B0D10'},
  Green: {color: '#00843D', textColor: '#FFFFFF'},
  Orange: {color: '#F7931D', textColor: '#0B0D10'},
  Grey: {color: '#676E76', textColor: '#FFFFFF'},
};

const MUNI_COLORS: Record<string, {color: string; textColor?: string}> = {
  J: {color: '#D48806', textColor: '#0B0D10'},
  K: {color: '#00769E', textColor: '#FFFFFF'},
  L: {color: '#7A3E9D', textColor: '#FFFFFF'},
  M: {color: '#008752', textColor: '#FFFFFF'},
  N: {color: '#005EA5', textColor: '#FFFFFF'},
  T: {color: '#C8102E', textColor: '#FFFFFF'},
  F: {color: '#8C6239', textColor: '#FFFFFF'},
};

const CTA_COLORS: Record<string, {color: string; textColor?: string}> = {
  Red: {color: '#C60C30', textColor: '#FFFFFF'},
  Blue: {color: '#00A1DE', textColor: '#0B0D10'},
  Brn: {color: '#62361B', textColor: '#FFFFFF'},
  G: {color: '#008330', textColor: '#FFFFFF'},
  Org: {color: '#F9461C', textColor: '#0B0D10'},
  P: {color: '#522398', textColor: '#FFFFFF'},
  Pink: {color: '#E27EA6', textColor: '#0B0D10'},
  Y: {color: '#F9E300', textColor: '#0B0D10'},
};

/**
 * Normalizes raw GTFS route fields into canonical WaitGrade line branding and grouping keys
 * (collapsing rush-hour express variants like 6/6X, branching agency colors, etc.).
 * Keep in sync with `crates/waitgrade-core/src/service_lines.rs`.
 */
export function normalizeFeedService(
  feedId: string,
  route: FeedRouteRecord,
): NormalizedFeedService {
  const f = feedId.toLowerCase();

  if (f === 'mta-subway') {
    const raw = (route.shortName || route.id).trim();
    if (raw === '7' || raw === '7X') {
      return {
        key: '7',
        shortName: '7',
        longName: 'Flushing Local / Express',
        ...MTA_SUBWAY_COLORS['7'],
      };
    }
    if (raw === '6' || raw === '6X') {
      return {
        key: '6',
        shortName: '6',
        longName: 'Lexington Ave Local / Express',
        ...MTA_SUBWAY_COLORS['6'],
      };
    }
    if (raw === 'F' || raw === 'FX') {
      return {
        key: 'F',
        shortName: 'F',
        longName: '6 Ave Local / Express',
        ...MTA_SUBWAY_COLORS['F'],
      };
    }
    if (route.id === 'GS' || raw === 'GS') {
      return {
        key: 'GS',
        shortName: 'S',
        longName: '42 St Shuttle',
        ...MTA_SUBWAY_COLORS.S,
      };
    }
    if (route.id === 'FS' || raw === 'FS') {
      return {
        key: 'FS',
        shortName: 'S',
        longName: 'Franklin Av Shuttle',
        ...MTA_SUBWAY_COLORS.S,
      };
    }
    if (route.id === 'H' || raw === 'H') {
      return {
        key: 'H',
        shortName: 'S',
        longName: 'Rockaway Park Shuttle',
        ...MTA_SUBWAY_COLORS.S,
      };
    }
    const palette = MTA_SUBWAY_COLORS[raw] ?? {
      color: '#005EA5',
      textColor: '#FFFFFF',
    };
    return {
      key: route.id,
      shortName: raw,
      longName: route.longName || undefined,
      ...palette,
    };
  }

  if (f === 'bart') {
    const base = (route.shortName || route.longName || route.id)
      .replace(/-[NS]$/i, '')
      .trim();
    const label = base === 'Grey' ? 'OAK Connector' : `${base} Line`;
    const palette = BART_COLORS[base] ?? {
      color: '#005EA5',
      textColor: '#FFFFFF',
    };
    return {
      key: base.toLowerCase(),
      shortName: label,
      longName: 'BART',
      ...palette,
    };
  }

  if (f === 'caltrain') {
    return {
      key: 'mainline',
      shortName: 'Caltrain',
      longName: 'Mainline',
      color: '#CE2029',
      textColor: '#FFFFFF',
    };
  }

  if (f === 'vta') {
    const id = route.id.trim();
    const sn = route.shortName || route.longName || id;
    const isBlue = id === 'Blue' || /blue/i.test(sn);
    const isGreen = id === 'Green' || /green/i.test(sn);
    const color = isBlue ? '#0072CE' : isGreen ? '#00843D' : '#E87722';
    const textColor = isBlue || isGreen ? '#FFFFFF' : '#0B0D10';
    return {
      key: id.toLowerCase(),
      shortName: sn,
      longName: route.longName || undefined,
      color,
      textColor,
    };
  }

  if (f === 'muni') {
    const sn = (route.shortName || route.id).trim();
    const palette = MUNI_COLORS[sn] ?? {color: '#005EA5', textColor: '#FFFFFF'};
    return {
      key: route.id,
      shortName: sn,
      longName: route.longName ? toTitleCase(route.longName) : undefined,
      ...palette,
    };
  }

  if (f === 'cta') {
    const palette = CTA_COLORS[route.id] ?? {
      color: '#005EA5',
      textColor: '#FFFFFF',
    };
    return {
      key: route.id,
      shortName: route.longName || route.shortName || route.id,
      ...palette,
    };
  }

  if (f === 'njt-rail') {
    const ln = (route.longName || route.shortName || route.id).trim();
    const rawSn = (route.shortName || '').trim();
    const sn =
      (rawSn === 'NJCLL' ? 'NJCL' : rawSn === 'BNTNM' ? 'BNTN' : rawSn) || ln;
    const color =
      sn === 'NEC'
        ? '#CE2029'
        : sn === 'MNE' || sn === 'MNEG'
          ? '#007A3D'
          : '#005EA5';
    return {
      key: ln.toLowerCase(),
      shortName: sn,
      longName: ln !== sn ? ln : undefined,
      color,
      textColor: '#FFFFFF',
    };
  }

  if (f === 'mnr') {
    const ln = (route.longName || route.shortName || route.id).trim();
    const color = /hudson/i.test(ln)
      ? '#008330'
      : /harlem/i.test(ln)
        ? '#0039A6'
        : '#D6002E';
    return {
      key: route.id,
      shortName: ln,
      color,
      textColor: '#FFFFFF',
    };
  }

  if (f === 'lirr') {
    const ln = (route.longName || route.shortName || route.id).trim();
    const sn = ln.replace(/ Branch$/i, '').trim();
    return {
      key: route.id,
      shortName: sn,
      longName: ln !== sn ? ln : undefined,
      color: '#0039A6',
      textColor: '#FFFFFF',
    };
  }

  if (f === 'metra') {
    const sn = (route.shortName || route.id).trim();
    return {
      key: route.id,
      shortName: sn,
      longName:
        route.longName && route.longName !== sn ? route.longName : undefined,
      color: '#00539B',
      textColor: '#FFFFFF',
    };
  }

  if (f === 'path') {
    return {
      key: route.id,
      shortName: 'PATH',
      longName: route.longName || route.shortName || undefined,
      color: '#005EA5',
      textColor: '#FFFFFF',
    };
  }

  if (f === 'smart') {
    return {
      key: 'smart',
      shortName: 'SMART',
      longName: 'Main Line',
      color: '#007A3D',
      textColor: '#FFFFFF',
    };
  }

  if (f === 'amtrak') {
    const sn = (route.longName || route.shortName || route.id).trim();
    const isAcela = /acela/i.test(sn);
    return {
      key: route.id,
      shortName: sn,
      color: isAcela ? '#0B0D10' : '#005EA5',
      textColor: '#FFFFFF',
    };
  }

  const sn = (route.shortName || route.longName || route.id).trim();
  return {
    key: route.id,
    shortName: sn,
    longName:
      route.longName && route.longName !== sn ? route.longName : undefined,
    color: '#005EA5',
    textColor: '#FFFFFF',
  };
}

/**
 * Returns the deterministic display sort rank for a normalized transit service line.
 * Lower values sort first; unknown lines/feeds receive sentinel ranks (`500` for MTA Subway, `999` otherwise).
 * Keep in sync with `crates/waitgrade-core/src/service_lines.rs`.
 */
export function serviceLineSortRank(feedId: string, shortName: string): number {
  if (feedId.toLowerCase() === 'mta-subway') {
    const idx = MTA_SUBWAY_ORDER.indexOf(shortName.trim());
    return idx >= 0 ? idx : 500;
  }
  return 999;
}

/**
 * Returns the fixed interchange penalty in minutes (`4m`..`9m`) calibrated from the
 * count of distinct services stopping at a transfer hub.
 * Keep in sync with `crates/waitgrade-core/src/service_lines.rs`.
 */
export function hubTransferPenaltyMin(distinctServiceCount: number): number {
  if (distinctServiceCount <= 2) {
    return 4;
  }
  if (distinctServiceCount <= 4) {
    return 5;
  }
  if (distinctServiceCount <= 7) {
    return 7;
  }
  return 9;
}

type FeedInferenceRule = readonly [
  match: (normalizedName: string) => boolean,
  feedId: string,
];

const FEED_INFERENCE_RULES: readonly FeedInferenceRule[] = [
  [
    (s) =>
      (s.includes('mdot') ||
        s.includes('maryland') ||
        s.includes('baltimore')) &&
      s.includes('marc'),
    'marc',
  ],
  [
    (s) =>
      (s.includes('mdot') ||
        s.includes('maryland') ||
        s.includes('baltimore')) &&
      (s.includes('light rail') || s.includes('lrt')),
    'mdot-lrt',
  ],
  [
    (s) =>
      (s.includes('mdot') ||
        s.includes('maryland') ||
        s.includes('baltimore')) &&
      (s.includes('metro') || s.includes('subway')),
    'mdot-metro',
  ],
  [(s) => s.includes('mdot') || s.includes('maryland'), 'mdot-metro'],
  [(s) => s.includes('marc'), 'marc'],
  [(s) => s.includes('vre') || s.includes('virginia railway'), 'vre'],
  [(s) => s.includes('wmata'), 'wmata-rail'],
  [(s) => s.includes('mbta'), 'mbta'],
  [
    (s) =>
      s.includes('septa') && (s.includes('rail') || s.includes('regional')),
    'septa-rail',
  ],
  [(s) => s.includes('septa'), 'septa-metro'],
  [(s) => s.includes('patco'), 'patco'],
  [
    (s) =>
      (s.includes('la metro') || s.includes('lacmta')) &&
      (s.includes('brt') || s.includes('bus')),
    'lametro-brt',
  ],
  [(s) => s.includes('la metro') || s.includes('lacmta'), 'lametro-rail'],
  [(s) => s.includes('metrolink'), 'metrolink'],
  [(s) => s.includes('ttc') || s.includes('toronto transit'), 'ttc'],
  [(s) => s.includes('go transit'), 'go-transit'],
  [
    (s) => s.includes('up express') || s.includes('union pearson'),
    'up-express',
  ],
  [(s) => s.includes('sound transit'), 'sound-transit'],
  [(s) => s.includes('king county'), 'kc-metro-rapid'],
  [(s) => s.includes('community transit'), 'community-transit-swift'],
  [(s) => s.includes('washington state ferries') || s.includes('wsf'), 'wsf'],
  [(s) => s.includes('seattle') && s.includes('monorail'), 'seattle-monorail'],
  [
    (s) =>
      (s.includes('stm') || s.includes('montréal') || s.includes('montreal')) &&
      s.includes('exo'),
    'exo-trains',
  ],
  [
    (s) =>
      (s.includes('stm') || s.includes('montréal') || s.includes('montreal')) &&
      s.includes('rem'),
    'rem',
  ],
  [
    (s) =>
      s.includes('stm') || s.includes('montréal') || s.includes('montreal'),
    'stm',
  ],
  [(s) => s === 'rem' || s.includes('réseau express'), 'rem'],
  [(s) => s.includes('exo'), 'exo-trains'],
  [(s) => s.includes('south shore') || s.includes('nictd'), 'south-shore'],
  [(s) => s.includes('pace'), 'pace-pulse'],
  [
    (s) => s === 'ace' || s.startsWith('ace ') || s.includes('altamont'),
    'ace-rail',
  ],
  [
    (s) => s.includes('sf bay ferry') || s.includes('san francisco bay ferry'),
    'sf-bay-ferry',
  ],
  [(s) => s.includes('golden gate'), 'gg-ferry'],
  [(s) => s.includes('ac transit'), 'ac-transit-brt'],
  [(s) => s.includes('nyc ferry'), 'nyc-ferry'],
  [(s) => s.includes('staten island ferry'), 'si-ferry'],
  [(s) => s.includes('ny waterway'), 'ny-waterway'],
  [(s) => s.includes('roosevelt island') || s.includes('rioc'), 'rioc-tram'],
  [
    (s) => s.includes('ctrail') || s.includes('hartford line'),
    'ctrail-hartford',
  ],
  [(s) => s.includes('metro-north') || s.includes('mnr'), 'mnr'],
  [(s) => s.includes('lirr') || s.includes('long island'), 'lirr'],
  [
    (s) =>
      s.includes('nyc subway') ||
      s.includes('mta subway') ||
      s.includes('mta nyct') ||
      s.includes('new york city transit') ||
      (s.includes('mta') && s.includes('subway')) ||
      s === 'subway' ||
      s === 'mta',
    'mta-subway',
  ],
  [(s) => s.includes('bart'), 'bart'],
  [(s) => s.includes('caltrain'), 'caltrain'],
  [(s) => s.includes('vta'), 'vta'],
  [(s) => s.includes('muni'), 'muni'],
  [(s) => s.includes('cta'), 'cta'],
  [(s) => s.includes('nj transit') || s.includes('njt'), 'njt-rail'],
  [(s) => s.includes('metra'), 'metra'],
  [(s) => s.includes('path'), 'path'],
  [(s) => s.includes('smart'), 'smart'],
  [(s) => s.includes('amtrak'), 'amtrak'],
];

/**
 * Infers the canonical WaitGrade feed slug from a human-readable operator/feed display name.
 * Evaluates ordered substring/exact rules first (so compound names like MDOT MARC or STM Exo
 * resolve before generic agency fallbacks) and slugs unrecognized names to kebab-case.
 * Keep in sync with `crates/waitgrade-core/src/service_lines.rs`.
 */
export function inferFeedIdFromName(feedName: string): string {
  const s = feedName.trim().toLowerCase();
  for (const [matches, feedId] of FEED_INFERENCE_RULES) {
    if (matches(s)) {
      return feedId;
    }
  }
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
