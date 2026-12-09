import type {SiteIndex} from '../core/types.js';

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
}

let cachedIndexPromise: Promise<SiteIndex | null> | null = null;

/**
 * Fetches and memoizes `/data/v1/index.json` once per browser session.
 * Returns `null` during SSR (`window === undefined`) or when the fetch fails or returns non-OK.
 */
export function loadClientSiteIndex(): Promise<SiteIndex | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedIndexPromise) {
    cachedIndexPromise = fetch('/data/v1/index.json')
      .then((res) => (res.ok ? (res.json() as Promise<SiteIndex>) : null))
      .catch(() => null);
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
  };
}
