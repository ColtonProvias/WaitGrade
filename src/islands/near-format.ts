import {REGION_META} from '../core/constants.js';
import {displayGradeRank, pickBestGradeRow} from '../core/tiers.js';
import type {
  GeoPlaceEntry,
  NearApiResponse,
  NearStopResult,
  RegionId,
} from '../core/types.js';
import {formatEffectiveSpacing} from '../core/units.js';
import type {WatchlistItemInput} from '../core/watchlist.js';
import {
  type LookupStationOption,
  isPostalCodeQuery,
  looksLikeStreetAddress,
  normalizePlacePopulation,
  quantizeCoord,
  scoreGeoPlaceMatch,
  snapNearRadiusM,
} from './client-index.js';
import {
  MODE_FILTER_OPTIONS,
  modeFilterShortLabel,
  normalizeModeFilterKey,
} from './mode-filter.js';

/** Sort order applied to nearby station result lists. */
export type NearSortMode = 'distance' | 'wd-grade' | 'we-grade';

/** Classification for a `/near` query that did not resolve to covered coordinates. */
export type UnresolvedKind =
  'street-address' | 'unmatched-place' | 'uncovered-area';

/** Quantized latitude/longitude coordinate pair for `/api/v1/near` queries. */
export interface NearCoords {
  readonly lat: number;
  readonly lon: number;
}

/** Feed metadata map used to resolve agency display labels. */
export type NearFeedMetaMap = Readonly<
  Record<string, {readonly name: string; readonly region?: RegionId}>
>;

/** Selectable straight-line search radius options for `/near`. */
export const RADIUS_OPTIONS: ReadonlyArray<{
  readonly meters: number;
  readonly label: string;
}> = [
  {meters: 800, label: '0.5 mi'},
  {meters: 1600, label: '1 mi'},
  {meters: 3200, label: '2 mi'},
];

/** Maximum number of place autocomplete suggestions displayed. */
export const MAX_PLACE_SUGGESTIONS = 12;

/** Maximum number of destination hub autocomplete suggestions displayed. */
export const MAX_DEST_SUGGESTIONS = 28;

/** Classifies an unresolved `/near` query into an actionable empty-state kind. */
export function classifyUnresolvedNearQuery(query: string): UnresolvedKind {
  if (looksLikeStreetAddress(query)) {
    return 'street-address';
  }
  if (isPostalCodeQuery(query)) {
    return 'uncovered-area';
  }
  return 'unmatched-place';
}

/** Formats a straight-line search radius in meters as a short mile label. */
export function formatRadiusLabel(meters: number): string {
  if (meters === 800) {
    return '0.5 mi';
  }
  if (meters === 1600) {
    return '1 mi';
  }
  if (meters === 3200) {
    return '2 mi';
  }
  const mi = meters / 1609.344;
  return `${mi.toFixed(1)} mi`;
}

/** Formats a straight-line distance in meters as miles, avoiding rounding ambiguity at the radius edge. */
export function formatMilesValue(meters: number, radiusM?: number): string {
  if (meters <= 0) {
    return '0 mi';
  }
  const miles = meters / 1609.344;
  if (miles < 0.1) {
    return `${Math.max(0.01, miles).toFixed(2)} mi`;
  }
  if (
    radiusM !== undefined &&
    meters > radiusM &&
    miles.toFixed(1) === (radiusM / 1609.344).toFixed(1)
  ) {
    return `${miles.toFixed(2)} mi`;
  }
  if (miles < 10) {
    return `${miles.toFixed(1)} mi`;
  }
  return `${Math.round(miles)} mi`;
}

/** Formats a straight-line distance in both miles and rounded meters. */
export function formatStraightLineDistance(
  meters: number,
  radiusM?: number,
): string {
  const roundedM =
    meters < 50 ? Math.round(meters) : Math.round(meters / 10) * 10;
  return `${formatMilesValue(meters, radiusM)} (${roundedM.toLocaleString()} m)`;
}

/** Formats weekday and weekend effective spacing into a concise card wait cue. */
export function formatStopWaitCue(
  wdHEff: number | null | undefined,
  weHEff: number | null | undefined,
): string | null {
  const wd = formatEffectiveSpacing(wdHEff, 'short');
  const we = formatEffectiveSpacing(weHEff, 'short');
  if (wd && we) {
    return `${wd} Weekday · ${we} Weekend`;
  }
  if (wd) {
    return `${wd} Weekday · No Weekend`;
  }
  if (we) {
    return `No Weekday · ${we} Weekend`;
  }
  return null;
}

