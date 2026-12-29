import {
  type NormalizedStationSearchFields,
  compileStationQuery,
  normalizeSearchText,
  normalizeStationSearchFields,
  scoreCompiledStationSearch,
} from './search.js';
import type {StationsSearchParams} from './stations-search.js';
import type {ClientSiteStation, FeedMetaEntry, ModeCode} from './types.js';

const GRADE_RANK: Readonly<Record<string, number>> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
  F: 1,
};

/** Pre-normalized station entry reused across station directory filter/sort queries. */
export interface IndexedStationEntry {
  readonly station: ClientSiteStation;
  readonly searchFields: NormalizedStationSearchFields;
  readonly serviceSlugs: readonly string[];
}

/** Normalizes an agency display name into a hyphenated lowercase slug. */
export function toAgencyFilterSlug(name: string): string {
  return normalizeSearchText(name).replace(/\s+/g, '-');
}

/** Resolves an agency query slug against `feedMeta` keys or normalized display names. */
export function resolveAgencyFilterKey(
  rawAgency: string | undefined,
  feedMeta?: Record<string, FeedMetaEntry>,
): string | undefined {
  if (!rawAgency) {
    return undefined;
  }
  const clean = rawAgency.trim().toLowerCase();
  if (!clean || clean === 'all') {
    return undefined;
  }
  if (feedMeta?.[clean]) {
    return clean;
  }
  const slug = toAgencyFilterSlug(clean);
  if (feedMeta) {
    for (const [fid, meta] of Object.entries(feedMeta)) {
      if (toAgencyFilterSlug(meta.name) === slug) {
        return fid;
      }
    }
  }
  return slug;
}

/** Precomputes normalized search fields and service slugs once per station. */
export function indexStationsForSearch(
  stations: readonly ClientSiteStation[],
): IndexedStationEntry[] {
  return stations.map((station) => ({
    station,
    searchFields: normalizeStationSearchFields(station),
    serviceSlugs: station.services.map(toAgencyFilterSlug),
  }));
}

/** Default browse comparator ordering stations by weekday trips, weekend trips, then name. */
export function compareStationsByTripsDesc(
  a: ClientSiteStation,
  b: ClientSiteStation,
): number {
  return (
    (b.weekdayTrips ?? 0) - (a.weekdayTrips ?? 0) ||
    (b.weekendTrips ?? 0) - (a.weekendTrips ?? 0) ||
    a.name.localeCompare(b.name)
  );
}

function stationMatchesMode(
  modes: readonly ModeCode[],
  mode: ModeCode | undefined,
): boolean {
  if (!mode) {
    return true;
  }
  return mode === 'RAIL'
    ? modes.some((m) => m === 'RAIL' || m === 'HSR')
    : modes.some((m) => m === mode);
}

function gradeRank(grade: string | null | undefined): number {
  return GRADE_RANK[(grade ?? '').trim().charAt(0).toUpperCase()] ?? 0;
}

/** Filters and sorts a pre-indexed station pool without re-normalizing per request. */
export function filterAndSortIndexedStations(
  pool: readonly IndexedStationEntry[],
  params: StationsSearchParams,
  feedMeta?: Record<string, FeedMetaEntry>,
): ClientSiteStation[] {
  const compiledQuery = params.q ? compileStationQuery(params.q) : null;
  if (params.q && !compiledQuery) {
    return [];
  }
  const canonicalAgency = resolveAgencyFilterKey(params.agency, feedMeta);
  const activeFeedName = canonicalAgency
    ? feedMeta?.[canonicalAgency]?.name
    : undefined;

  const scored: Array<{st: ClientSiteStation; score: number}> = [];
  for (const entry of pool) {
    const st = entry.station;
    if (params.region && st.region !== params.region) {
      continue;
    }
    if (!stationMatchesMode(st.modes, params.mode)) {
      continue;
    }
    if (canonicalAgency) {
      const hasFeed = Boolean(st.feeds?.includes(canonicalAgency));
      const hasService =
        entry.serviceSlugs.includes(canonicalAgency) ||
        (activeFeedName ? st.services.includes(activeFeedName) : false);
      if (!hasFeed && !hasService) {
        continue;
      }
    }
    const score = compiledQuery
      ? scoreCompiledStationSearch(entry.searchFields, compiledQuery)
      : 1;
    if (score > 0) {
      scored.push({st, score});
    }
  }

  const mul = params.dir === 'asc' ? 1 : -1;
  const relevanceFirst =
    Boolean(compiledQuery) &&
    (!params.sortExplicit ||
      (params.sort === 'trips' && params.dir === 'desc'));
  const tripTie = (a: ClientSiteStation, b: ClientSiteStation) =>
    (b.weekdayTrips ?? 0) - (a.weekdayTrips ?? 0) ||
    a.name.localeCompare(b.name);

  scored.sort((a, b) => {
    if (relevanceFirst && b.score !== a.score) {
      return b.score - a.score;
    }
    if (params.sort === 'alpha') {
      return a.st.name.localeCompare(b.st.name) * mul;
    }
    if (params.sort === 'grade') {
      return (
        (gradeRank(a.st.wdGrade) - gradeRank(b.st.wdGrade)) * mul ||
        (gradeRank(a.st.weGrade) - gradeRank(b.st.weGrade)) * mul ||
        tripTie(a.st, b.st)
      );
    }
    if (params.sort === 'destinations') {
      return (
        (a.st.destinationCount - b.st.destinationCount) * mul ||
        tripTie(a.st, b.st)
      );
    }
    return (
      ((a.st.weekdayTrips ?? 0) - (b.st.weekdayTrips ?? 0)) * mul ||
      (b.st.weekendTrips ?? 0) - (a.st.weekendTrips ?? 0) ||
      b.score - a.score ||
      a.st.name.localeCompare(b.st.name)
    );
  });

  return scored.map((entry) => entry.st);
}

/** Filters and sorts a bounded station pool according to validated search parameters. */
export function filterAndSortStations(
  pool: readonly ClientSiteStation[],
  params: StationsSearchParams,
  feedMeta?: Record<string, FeedMetaEntry>,
): ClientSiteStation[] {
  return filterAndSortIndexedStations(
    indexStationsForSearch(pool),
    params,
    feedMeta,
  );
}
