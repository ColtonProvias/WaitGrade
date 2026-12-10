import type {DisplayGrade, SiteIndex} from '../core/types.js';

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

let cachedIndexPromise: Promise<SiteIndex | null> | null = null;

/** Clears the in-memory client index cache (primarily for tests). */
export function resetClientSiteIndexCache(): void {
  cachedIndexPromise = null;
}

/**
 * Fetches and memoizes `/data/v1/index.json` once per browser session.
 * Clears the cached promise on rejection, non-OK HTTP status, or invalid payload so retries succeed.
 * Returns `null` during SSR (`window === undefined`) or when the fetch fails.
 */
export function loadClientSiteIndex(): Promise<SiteIndex | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedIndexPromise) {
    const request = fetch('/data/v1/index.json')
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as SiteIndex | null;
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
 * Projects a full `SiteIndex['stations'][number]` record into the minimal serializable
 * `LookupStationOption` subset expected by `TripLookup` and `TripTierView` islands.
 */
export function toLookupStationOption(
  station: SiteIndex['stations'][number],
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