/** Returns a sorted copy of nearby stops using the selected sort mode. */
export function sortNearStops(
  stops: readonly NearStopResult[],
  sortBy: NearSortMode,
): NearStopResult[] {
  const copy = [...stops];
  if (sortBy === 'wd-grade') {
    copy.sort(
      (a, b) =>
        displayGradeRank(a.wdGrade ?? '—', Boolean(a.wd247)) -
          displayGradeRank(b.wdGrade ?? '—', Boolean(b.wd247)) ||
        (a.wdHEff ?? Number.POSITIVE_INFINITY) -
          (b.wdHEff ?? Number.POSITIVE_INFINITY) ||
        a.distanceM - b.distanceM,
    );
  } else if (sortBy === 'we-grade') {
    copy.sort(
      (a, b) =>
        displayGradeRank(a.weGrade ?? '—', Boolean(a.we247)) -
          displayGradeRank(b.weGrade ?? '—', Boolean(b.we247)) ||
        (a.weHEff ?? Number.POSITIVE_INFINITY) -
          (b.weHEff ?? Number.POSITIVE_INFINITY) ||
        a.distanceM - b.distanceM,
    );
  } else {
    copy.sort((a, b) => a.distanceM - b.distanceM);
  }
  return copy;
}

/** Formats a station's agency or service list for display inside the destination combobox. */
export function formatNearAgencyLabel(
  station: LookupStationOption,
  feedMeta: NearFeedMetaMap | undefined,
): string {
  const names =
    station.services && station.services.length > 0
      ? station.services
      : (station.feeds ?? []).map((f) => feedMeta?.[f]?.name ?? f);
  if (names.length === 0) {
    return '';
  }
  return names.length > 2
    ? `${names.slice(0, 2).join(' · ')} +${names.length - 2}`
    : names.join(' · ');
}

/** Input parameters for computing the `/near` page heading title. */
export interface NearHeadingTitleArgs {
  readonly isGps: boolean;
  readonly queryCoords: NearCoords | null;
  readonly hasActiveSearch: boolean;
  readonly contextCity: string;
  readonly unresolvedKind: UnresolvedKind | null;
  readonly urlQueryText: string;
  readonly displayLabel: string;
}

/** Computes the main `<h1>` title for the `/near` explorer. */
export function computeNearHeadingTitle({
  isGps,
  queryCoords,
  hasActiveSearch,
  contextCity,
  unresolvedKind,
  urlQueryText,
  displayLabel,
}: NearHeadingTitleArgs): string {
  if (isGps && queryCoords) {
    return 'Stations Near Your Location';
  }
  if (!hasActiveSearch) {
    return contextCity
      ? `Find Stations Near ${contextCity}`
      : 'Find Stations Near Me';
  }
  if (
    unresolvedKind === 'street-address' ||
    unresolvedKind === 'unmatched-place'
  ) {
    return 'Find Stations Near Me';
  }
  if (
    urlQueryText &&
    (/^\d{5}$/.test(urlQueryText) || /^[A-Za-z]\d[A-Za-z]$/.test(urlQueryText))
  ) {
    return `Stations Near ${urlQueryText.toUpperCase()}`;
  }
  if (displayLabel) {
    return `Stations Near ${displayLabel}`;
  }
  if (urlQueryText) {
    return `Stations Near ${urlQueryText}`;
  }
  if (queryCoords) {
    return `Stations Near ${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`;
  }
  return 'Find Stations Near Me';
}

/** Computes the subject label shown when no stations fall within the active radius. */
export function computeNearEmptySubjectLabel(args: {
  readonly isGps: boolean;
  readonly queryCoords: NearCoords | null;
  readonly urlQueryText: string;
  readonly displayLabel: string;
}): string {
  if (args.isGps && args.queryCoords) {
    return 'your location';
  }
  if (
    args.urlQueryText &&
    (/^\d{5}$/.test(args.urlQueryText) ||
      /^[A-Za-z]\d[A-Za-z]$/.test(args.urlQueryText))
  ) {
    return args.urlQueryText.toUpperCase();
  }
  return args.displayLabel || args.urlQueryText || 'this location';
}

