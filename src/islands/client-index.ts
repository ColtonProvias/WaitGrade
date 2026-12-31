import {
  extractPostalCodeToken,
  inferGeoRegionsForQuery,
  isPostalCodeQuery,
} from '../core/postal-codes.js';
import {expandTokenSynonyms, normalizeSearchText} from '../core/search.js';
import type {
  StationsSearchResponse,
  StationsSortMode,
} from '../core/stations-search.js';
import type {
  ClientSiteIndex,
  ClientSiteStation,
  DisplayGrade,
  GeoIndex,
  GeoPlaceEntry,
  GeoRegionPlacesFile,
  RegionId,
  RegionSearchFile,
  SiteIndex,
} from '../core/types.js';

export {inferGeoRegionsForQuery, isPostalCodeQuery};

/** Query parameters accepted by `GET /api/v1/stations`. */
export interface SearchStationsApiParams {
  readonly region?: RegionId;
  readonly q?: string;
  readonly mode?: string;
  readonly agency?: string;
  readonly sort?: StationsSortMode;
  readonly dir?: 'asc' | 'desc';
  readonly limit?: number;
  readonly offset?: number;
  readonly cursor?: string;
}

/** Station search entry passed to the trip/station lookup combobox. */
export interface LookupStationOption {
  /** Station short display code (e.g. `'EMBR'`). */
  readonly code?: string;
  /** Canonical station URL slug. */
  readonly slug: string;
  /** Full rider-facing station display name. */
  readonly name: string;
  /** Optional abbreviated station name for compact UI surfaces. */
  readonly shortName?: string;
  /** Municipality or metro city name. */
  readonly city?: string;
  /** Full formatted location label (city, state/country). */
  readonly location: string;
  /** Optional geographic region identifier for regional shard filtering. */
  readonly region?: RegionId;
  /** Feed IDs serving this station, used for cross-feed reachability filtering. */
  readonly feeds?: readonly string[];
  /** Human-readable agency/operator names serving this station. */
  readonly services?: readonly string[];
  /** Alternate slugs or legacy station codes matching this station. */
  readonly aliases?: readonly string[];
  /** Whether this station is marked as a featured flagship corridor hub. */
  readonly isFeatured?: boolean;
  /** Weekday departure volume used for relevance ranking. */
  readonly weekdayTrips?: number;
  /** Optional weekday WaitGrade summary for this station. */
  readonly wdGrade?: DisplayGrade;
  /** Optional weekend WaitGrade summary for this station. */
  readonly weGrade?: DisplayGrade;
}

const SAFE_REGION_RE = /^[a-z0-9-]+$/;

let cachedIndexPromise: Promise<ClientSiteIndex | null> | null = null;
const regionSearchCache = new Map<
  string,
  Promise<ClientSiteStation[] | null>
>();
let cachedGeoIndexPromise: Promise<GeoIndex | null> | null = null;
const geoPlacesCache = new Map<string, Promise<GeoPlaceEntry[] | null>>();

function isSafeRegionSlug(region: string): boolean {
  return (
    region.length > 0 && region.length <= 64 && SAFE_REGION_RE.test(region)
  );
}

/** Clears all in-memory client index, regional search, and geo caches (primarily for tests). */
export function resetClientSiteIndexCache(): void {
  cachedIndexPromise = null;
  regionSearchCache.clear();
  cachedGeoIndexPromise = null;
  geoPlacesCache.clear();
}

/**
 * Fetches and memoizes `/data/v1/client-index.json` once per browser session.
 * Clears the cached promise on rejection, non-OK HTTP status, or invalid payload so retries succeed.
 * Returns `null` during SSR (`window === undefined`) or when the fetch fails.
 */
export function loadClientSiteIndex(): Promise<ClientSiteIndex | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedIndexPromise) {
    const request = fetch('/data/v1/client-index.json')
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as ClientSiteIndex | null;
        if (!data || !Array.isArray(data.stations)) {
          return null;
        }
        return data;
      })
      .catch(() => null)
      .then((result) => {
        if (!result && cachedIndexPromise === request) {
          cachedIndexPromise = null;
        }
        return result;
      });
    cachedIndexPromise = request;
  }
  return cachedIndexPromise;
}

/**
 * Lazy-loads and memoizes a single regional station search shard (`/data/v1/regions/<region>.search.json`).
 * Clears that region's cached promise on rejection, HTTP error, or invalid payload so retries succeed.
 * Returns `null` during SSR, for invalid region keys, or when the fetch fails.
 */
