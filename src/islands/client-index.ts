import {expandTokenSynonyms, normalizeSearchText} from '../core/search.js';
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
let cachedAllRegionsPromise: Promise<ClientSiteStation[] | null> | null = null;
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
  cachedAllRegionsPromise = null;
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
 * Lazy-loads and merges every regional search shard listed in `client-index.json`.
 * Clears the aggregate cache if any shard fails so retries only re-fetch failed shards.
 * Returns `null` during SSR or if the bootstrap index or any shard fails to load.
 */
export function loadAllRegionSearchStations(): Promise<
  ClientSiteStation[] | null
> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedAllRegionsPromise) {
    const request = loadClientSiteIndex()
      .then(async (index) => {
        if (!index) {
          return null;
        }
        const regionKeys = Object.keys(index.regions ?? {});
        if (regionKeys.length === 0) {
          return [...index.stations];
        }
        const shardLists = await Promise.all(
          regionKeys.map((reg) => loadRegionSearchStations(reg)),
        );
        if (shardLists.some((list) => list === null)) {
          return null;
        }
        const bySlug = new Map<string, ClientSiteStation>();
        for (const list of shardLists) {
          if (!list) {
            continue;
          }
          for (const st of list) {
            bySlug.set(st.slug, st);
          }
        }
        for (const st of index.stations) {
          if (!bySlug.has(st.slug)) {
            bySlug.set(st.slug, st);
          }
        }
        return Array.from(bySlug.values());
      })
      .catch(() => null)
      .then((result) => {
        if (!result && cachedAllRegionsPromise === request) {
          cachedAllRegionsPromise = null;
        }
        return result;
      });
    cachedAllRegionsPromise = request;
  }
  return cachedAllRegionsPromise;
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

/**
 * Infers candidate region IDs to fetch `<region>.places.json` for a user's location query
 * using `zip3ToRegion` and `fsa1ToRegions`, falling back to all indexed metro regions.
 */
export function inferGeoRegionsForQuery(
  query: string,
  geoIndex: GeoIndex,
): RegionId[] {
  const trimmed = query.trim();
  const allRegions = Object.keys(geoIndex.regions) as RegionId[];
  if (!trimmed) {
    return allRegions;
  }

  const zipMatch = /\b(\d{5})\b/.exec(trimmed) ?? /^\s*(\d{3})/.exec(trimmed);
  if (zipMatch) {
    const zip3 = zipMatch[1].slice(0, 3);
    const hit = geoIndex.zip3ToRegion[zip3];
    return hit ? [hit] : [];
  }

  const fsaMatch =
    /\b([A-Za-z]\d[A-Za-z])\b/.exec(trimmed) ??
    /^\s*([A-Za-z])\d/.exec(trimmed);
  if (fsaMatch) {
    const fsa1 = fsaMatch[1].charAt(0).toUpperCase();
    const hits = geoIndex.fsa1ToRegions?.[fsa1];
    return hits && hits.length > 0 ? [...hits] : [];
  }

  return allRegions;
}

const PLACE_KIND_PRIORITY: Readonly<Record<GeoPlaceEntry['kind'], number>> = {
  zip: 8,
  fsa: 8,
  city: 7,
  neighborhood: 6,
  landmark: 5,
};

const STREET_SUFFIX_RE =
  /\b(?:st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|ter|terrace|cir|circle|hwy|highway|alley|aly|sq|square)\b/i;

const US_ZIP_RE = /^\d{5}(?:-\d{4})?$/;
const CA_POSTAL_RE = /^[A-Za-z]\d[A-Za-z](?:\s?\d[A-Za-z]\d)?$/;

/**
 * Returns `true` when `query` resembles a street address (house number + street name),
 * such as `"123 Valencia St"` or `"1440 Broadway"`, rather than a ZIP, city, or neighborhood.
 */
export function looksLikeStreetAddress(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) {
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
 * Returns `true` when `query` is a standalone US 5-digit ZIP or Canadian postal code/FSA.
 */
export function isPostalCodeQuery(query: string): boolean {
  const trimmed = query.trim();
  return US_ZIP_RE.test(trimmed) || CA_POSTAL_RE.test(trimmed);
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
 * Scores a gazetteer place entry against a rider's ZIP, FSA, neighborhood, or landmark query,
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
  const tieBonus = metroBonus + regionBonus + kindBonus;

  const keyNorm = normalizeSearchText(place.key);
  const labelNorm = normalizeSearchText(place.label);
  const primaryLabelNorm = normalizeSearchText(
    place.label.split(/[,·]/)[0] ?? '',
  );
  const aliasNorms = (place.aliases ?? [])
    .map((a) => normalizeSearchText(a))
    .filter(Boolean);

  const zipExtract = /\b(\d{5})\b/.exec(query);
  const fsaExtract = /\b([A-Za-z]\d[A-Za-z])\b/.exec(query);
  const codeToken =
    zipExtract?.[1] ??
    (fsaExtract ? normalizeSearchText(fsaExtract[1]) : undefined);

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
    if (
      score > bestScore ||
      (score > 0 &&
        score === bestScore &&
        best &&
        ((place.region !== 'national' && best.region === 'national') ||
          (place.region === best.region &&
            place.label.localeCompare(best.label) < 0)))
    ) {
      best = place;
      bestScore = score;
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
