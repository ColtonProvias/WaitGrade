import {expandTokenSynonyms, normalizeSearchText} from './search-tokens.js';

export {expandTokenSynonyms, normalizeSearchText} from './search-tokens.js';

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
/** Pre-normalized and synonym-expanded representation of a rider search query. */
export interface CompiledStationQuery {
  qNorm: string;
  spaceQNorm: string;
  expandedTokens: ReadonlyArray<readonly string[]>;
}

/** Pre-normalized station search fields computed once per station snapshot entry. */
export interface NormalizedStationSearchFields {
  nameNorm: string;
  spaceNameNorm: string;
  nameWords: readonly string[];
  codeNorm: string;
  codeParts: readonly string[];
  slugNorm: string;
  aliasNorms: readonly string[];
  aliasWords: ReadonlyArray<readonly string[]>;
  nameAndAliases: string;
  nameAndAliasWords: readonly string[];
  cityNorm: string;
  locationNorm: string;
  subtitleNorm: string;
  servicesNorm: string;
  fullText: string;
  fullWords: readonly string[];
  tie: number;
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

/** Compiles a rider search query once for reuse across a station pool. Returns `null` when empty. */
export function compileStationQuery(
  query: string,
): CompiledStationQuery | null {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) {
    return null;
  }
  const expandedTokens = splitWords(qNorm).map((tok) =>
    expandTokenSynonyms(tok),
  );
  return {qNorm, spaceQNorm: ` ${qNorm}`, expandedTokens};
}

/** Pre-normalizes all searchable station text fields once for repeated query scoring. */
export function normalizeStationSearchFields(
  station: SearchableStation,
): NormalizedStationSearchFields {
  const nameNorm = normalizeSearchText(station.name);
  const shortNorm = station.shortName
    ? normalizeSearchText(station.shortName)
    : '';
  const codeNorm = station.code ? normalizeSearchText(station.code) : '';
  const codeParts = (station.code ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 0);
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
  const aliasWords = aliasNorms.map(splitWords);
  const servicesNorm = (station.services ?? [])
    .map((svc) => normalizeSearchText(svc))
    .filter((s) => s.length > 0)
    .join(' ');
  const nameWords = splitWords(nameNorm);
  const nameAndAliases = [nameNorm, ...aliasNorms].filter(Boolean).join(' ');
  const nameAndAliasWords = splitWords(nameAndAliases);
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
  return {
    nameNorm,
    spaceNameNorm: ` ${nameNorm}`,
    nameWords,
    codeNorm,
    codeParts,
    slugNorm,
    aliasNorms,
    aliasWords,
    nameAndAliases,
    nameAndAliasWords,
    cityNorm,
    locationNorm,
    subtitleNorm,
    servicesNorm,
    fullText,
    fullWords: splitWords(fullText),
    tie: computeTiebreaker(station),
  };
}

/** Scores pre-normalized station fields against a compiled query with identical ranking tiers. */
export function scoreCompiledStationSearch(
  fields: NormalizedStationSearchFields,
  compiled: CompiledStationQuery,
): number {
  const {qNorm, spaceQNorm, expandedTokens} = compiled;
  const {tie} = fields;

  if (fields.nameNorm === qNorm) {
    return 1000 + tie;
  }
  if (
    (fields.codeNorm && fields.codeNorm === qNorm) ||
    fields.slugNorm === qNorm
  ) {
    return 960 + tie;
  }
  if (fields.aliasNorms.some((alias) => alias === qNorm)) {
    return 950 + tie;
  }
  if (fields.nameNorm.startsWith(qNorm)) {
    return 860 + tie;
  }
  if (
    fields.spaceNameNorm.includes(spaceQNorm) ||
    fields.nameWords.some((word) => word.startsWith(qNorm))
  ) {
    return 780 + tie;
  }
  for (let i = 0; i < fields.aliasNorms.length; i++) {
    const alias = fields.aliasNorms[i];
    if (
      alias.startsWith(qNorm) ||
      ` ${alias}`.includes(spaceQNorm) ||
      fields.aliasWords[i].some((word) => word.startsWith(qNorm))
    ) {
      return 720 + tie;
    }
  }
  if (
    (fields.codeNorm && fields.codeNorm.startsWith(qNorm)) ||
    fields.codeParts.some((part) => part.startsWith(qNorm))
  ) {
    return 660 + tie;
  }
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(variants, fields.nameNorm, fields.nameWords),
    )
  ) {
    const phraseBonus = fields.nameNorm.includes(qNorm) ? 30 : 0;
    return 600 + phraseBonus + tie;
  }
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(
        variants,
        fields.nameAndAliases,
        fields.nameAndAliasWords,
      ),
    )
  ) {
    return 550 + tie;
  }
  if (
    expandedTokens.length > 0 &&
    expandedTokens.every((variants) =>
      tokenMatchesField(variants, fields.fullText, fields.fullWords),
    )
  ) {
    return 480 + tie;
  }
  if (fields.nameNorm.includes(qNorm)) {
    return 400 + tie;
  }
  if (fields.aliasNorms.some((alias) => alias.includes(qNorm))) {
    return 360 + tie;
  }
  if (
    (fields.codeNorm && fields.codeNorm.includes(qNorm)) ||
    fields.slugNorm.includes(qNorm)
  ) {
    return 310 + tie;
  }
  if (
    fields.cityNorm.includes(qNorm) ||
    fields.locationNorm.includes(qNorm) ||
    fields.subtitleNorm.includes(qNorm) ||
    fields.servicesNorm.includes(qNorm)
  ) {
    return 260 + tie;
  }
  return 0;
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
  const compiled = compileStationQuery(query);
  if (!compiled) {
    return 0;
  }
  return scoreCompiledStationSearch(
    normalizeStationSearchFields(station),
    compiled,
  );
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

/**
 * Resolves a normalized query `qNorm` to a single station only when unambiguous.
 * Unique exact station codes or slugs resolve immediately; exact names/aliases return
 * `null` when multiple stations match OR when stations in other cities/metros match
 * all query tokens (`score >= 480`), prompting the rider to select from the dropdown.
 */
export function findUnambiguousStationMatch<T extends SearchableStation>(
  pool: readonly T[],
  qNorm: string,
): T | null {
  if (!qNorm) {
    return null;
  }

  const idMatches = pool.filter(
    (s) =>
      normalizeSearchText(s.code ?? '') === qNorm ||
      normalizeSearchText(s.slug) === qNorm,
  );
  if (idMatches.length === 1) {
    return idMatches[0];
  }
  if (idMatches.length > 1) {
    return null;
  }

  const exactMatches = pool.filter(
    (s) =>
      normalizeSearchText(s.name) === qNorm ||
      (s.shortName ? normalizeSearchText(s.shortName) === qNorm : false) ||
      Boolean(s.aliases?.some((a) => normalizeSearchText(a) === qNorm)),
  );
  if (exactMatches.length !== 1) {
    return null;
  }

  const candidate = exactMatches[0];
  const candidatePlace = normalizeSearchText(
    candidate.city ?? candidate.location ?? '',
  );
  const crossMetroCompete = pool.some((other) => {
    if (other.slug === candidate.slug) {
      return false;
    }
    const otherPlace = normalizeSearchText(other.city ?? other.location ?? '');
    if (candidatePlace && otherPlace && otherPlace === candidatePlace) {
      return false;
    }
    return scoreStationSearch(other, qNorm) >= 480;
  });

  return crossMetroCompete ? null : candidate;
}