export function loadRegionSearchStations(
  region: RegionId | string,
): Promise<ClientSiteStation[] | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  const clean = region.trim().toLowerCase();
  if (!isSafeRegionSlug(clean)) {
    return Promise.resolve(null);
  }
  const existing = regionSearchCache.get(clean);
  if (existing) {
    return existing;
  }
  const request = fetch(
    `/data/v1/regions/${encodeURIComponent(clean)}.search.json`,
  )
    .then(async (res) => {
      if (!res.ok) {
        return null;
      }
      const data = (await res.json()) as RegionSearchFile | null;
      if (!data || !Array.isArray(data.stations)) {
        return null;
      }
      return data.stations;
    })
    .catch(() => null)
    .then((result) => {
      if (!result && regionSearchCache.get(clean) === request) {
        regionSearchCache.delete(clean);
      }
      return result;
    });
  regionSearchCache.set(clean, request);
  return request;
}

/**
 * Queries the paginated Worker station search API (`GET /api/v1/stations`) for bounded results.
 * Returns `null` during SSR, on non-OK status, invalid payload, or aborted/failed fetch.
 */
export async function searchStationsApi(
  params: SearchStationsApiParams = {},
  options?: {signal?: AbortSignal},
): Promise<StationsSearchResponse | null> {
  if (typeof window === 'undefined') {
    return null;
  }
  const sp = new URLSearchParams();
  if (params.region && params.region.toLowerCase() !== 'all') {
    sp.set('region', params.region.trim().toLowerCase());
  }
  if (params.q && params.q.trim()) {
    sp.set('q', params.q.trim());
  }
  if (params.mode && params.mode.toUpperCase() !== 'ALL') {
    sp.set('mode', params.mode.trim().toUpperCase());
  }
  if (params.agency && params.agency.toLowerCase() !== 'all') {
    sp.set('agency', params.agency.trim().toLowerCase());
  }
  if (params.sort) {
    sp.set('sort', params.sort);
  }
  if (params.dir) {
    sp.set('dir', params.dir);
  }
  if (params.limit !== undefined) {
    sp.set('limit', String(params.limit));
  }
  if (params.cursor) {
    sp.set('cursor', params.cursor);
  } else if (params.offset !== undefined && params.offset > 0) {
    sp.set('offset', String(params.offset));
  }
  const qs = sp.toString();
  const url = qs ? `/api/v1/stations?${qs}` : '/api/v1/stations';
  try {
    const res = await fetch(
      url,
      options?.signal ? {signal: options.signal} : undefined,
    );
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as StationsSearchResponse | null;
    if (!data || !Array.isArray(data.stations)) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

/**
 * Lazy-loads and memoizes `/data/v1/geo/index.json` for `Near Me` and `/near` lookup.
 * Clears the cached promise on failure or invalid payload so retries succeed.
 */
export function loadGeoIndex(): Promise<GeoIndex | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedGeoIndexPromise) {
    const request = fetch('/data/v1/geo/index.json')
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as GeoIndex | null;
        if (
          !data ||
          !data.regions ||
          typeof data.regions !== 'object' ||
          !data.zip3ToRegion ||
          typeof data.zip3ToRegion !== 'object'
        ) {
          return null;
        }
        return data;
      })
      .catch(() => null)
      .then((result) => {
        if (!result && cachedGeoIndexPromise === request) {
          cachedGeoIndexPromise = null;
        }
        return result;
      });
    cachedGeoIndexPromise = request;
  }
  return cachedGeoIndexPromise;
}

/**
 * Lazy-loads and memoizes a regional gazetteer places file (`/data/v1/geo/<region>.places.json`).
 * Clears that region's cached promise on failure or invalid payload so retries succeed.
 */
export function loadGeoPlaces(
  region: RegionId | string,
): Promise<GeoPlaceEntry[] | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  const clean = region.trim().toLowerCase();
  if (!isSafeRegionSlug(clean)) {
    return Promise.resolve(null);
  }
  const existing = geoPlacesCache.get(clean);
  if (existing) {
    return existing;
  }
  const request = fetch(`/data/v1/geo/${encodeURIComponent(clean)}.places.json`)
    .then(async (res) => {
      if (!res.ok) {
        return null;
      }
      const data = (await res.json()) as GeoRegionPlacesFile | null;
      if (!data || !Array.isArray(data.places)) {
        return null;
      }
      return data.places;
    })
    .catch(() => null)
    .then((result) => {
      if (!result && geoPlacesCache.get(clean) === request) {
        geoPlacesCache.delete(clean);
      }
      return result;
    });
  geoPlacesCache.set(clean, request);
  return request;
}

/**
 * Quantizes latitude or longitude to 3 decimal places (~110 m grid), normalizing `-0` to `0`.
 */