/** Input parameters for constructing a watchlist item for the active `/near` search. */
export interface NearWatchlistArgs {
  readonly nearResponse: NearApiResponse | null;
  readonly queryCoords: NearCoords | null;
  readonly filteredInRadiusStops: readonly NearStopResult[];
  readonly displayLabel: string;
  readonly radiusM: number;
  readonly urlQueryText: string;
  readonly contextRegion: RegionId | undefined;
  readonly contextCity: string;
  readonly isGps: boolean;
  readonly activeRadiusLabel: string;
  readonly modeFilter: string;
}

/** Builds a watchlist item representing the best-graded stop in the active `/near` search. */
export function buildNearWatchlistItem({
  nearResponse,
  queryCoords,
  filteredInRadiusStops,
  displayLabel,
  radiusM,
  urlQueryText,
  contextRegion,
  contextCity,
  isGps,
  activeRadiusLabel,
  modeFilter,
}: NearWatchlistArgs): WatchlistItemInput | null {
  if (
    !nearResponse?.covered ||
    !queryCoords ||
    filteredInRadiusStops.length === 0
  ) {
    return null;
  }
  const bestStop = pickBestGradeRow(
    filteredInRadiusStops.map((stop) => ({
      wdGrade: stop.wdGrade ?? '—',
      weGrade: stop.weGrade ?? '—',
      wdHEff: stop.wdHEff,
      weHEff: stop.weHEff,
      wdCount: stop.weekdayTrips,
      destSlug: stop.slug,
    })),
  );
  const params = new URLSearchParams({
    lat: String(queryCoords.lat),
    lon: String(queryCoords.lon),
  });
  if (displayLabel) {
    params.set('label', displayLabel);
  }
  if (radiusM !== 800) {
    params.set('radius_m', String(radiusM));
  }
  if (urlQueryText) {
    params.set('q', urlQueryText);
  }
  if (contextRegion) {
    params.set('region', contextRegion);
  }
  if (contextCity) {
    params.set('city', contextCity);
  }
  if (isGps) {
    params.set('gps', '1');
  }
  const areaTitle = isGps
    ? `Near ${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`
    : displayLabel ||
      (urlQueryText
        ? urlQueryText.toUpperCase()
        : `${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`);
  const stopCount = filteredInRadiusStops.length;
  const stopWord = stopCount === 1 ? 'stop' : 'stops';
  const modeSuffix =
    modeFilter !== 'ALL' ? ` (${modeFilterShortLabel(modeFilter)})` : '';
  return {
    id: `near:${queryCoords.lat.toFixed(3)},${queryCoords.lon.toFixed(3)}:${radiusM}:${modeFilter}`,
    kind: 'near',
    title: areaTitle,
    subtitle: `Near Me · Best of ${stopCount} ${stopWord} ≤ ${activeRadiusLabel}${modeSuffix}`,
    href: `/near?${params.toString()}`,
    wdGrade: bestStop?.wdGrade ?? '—',
    weGrade: bestStop?.weGrade ?? '—',
    condenseDaily: false,
  };
}

/** Input parameters for the accessible live-region status message. */
export interface NearLiveStatusArgs {
  readonly hasInteracted: boolean;
  readonly apiLoading: boolean;
  readonly unresolvedKind: UnresolvedKind | null;
  readonly uncoveredLabel: string | null;
  readonly nearResponse: NearApiResponse | null;
  readonly activeRadiusLabel: string;
  readonly filteredCount: number;
}

/** Builds the polite screen-reader announcement for `/near` state changes. */
export function buildNearLiveStatus({
  hasInteracted,
  apiLoading,
  unresolvedKind,
  uncoveredLabel,
  nearResponse,
  activeRadiusLabel,
  filteredCount,
}: NearLiveStatusArgs): string {
  if (!hasInteracted) {
    return '';
  }
  if (apiLoading) {
    return 'Loading nearby transit stations.';
  }
  if (unresolvedKind === 'street-address') {
    return 'Full street-address geocoding is not built in yet. Enter a ZIP code, neighborhood, city, or use your location.';
  }
  if (unresolvedKind === 'unmatched-place' && uncoveredLabel) {
    return `Could not match ${uncoveredLabel} to a neighborhood, ZIP, or landmark.`;
  }
  if (unresolvedKind === 'uncovered-area' && uncoveredLabel) {
    return `WaitGrade does not index transit in ${uncoveredLabel} yet.`;
  }
  if (nearResponse?.covered) {
    if (nearResponse.stops.length === 0) {
      return `No stations within ${activeRadiusLabel} straight-line.`;
    }
    return `Showing ${filteredCount} stations within ${activeRadiusLabel}.`;
  }
  return '';
}

