/** Minimal station fields used for rider-friendly search scoring. */
export interface SearchableStation {
  code?: string;
  slug: string;
  name: string;
  shortName?: string;
  city?: string;
  location?: string;
  subtitle?: string;
  aliases?: readonly string[];
  services?: readonly string[];
  isFeatured?: boolean;
  weekdayTrips?: number;
}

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
  airport: ['intl', 'international', 'sfo', 'ord', 'mdw', 'ewr', 'jfk', 'oak'],
  ord: ['ohare', 'o hare', 'airport'],
  ohare: ['o hare', 'ord'],
  sfo: ['san francisco', 'airport'],
  sf: ['san francisco'],
  ny: ['new york', 'nyc'],
  nyc: ['new york', 'ny'],
  dc: ['washington'],
  washington: ['dc'],
  philly: ['philadelphia'],
  philadelphia: ['philly'],
  chi: ['chicago'],
  chicago: ['chi'],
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
    .replace(/[^a-z0-9]+/g, ' ')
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

function tokenMatchesField(
  variants: readonly string[],
  fieldNorm: string,
  fieldWords: readonly string[],
): boolean {
  if (!fieldNorm) {
    return false;
  }
  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    if (variant.includes(' ')) {
      if (` ${fieldNorm} `.includes(` ${variant} `)) {
        return true;
      }
    } else if (i === 0) {
      if (fieldWords.some((word) => word.startsWith(variant))) {
        return true;
      }
    } else if (fieldWords.some((word) => word === variant)) {
      return true;
    }
  }
  return false;
}

function splitWords(normText: string): string[] {
  return normText ? normText.split(' ') : [];
}

function computeTiebreaker(station: SearchableStation): number {
  const featured = station.isFeatured ? 8 : 0;
  const trips = Math.min(Math.max(station.weekdayTrips ?? 0, 0), 5000) / 1000;
  return featured + trips;
}

/**
 * Scores a station against a rider's search query using ranked relevance tiers:
 * exact/alias match > name or word prefix > station code prefix > tokenized
 * synonym AND-match > substring match, with featured/ridership tiebreakers.
 * Returns `0` when the query is empty or does not match.
 */
export function scoreStationSearch(
  station: SearchableStation,
  query: string,
): number {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) {
    return 0;
  }

  const nameNorm = normalizeSearchText(station.name);
  const shortNorm = station.shortName
    ? normalizeSearchText(station.shortName)
    : '';
  const codeNorm = station.code ? normalizeSearchText(station.code) : '';
  const slugNorm = normalizeSearchText(station.slug);
  const cityNorm = station.city ? normalizeSearchText(station.city) : '';
  const locationNorm = station.location
    ? normalizeSearchText(station.location)
    : '';
  const subtitleNorm = station.subtitle
    ? normalizeSearchText(station.subtitle)
    : '';
  const aliasNorms = (station.aliases ?? [])
    .map((alias) => normalizeSearchText(alias))
    .filter((a) => a.length > 0);
  if (shortNorm && !aliasNorms.includes(shortNorm)) {
    aliasNorms.push(shortNorm);
  }
  const servicesNorm = (station.services ?? [])
    .map((svc) => normalizeSearchText(svc))
    .filter((s) => s.length > 0)
    .join(' ');

  const tie = computeTiebreaker(station);

  if (nameNorm === qNorm) {
    return 1000 + tie;
  }
  if ((codeNorm && codeNorm === qNorm) || slugNorm === qNorm) {
    return 960 + tie;
  }
  if (aliasNorms.some((alias) => alias === qNorm)) {
    return 950 + tie;
  }
  if (nameNorm.startsWith(qNorm)) {
    return 860 + tie;
  }

  const nameWords = splitWords(nameNorm);
  if (
    ` ${nameNorm}`.includes(` ${qNorm}`) ||
    nameWords.some((word) => word.startsWith(qNorm))
  ) {
    return 780 + tie;
  }

  if (
    aliasNorms.some((alias) => {
      if (alias.startsWith(qNorm) || ` ${alias}`.includes(` ${qNorm}`)) {
        return true;
      }
      return splitWords(alias).some((word) => word.startsWith(qNorm));
    })
  ) {
    return 720 + tie;
  }

  const codeParts = (station.code ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 0);
  if (
    (codeNorm && codeNorm.startsWith(qNorm)) ||
    codeParts.some((part) => part.startsWith(qNorm))
  ) {
    return 660 + tie;
  }

  const queryTokens = splitWords(qNorm);
  const expandedTokens = queryTokens.map((tok) => expandTokenSynonyms(tok));
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(variants, nameNorm, nameWords),
    )
  ) {
    const phraseBonus = nameNorm.includes(qNorm) ? 30 : 0;
    return 600 + phraseBonus + tie;
  }

  const nameAndAliases = [nameNorm, ...aliasNorms].filter(Boolean).join(' ');
  const nameAndAliasWords = splitWords(nameAndAliases);
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(variants, nameAndAliases, nameAndAliasWords),
    )
  ) {
    return 550 + tie;
  }

  const fullText = [
    nameNorm,
    ...aliasNorms,
    cityNorm,
    locationNorm,
    subtitleNorm,
    codeNorm,
    slugNorm,
    servicesNorm,
  ]
    .filter(Boolean)
    .join(' ');
  const fullWords = splitWords(fullText);
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(variants, fullText, fullWords),
    )
  ) {
    return 480 + tie;
  }

  if (nameNorm.includes(qNorm)) {
    return 400 + tie;
  }
  if (aliasNorms.some((alias) => alias.includes(qNorm))) {
    return 360 + tie;
  }
  if ((codeNorm && codeNorm.includes(qNorm)) || slugNorm.includes(qNorm)) {
    return 310 + tie;
  }
  if (
    cityNorm.includes(qNorm) ||
    locationNorm.includes(qNorm) ||
    subtitleNorm.includes(qNorm) ||
    servicesNorm.includes(qNorm)
  ) {
    return 260 + tie;
  }

  return 0;
}

/**
 * Runs a breadth-first search up to `maxHops` (default `4`) over `feedGraph` starting
 * from `startFeeds`. Returned feed IDs are normalized to lowercase and always include
 * `startFeeds`; returns an empty set when `startFeeds` is empty or undefined.
 */
export function computeReachableFeeds(
  startFeeds: readonly string[] | undefined,
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxHops = 4,
): Set<string> {
  const visited = new Set<string>(
    (startFeeds ?? []).map((f) => f.toLowerCase()),
  );
  if (!feedGraph || visited.size === 0) {
    return visited;
  }
  const normalizedGraph = new Map<string, readonly string[]>();
  for (const [k, v] of Object.entries(feedGraph)) {
    normalizedGraph.set(k.toLowerCase(), v);
  }
  let frontier = Array.from(visited);
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const feedId of frontier) {
      const neighbors =
        feedGraph[feedId] ?? normalizedGraph.get(feedId.toLowerCase()) ?? [];
      for (const neighbor of neighbors) {
        const key = neighbor.toLowerCase();
        if (!visited.has(key)) {
          visited.add(key);
          next.push(key);
        }
      }
    }
    frontier = next;
  }
  return visited;
}