export function quantizeCoord(value: number): number {
  const q = Math.round(value * 1000) / 1000;
  return Object.is(q, -0) ? 0 : q;
}

/**
 * Snaps a straight-line search radius in meters to `[400, 3200]` in 100 m steps (default `800`).
 */
export function snapNearRadiusM(rawRadiusM: number | null | undefined): number {
  if (
    rawRadiusM === null ||
    rawRadiusM === undefined ||
    !Number.isFinite(rawRadiusM)
  ) {
    return 800;
  }
  const clamped = Math.max(400, Math.min(3200, rawRadiusM));
  return Math.round(clamped / 100) * 100;
}

const PLACE_KIND_PRIORITY: Readonly<Record<GeoPlaceEntry['kind'], number>> = {
  zip: 8,
  fsa: 8,
  postal: 8,
  city: 7,
  neighborhood: 6,
  landmark: 5,
};

const STREET_SUFFIX_RE =
  /\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|ter|terrace|cir|circle|hwy|highway|alley|aly|sq|square)\b/i;

/**
 * Returns `true` when `query` resembles a street address (house number + street name),
 * such as `"123 Valencia St"` or `"1440 Broadway"`, rather than a postal code, city, or neighborhood.
 */
export function looksLikeStreetAddress(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || isPostalCodeQuery(trimmed)) {
    return false;
  }
  const leadMatch = /^(\d{1,6})\s+([A-Za-z0-9'.-].*)$/.exec(trimmed);
  if (!leadMatch) {
    return false;
  }
  const digits = leadMatch[1];
  const rest = leadMatch[2];
  if (STREET_SUFFIX_RE.test(rest)) {
    return true;
  }
  return digits.length <= 4 && /[A-Za-z]{2,}/.test(rest);
}

/**
 * Formats a clean human-readable category badge for a gazetteer place without exposing raw slugs.
 */
export function formatPlaceOptionKind(place: GeoPlaceEntry): string {
  if (place.kind === 'zip') {
    return place.label.startsWith(place.key) ? 'ZIP code' : `ZIP ${place.key}`;
  }
  if (place.kind === 'fsa') {
    return place.label.startsWith(place.key)
      ? 'Postal area'
      : `Postal ${place.key}`;
  }
  if (place.kind === 'postal') {
    return place.label.startsWith(place.key)
      ? 'Postal code'
      : `Postal ${place.key}`;
  }
  if (place.kind === 'city') {
    return 'City';
  }
  if (place.kind === 'landmark') {
    return 'Landmark';
  }
  return 'Neighborhood';
}

function placeMatchesAllTokens(
  tokens: readonly string[][],
  fieldWords: readonly string[],
  fieldNorm: string,
): boolean {
  if (!fieldNorm || tokens.length === 0) {
    return false;
  }
  return tokens.every((variants) =>
    variants.some((variant, idx) => {
      if (variant.includes(' ')) {
        return ` ${fieldNorm} `.includes(` ${variant} `);
      }
      if (idx === 0) {
        return fieldWords.some((word) => word.startsWith(variant));
      }
      return fieldWords.some((word) => word === variant);
    }),
  );
}

/**
 * Normalizes an optional place population to a finite non-negative number (`0` for missing, non-positive, or non-finite values).
 */
export function normalizePlacePopulation(population?: number): number {
  return population !== undefined &&
    Number.isFinite(population) &&
    population > 0
    ? population
    : 0;
}

/**
 * Returns a bounded `[0, 0.99]` log-scale population tie-breaker bonus for gazetteer ranking.
 * Non-finite, missing, or non-positive populations return `0`.
 */
export function computePlacePopulationBonus(population?: number): number {
  const normalized = normalizePlacePopulation(population);
  if (normalized === 0) {
    return 0;
  }
  return Math.min(0.99, Math.log10(normalized + 1) / 10);
}

/**
 * Scores a gazetteer place entry against a rider's postal code, neighborhood, or landmark query,
 * prioritizing exact/primary matches, covered metros over national fallback, and `preferredRegion`.
 * Returns `0` when the query does not match.
 */
export function scoreGeoPlaceMatch(
  place: GeoPlaceEntry,
  query: string,
  preferredRegion?: RegionId,
): number {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) {
    return 0;
  }
  const metroBonus = place.region !== 'national' ? 40 : 0;
  const regionBonus =
    preferredRegion && place.region === preferredRegion ? 60 : 0;
  const kindBonus = PLACE_KIND_PRIORITY[place.kind] ?? 1;
  // Capped at 0.99 so population never overrides 1-pt kind priority or 10+-pt match tiers.
  const popBonus = computePlacePopulationBonus(place.population);
  const tieBonus = metroBonus + regionBonus + kindBonus + popBonus;

  const keyNorm = normalizeSearchText(place.key);
  const labelNorm = normalizeSearchText(place.label);
  const primaryLabelNorm = normalizeSearchText(
    place.label.split(/[,·]/)[0] ?? '',
  );
  const aliasNorms = (place.aliases ?? [])
    .map((a) => normalizeSearchText(a))
    .filter(Boolean);

  const codeToken = extractPostalCodeToken(query);

  if (keyNorm === qNorm || (codeToken && keyNorm === codeToken)) {
    return 1000 + tieBonus;
  }
  if (labelNorm === qNorm) {
    return 990 + tieBonus;
  }
  if (primaryLabelNorm && primaryLabelNorm === qNorm) {
    return 975 + tieBonus;
  }
  if (aliasNorms.some((a) => a === qNorm)) {
    return 940 + tieBonus;
  }
  if (primaryLabelNorm && primaryLabelNorm.startsWith(qNorm)) {
    return 880 + tieBonus;
  }
  if (keyNorm.startsWith(qNorm) || labelNorm.startsWith(qNorm)) {
    return 860 + tieBonus;
  }
  if (aliasNorms.some((a) => a.startsWith(qNorm))) {
    return 800 + tieBonus;
  }

  const combinedNorm = [keyNorm, labelNorm, ...aliasNorms]
    .filter(Boolean)
    .join(' ');
  const combinedWords = combinedNorm ? combinedNorm.split(' ') : [];
  const expanded = qNorm
    .split(' ')
    .filter(Boolean)
    .map((tok) => expandTokenSynonyms(tok));
  if (placeMatchesAllTokens(expanded, combinedWords, combinedNorm)) {
    return 650 + tieBonus;
  }

  if (
    labelNorm.includes(qNorm) ||
    keyNorm.includes(qNorm) ||
    aliasNorms.some((a) => a.includes(qNorm))
  ) {
    return 350 + tieBonus;
  }

  return 0;
}