/** Parsed initial state hydrated from `/near` URL query parameters. */
export interface ParsedNearUrlParams {
  readonly radiusM: number;
  readonly isGps: boolean;
  readonly label: string;
  readonly q: string;
  readonly region: RegionId | undefined;
  readonly city: string;
  readonly dest: string;
  readonly coords: NearCoords | null;
}

/** Parses and validates `/near` query string parameters into initial explorer state. */
export function parseNearUrlParams(search: string): ParsedNearUrlParams {
  const sp = new URLSearchParams(search);
  const latNum = sp.get('lat') !== null ? Number(sp.get('lat')) : Number.NaN;
  const lonNum = sp.get('lon') !== null ? Number(sp.get('lon')) : Number.NaN;
  const validCoords =
    Number.isFinite(latNum) &&
    Number.isFinite(lonNum) &&
    latNum >= -90 &&
    latNum <= 90 &&
    lonNum >= -180 &&
    lonNum <= 180;
  const regionParam = sp.get('region')?.trim().toLowerCase() ?? '';
  return {
    radiusM: snapNearRadiusM(
      sp.get('radius_m') !== null ? Number(sp.get('radius_m')) : Number.NaN,
    ),
    isGps: sp.get('gps') === '1',
    label: sp.get('label')?.trim() ?? '',
    q: sp.get('q')?.trim() ?? '',
    region:
      regionParam && regionParam in REGION_META
        ? (regionParam as RegionId)
        : undefined,
    city: sp.get('city')?.trim() ?? '',
    dest: sp.get('dest')?.trim().toLowerCase() ?? '',
    coords: validCoords
      ? {lat: quantizeCoord(latNum), lon: quantizeCoord(lonNum)}
      : null,
  };
}

/** Synchronizes `/near` query parameters into the given URL object in place. */
export function syncNearUrlParams(
  url: URL,
  state: {
    readonly coords: NearCoords | null;
    readonly displayLabel: string;
    readonly radiusM: number;
    readonly urlQueryText: string;
    readonly contextRegion: RegionId | undefined;
    readonly contextCity: string;
    readonly destSlug: string;
    readonly isGps: boolean;
  },
): void {
  const sp = url.searchParams;
  const entries: ReadonlyArray<readonly [string, string | null]> = [
    ['lat', state.coords ? String(state.coords.lat) : null],
    ['lon', state.coords ? String(state.coords.lon) : null],
    ['label', state.displayLabel || null],
    ['radius_m', state.radiusM !== 800 ? String(state.radiusM) : null],
    ['q', state.urlQueryText || null],
    ['region', state.contextRegion ?? null],
    ['city', state.contextCity || null],
    ['dest', state.destSlug || null],
    ['gps', state.isGps ? '1' : null],
  ];
  for (const [key, val] of entries) {
    if (val) {
      sp.set(key, val);
    } else {
      sp.delete(key);
    }
  }
}

/** Returns ordered transit mode filter tabs present in the given nearby stops. */
export function computeAvailableModes(
  stops: readonly NearStopResult[],
): Array<{id: string; label: string}> {
  const modeSet = new Set<string>();
  for (const stop of stops) {
    for (const m of stop.modes) {
      modeSet.add(normalizeModeFilterKey(m));
    }
  }
  const ordered: Array<{id: string; label: string}> = [
    {id: 'ALL', label: modeFilterShortLabel('ALL')},
  ];
  for (const opt of MODE_FILTER_OPTIONS.slice(1)) {
    if (modeSet.has(opt.id)) {
      ordered.push({id: opt.id, label: opt.shortLabel});
    }
  }
  return ordered;
}

/** Scores and slices geo-place autocomplete matches for the `/near` location input. */
export function rankNearPlaceSuggestions(
  geoPlaces: readonly GeoPlaceEntry[],
  input: string,
  contextRegion: RegionId | undefined,
): GeoPlaceEntry[] {
  const q = input.trim();
  if (q.length < 2) {
    return [];
  }
  return geoPlaces
    .map((place) => ({
      place,
      score: scoreGeoPlaceMatch(place, q, contextRegion),
    }))
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.place.region !== 'national') -
          Number(a.place.region !== 'national') ||
        normalizePlacePopulation(b.place.population) -
          normalizePlacePopulation(a.place.population) ||
        a.place.label.localeCompare(b.place.label),
    )
    .slice(0, MAX_PLACE_SUGGESTIONS)
    .map((item) => item.place);
}
