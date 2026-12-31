import {
  findUnambiguousStationMatch,
  normalizeSearchText,
  scoreStationSearch,
} from '../core/search.js';
import type {DisplayGrade, GeoPlaceEntry, RegionId} from '../core/types.js';
import {
  type LookupStationOption,
  normalizePlacePopulation,
  quantizeCoord,
  scoreGeoPlaceMatch,
} from './client-index.js';

/** Pre-built origin/destination corridor link used to prioritize featured trip pairs. */
export interface LookupTripPair {
  readonly originSlug: string;
  readonly destSlug: string;
  readonly originName?: string;
  readonly destName?: string;
  readonly wdGrade?: DisplayGrade;
  readonly weGrade?: DisplayGrade;
  readonly region?: RegionId;
}

/** Discriminated option union rendered by the unified `Station or place` combobox. */
export type UnifiedLookupOption =
  | {readonly kind: 'station'; readonly station: LookupStationOption}
  | {readonly kind: 'place'; readonly place: GeoPlaceEntry};

/** Returns a stable React/Preact key for a unified station-or-place option. */
export function getUnifiedOptionKey(opt: UnifiedLookupOption): string {
  if (opt.kind === 'station') {
    return `st:${opt.station.slug}`;
  }
  const p = opt.place;
  return `pl:${p.region}:${p.kind}:${p.key}:${p.label}`;
}

/** Formats a hyphenated feed identifier into a title-cased display name. */
export function formatFallbackFeedName(feedId: string): string {
  return feedId
    .split('-')
    .filter(Boolean)
    .map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1))
    .join(' ');
}

/** Formats a concise agency/service summary label for a station combobox row. */
export function formatLookupAgencyLabel(
  station: LookupStationOption,
  feedMeta?: Readonly<Record<string, {readonly name: string}>>,
): string {
  const names =
    station.services && station.services.length > 0
      ? station.services
      : (station.feeds ?? []).map(
          (f) => feedMeta?.[f]?.name ?? formatFallbackFeedName(f),
        );
  if (names.length === 0) {
    return '';
  }
  return names.length > 2
    ? `${names.slice(0, 2).join(' · ')} +${names.length - 2}`
    : names.join(' · ');
}

/** Resolves a station slug from either a selected slug or raw typed text inside a candidate pool. */
export function resolveLookupStationSlug(
  slug: string,
  rawInput: string,
  pool: readonly LookupStationOption[],
  stationBySlug: ReadonlyMap<string, LookupStationOption>,
): {slug: string; ambiguous: boolean} {
  const trimmed = rawInput.trim();
  const selected = slug ? stationBySlug.get(slug) : undefined;
  if (
    selected &&
    (trimmed === '' ||
      normalizeSearchText(trimmed) === normalizeSearchText(selected.name))
  ) {
    return {slug, ambiguous: false};
  }
  const qNorm = normalizeSearchText(trimmed);
  if (!qNorm) {
    return {slug: '', ambiguous: false};
  }
  const exact = findUnambiguousStationMatch(pool, qNorm);
  if (exact) {
    return {slug: exact.slug, ambiguous: false};
  }
  const ranked = pool
    .map((s) => ({s, score: scoreStationSearch(s, trimmed)}))
    .filter((x) => x.score > 0);
  if (ranked.length === 1) {
    return {slug: ranked[0].s.slug, ambiguous: false};
  }
  return {slug: '', ambiguous: ranked.length > 1};
}

/** Scores a station option against a search query, favoring featured/busy hubs when blank. */
export function rankLookupStation(
  station: LookupStationOption,
  query: string,
): number {
  const q = query.trim();
  if (!q) {
    return (
      (station.isFeatured ? 20 : 1) +
      Math.min(Math.max(station.weekdayTrips ?? 0, 0), 5000) / 1000
    );
  }
  return scoreStationSearch(station, q);
}

/** Merges two geo-place arrays while deduplicating by region, kind, key, and label. */
export function mergeGeoPlaces(
  base: readonly GeoPlaceEntry[],
  incoming: readonly GeoPlaceEntry[],
): GeoPlaceEntry[] {
  const byKey = new Map<string, GeoPlaceEntry>();
  for (const p of base) {
    byKey.set(`${p.region}:${p.kind}:${p.key}:${p.label}`, p);
  }
  for (const p of incoming) {
    byKey.set(`${p.region}:${p.kind}:${p.key}:${p.label}`, p);
  }
  return Array.from(byKey.values());
}

/** Builds a quantized `/near` URL for a resolved geo place entry. */
export function buildNearPlaceUrl(place: GeoPlaceEntry): string {
  const params = new URLSearchParams({
    lat: String(quantizeCoord(place.lat)),
    lon: String(quantizeCoord(place.lon)),
    label: place.label,
    region: place.region,
    q: place.key,
  });
  return `/near?${params.toString()}`;
}

/** Builds ranked unified station and geo-place suggestions capped at `maxSuggestions`. */
export function buildUnifiedSuggestions(
  allStations: readonly LookupStationOption[],
  geoPlaces: readonly GeoPlaceEntry[],
  query: string,
  maxSuggestions: number,
): {total: number; items: UnifiedLookupOption[]} {
  const q = query.trim();
  const stationItems = allStations
    .map((station) => {
      const base = rankLookupStation(station, q);
      const score = base > 0 ? base + (q ? 10 : 0) : 0;
      return {
        opt: {kind: 'station', station} as UnifiedLookupOption,
        score,
        population: 0,
        label: station.name,
      };
    })
    .filter((item) => item.score > 0);
  const placeItems =
    q.length >= 2
      ? geoPlaces
          .map((place) => ({
            opt: {kind: 'place', place} as UnifiedLookupOption,
            score: scoreGeoPlaceMatch(place, q),
            population: normalizePlacePopulation(place.population),
            label: place.label,
          }))
          .filter((item) => item.score > 0)
      : [];
  const combined = [...stationItems, ...placeItems].sort(
    (a, b) =>
      b.score - a.score ||
      b.population - a.population ||
      a.label.localeCompare(b.label),
  );
  return {
    total: combined.length,
    items: combined.slice(0, maxSuggestions).map((x) => x.opt),
  };
}
