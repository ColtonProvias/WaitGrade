import type {FeedRouteRecord} from '../core/types.js';

/** Canonical line display name and brand color tuple derived from GTFS route data. */
export interface NormalizedFeedService {
  key: string;
  shortName: string;
  longName?: string;
  color: string;
  textColor?: string;
}

/** Returns true when a service short name should render as a circular bullet. */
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

/** Normalizes GTFS route fields into canonical line display names and colors. */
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

/** Returns a deterministic display sort rank for a normalized transit service line. */
export function serviceLineSortRank(feedId: string, shortName: string): number {
  if (feedId.toLowerCase() === 'mta-subway') {
    const idx = MTA_SUBWAY_ORDER.indexOf(shortName.trim());
    return idx >= 0 ? idx : 500;
  }
  return 999;
}

/** Returns hub-size transfer penalty in minutes (`4m`..`9m`) from distinct service count at the interchange. */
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

/** Infers the canonical feed identifier from a feed's display name. */
export function inferFeedIdFromName(feedName: string): string {
  const s = feedName.trim().toLowerCase();
  if (s.includes('mdot') || s.includes('maryland')) {
    if (s.includes('marc')) {
      return 'marc';
    }
    if (s.includes('light rail') || s.includes('lrt')) {
      return 'mdot-lrt';
    }
    return 'mdot-metro';
  }
  if (s.includes('marc')) {
    return 'marc';
  }
  if (s.includes('vre') || s.includes('virginia railway')) {
    return 'vre';
  }
  if (s.includes('wmata')) {
    return 'wmata-rail';
  }
  if (s.includes('mbta')) {
    return 'mbta';
  }
  if (s.includes('septa')) {
    return s.includes('rail') || s.includes('regional')
      ? 'septa-rail'
      : 'septa-metro';
  }
  if (s.includes('patco')) {
    return 'patco';
  }
  if (s.includes('la metro') || s.includes('lacmta')) {
    return s.includes('brt') || s.includes('bus')
      ? 'lametro-brt'
      : 'lametro-rail';
  }
  if (s.includes('metrolink')) {
    return 'metrolink';
  }
  if (s.includes('ttc') || s.includes('toronto transit')) {
    return 'ttc';
  }
  if (s.includes('go transit')) {
    return 'go-transit';
  }
  if (s.includes('up express') || s.includes('union pearson')) {
    return 'up-express';
  }
  if (s.includes('sound transit')) {
    return 'sound-transit';
  }
  if (s.includes('king county')) {
    return 'kc-metro-rapid';
  }
  if (s.includes('community transit')) {
    return 'community-transit-swift';
  }
  if (s.includes('washington state ferries') || s.includes('wsf')) {
    return 'wsf';
  }
  if (s.includes('seattle') && s.includes('monorail')) {
    return 'seattle-monorail';
  }
  if (s.includes('stm') || s.includes('montréal') || s.includes('montreal')) {
    if (s.includes('exo')) {
      return 'exo-trains';
    }
    if (s.includes('rem')) {
      return 'rem';
    }
    return 'stm';
  }
  if (s === 'rem' || s.includes('réseau express')) {
    return 'rem';
  }
  if (s.includes('exo')) {
    return 'exo-trains';
  }
  if (s.includes('south shore') || s.includes('nictd')) {
    return 'south-shore';
  }
  if (s.includes('pace')) {
    return 'pace-pulse';
  }
  if (s === 'ace' || s.startsWith('ace ') || s.includes('altamont')) {
    return 'ace-rail';
  }
  if (s.includes('sf bay ferry') || s.includes('san francisco bay ferry')) {
    return 'sf-bay-ferry';
  }
  if (s.includes('golden gate')) {
    return 'gg-ferry';
  }
  if (s.includes('ac transit')) {
    return 'ac-transit-brt';
  }
  if (s.includes('nyc ferry')) {
    return 'nyc-ferry';
  }
  if (s.includes('staten island ferry')) {
    return 'si-ferry';
  }
  if (s.includes('ny waterway')) {
    return 'ny-waterway';
  }
  if (s.includes('roosevelt island') || s.includes('rioc')) {
    return 'rioc-tram';
  }
  if (s.includes('ctrail') || s.includes('hartford line')) {
    return 'ctrail-hartford';
  }
  if (s.includes('metro-north') || s.includes('mnr')) {
    return 'mnr';
  }
  if (s.includes('lirr') || s.includes('long island')) {
    return 'lirr';
  }
  if (
    s.includes('nyc subway') ||
    s.includes('mta subway') ||
    s.includes('mta nyct') ||
    s.includes('new york city transit') ||
    (s.includes('mta') && s.includes('subway')) ||
    s === 'subway' ||
    s === 'mta'
  ) {
    return 'mta-subway';
  }
  if (s.includes('bart')) {
    return 'bart';
  }
  if (s.includes('caltrain')) {
    return 'caltrain';
  }
  if (s.includes('vta')) {
    return 'vta';
  }
  if (s.includes('muni')) {
    return 'muni';
  }
  if (s.includes('cta')) {
    return 'cta';
  }
  if (s.includes('nj transit') || s.includes('njt')) {
    return 'njt-rail';
  }
  if (s.includes('metra')) {
    return 'metra';
  }
  if (s.includes('path')) {
    return 'path';
  }
  if (s.includes('smart')) {
    return 'smart';
  }
  if (s.includes('amtrak')) {
    return 'amtrak';
  }
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