/**
 * Selects the highest-scoring {@link GeoPlaceEntry} matching `query`, or `null` if none match.
 */
export function resolveBestGeoPlace(
  places: readonly GeoPlaceEntry[],
  query: string,
  preferredRegion?: RegionId,
): GeoPlaceEntry | null {
  let best: GeoPlaceEntry | null = null;
  let bestScore = 0;
  for (const place of places) {
    const score = scoreGeoPlaceMatch(place, query, preferredRegion);
    if (score > bestScore) {
      best = place;
      bestScore = score;
      continue;
    }
    if (score > 0 && score === bestScore && best) {
      const placeIsMetro = place.region !== 'national';
      const bestIsMetro = best.region !== 'national';
      const placePop = normalizePlacePopulation(place.population);
      const bestPop = normalizePlacePopulation(best.population);
      if (
        (placeIsMetro && !bestIsMetro) ||
        (placeIsMetro === bestIsMetro &&
          (placePop > bestPop ||
            (placePop === bestPop &&
              place.label.localeCompare(best.label) < 0)))
      ) {
        best = place;
      }
    }
  }
  return best;
}

/**
 * Merges incoming station records with an existing lookup pool by `slug`,
 * letting incoming records enrich existing stations while preserving fallback seeds.
 */
export function mergeLookupStations(
  base: readonly LookupStationOption[],
  incoming: readonly ClientSiteStation[],
): LookupStationOption[] {
  const bySlug = new Map<string, LookupStationOption>();
  for (const st of base) {
    bySlug.set(st.slug, st);
  }
  for (const st of incoming) {
    bySlug.set(st.slug, st);
  }
  return Array.from(bySlug.values());
}

/**
 * Projects a full `SiteIndex['stations'][number]` or {@link ClientSiteStation} record into the
 * minimal serializable {@link LookupStationOption} subset expected by `TripLookup` and `TripTierView` islands.
 */
export function toLookupStationOption(
  station: ClientSiteStation | SiteIndex['stations'][number],
): LookupStationOption {
  return {
    code: station.code,
    slug: station.slug,
    name: station.name,
    city: station.city,
    location: station.location,
    ...(station.region !== undefined ? {region: station.region} : {}),
    feeds: station.feeds,
    services: station.services,
    aliases: station.aliases,
    ...(station.isFeatured !== undefined
      ? {isFeatured: station.isFeatured}
      : {}),
    ...(station.weekdayTrips !== undefined
      ? {weekdayTrips: station.weekdayTrips}
      : {}),
    ...(station.wdGrade !== undefined ? {wdGrade: station.wdGrade} : {}),
    ...(station.weGrade !== undefined ? {weGrade: station.weGrade} : {}),
  };
}
