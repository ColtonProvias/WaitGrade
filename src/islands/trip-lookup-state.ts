import {scoreStationSearch} from '../core/search.js';
import type {DisplayGrade, GeoPlaceEntry, RegionId} from '../core/types.js';
import {type LookupStationOption, quantizeCoord} from './client-index.js';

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

/** Featured origin/destination example links shown when no graded trips are available. */
export const HERO_EXAMPLES: ReadonlyArray<{
  readonly label: string;
  readonly originSlug: string;
  readonly destSlug: string;
  readonly wdGrade: DisplayGrade;
  readonly weGrade: DisplayGrade;
}> = [
  {
    label: 'NYC: Times Sq → Union Sq',
    originSlug: 'usnyc-tsq',
    destSlug: 'usnyc-usq',
    wdGrade: 'A★',
    weGrade: 'A★',
  },
  {
    label: 'Chicago: Clark/Lake → Midway',
    originSlug: 'uschi-clk',
    destSlug: 'uschi-mdw',
    wdGrade: 'B★',
    weGrade: 'B★',
  },
  {
    label: 'DC: Washington → Baltimore',
    originSlug: 'uswas-was',
    destSlug: 'usbal-bal',
    wdGrade: 'C',
    weGrade: 'D',
  },
  {
    label: 'Bay Area: Embarcadero → Daly City',
    originSlug: 'ussfo-embr',
    destSlug: 'ussfo-daly',
    wdGrade: 'B',
    weGrade: 'F',
  },
];

/** Featured postal-code example links shown in the Near Me surface. */
export const NEAR_EXAMPLES: ReadonlyArray<{
  readonly label: string;
  readonly href: string;
}> = [
  {
    label: 'SF Mission (94110)',
    href: '/near?q=94110&region=bay-area&label=94110%20(Mission)',
  },
  {
    label: 'Chicago Logan Sq (60647)',
    href: '/near?q=60647&region=chicago&label=60647%20(Logan%20Sq)',
  },
  {
    label: 'NYC Midtown (10001)',
    href: '/near?q=10001&region=nyc&label=10001%20(Midtown)',
  },
];

/** Formats a hyphenated feed identifier into a title-cased display name. */
export function formatFallbackFeedName(feedId: string): string {
  return feedId
    .split('-')
    .filter(Boolean)
    .map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1))
    .join(' ');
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
