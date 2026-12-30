const TOKEN_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  n: ['north'],
  north: ['n'],
  s: ['south'],
  south: ['s'],
  e: ['east'],
  east: ['e'],
  w: ['west'],
  west: ['w'],
  st: ['street', 'saint'],
  street: ['st'],
  saint: ['st'],
  sq: ['square'],
  square: ['sq'],
  ave: ['avenue'],
  avenue: ['ave'],
  blvd: ['boulevard'],
  boulevard: ['blvd'],
  dr: ['drive'],
  drive: ['dr'],
  rd: ['road'],
  road: ['rd'],
  pkwy: ['parkway'],
  parkway: ['pkwy'],
  plz: ['plaza'],
  plaza: ['plz'],
  ctr: ['center', 'centre'],
  center: ['ctr', 'centre'],
  centre: ['ctr', 'center'],
  sta: ['station'],
  stn: ['station'],
  station: ['sta', 'stn', 'hall'],
  hall: ['station'],
  hwy: ['highway'],
  highway: ['hwy'],
  jct: ['junction'],
  junction: ['jct'],
  mt: ['mount'],
  mount: ['mt'],
  ft: ['fort'],
  fort: ['ft'],
  intl: ['international'],
  international: ['intl'],
  airport: [
    'intl',
    'international',
    'sfo',
    'ord',
    'mdw',
    'ewr',
    'jfk',
    'oak',
    'lax',
    'yyz',
    'dca',
    'iad',
    'bwi',
    'phl',
    'yul',
    'seatac',
    'pdx',
    'den',
    'msp',
    'atl',
    'san',
    'yvr',
    'yow',
  ],
  ord: ['ohare', 'o hare', 'airport'],
  ohare: ['o hare', 'ord'],
  mdw: ['midway', 'airport'],
  midway: ['mdw', 'airport'],
  sfo: ['san francisco', 'airport'],
  sf: ['san francisco'],
  oak: ['oakland', 'airport'],
  oakland: ['oak'],
  sjc: ['san jose'],
  ny: ['new york', 'nyc'],
  nyc: ['new york', 'ny'],
  ewr: ['newark', 'airport'],
  jfk: ['kennedy', 'airport'],
  dc: ['washington', 'dca', 'iad'],
  washington: ['dc', 'dca', 'iad'],
  dca: ['reagan', 'national', 'washington', 'dc', 'airport'],
  reagan: ['dca', 'airport'],
  iad: ['dulles', 'washington', 'dc', 'airport'],
  dulles: ['iad', 'airport'],
  baltimore: ['bwi'],
  bwi: ['baltimore', 'airport'],
  philly: ['philadelphia', 'phl'],
  philadelphia: ['philly', 'phl'],
  phl: ['philadelphia', 'philly', 'airport'],
  chi: ['chicago'],
  chicago: ['chi'],
  la: ['los angeles', 'lax'],
  los: ['la'],
  angeles: ['la'],
  lax: ['los angeles', 'la', 'airport'],
  bos: ['boston'],
  boston: ['bos'],
  logan: ['bos', 'boston', 'airport'],
  sea: ['seattle', 'seatac'],
  seattle: ['sea', 'seatac'],
  seatac: ['seattle', 'sea', 'airport'],
  tor: ['toronto', 'yyz'],
  toronto: ['tor', 'yyz'],
  yyz: ['pearson', 'toronto', 'airport'],
  pearson: ['yyz', 'toronto', 'airport'],
  mtl: ['montreal', 'yul'],
  montreal: ['mtl', 'yul'],
  yul: ['montreal', 'mtl', 'trudeau', 'airport'],
  trudeau: ['yul', 'montreal', 'airport'],
  pdx: ['portland', 'airport'],
  portland: ['pdx'],
  den: ['denver', 'dia', 'airport'],
  denver: ['den'],
  msp: ['minneapolis', 'saint paul', 'st paul', 'airport'],
  minneapolis: ['msp', 'twin cities'],
  atl: ['atlanta', 'hartsfield', 'airport'],
  atlanta: ['atl'],
  san: ['san diego', 'airport'],
  yvr: ['vancouver', 'airport'],
  vancouver: ['yvr'],
  yow: ['ottawa', 'airport'],
  ottawa: ['yow'],
  '1st': ['first', '1'],
  first: ['1st', '1'],
  '2nd': ['second', '2'],
  second: ['2nd', '2'],
  '3rd': ['third', '3'],
  third: ['3rd', '3'],
  '4th': ['fourth', '4'],
  fourth: ['4th', '4'],
};

/**
 * Normalizes station or query text for accent-, apostrophe-, punctuation-, and
 * ampersand-insensitive search (`"O'Hare"` -> `"ohare"`, `"4th & King"` -> `"4th and king"`).
 * Collapses repeated whitespace and returns `""` when no alphanumeric tokens remain.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function ordinalVariants(token: string): string[] {
  const numOnly = /^(\d+)$/.exec(token);
  if (numOnly) {
    const n = Number(numOnly[1]);
    const mod100 = n % 100;
    const mod10 = n % 10;
    let suffix = 'th';
    if (mod100 < 11 || mod100 > 13) {
      if (mod10 === 1) {
        suffix = 'st';
      } else if (mod10 === 2) {
        suffix = 'nd';
      } else if (mod10 === 3) {
        suffix = 'rd';
      }
    }
    return [`${numOnly[1]}${suffix}`];
  }
  const withSuffix = /^(\d+)(st|nd|rd|th)$/.exec(token);
  if (withSuffix) {
    return [withSuffix[1]];
  }
  return [];
}

/**
 * Expands a single query token into equivalent transit abbreviations, city nicknames,
 * and ordinal variants. Returns `[]` if `token` normalizes to empty; otherwise the
 * normalized input token is always element `0` (eligible for prefix matching by callers).
 */
export function expandTokenSynonyms(token: string): string[] {
  const norm = normalizeSearchText(token);
  if (!norm) {
    return [];
  }
  const seen = new Set<string>([norm]);
  const mapped = TOKEN_SYNONYMS[norm];
  if (mapped) {
    for (const item of mapped) {
      seen.add(item);
    }
  }
  for (const ord of ordinalVariants(norm)) {
    seen.add(ord);
    const ordMapped = TOKEN_SYNONYMS[ord];
    if (ordMapped) {
      for (const item of ordMapped) {
        seen.add(item);
      }
    }
  }
  return Array.from(seen);
}
