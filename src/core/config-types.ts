import type {
  ModeCode,
  RegionId,
  ServiceTierDefinition,
  StationServiceLine,
  TransferKind,
} from './types.js';

/** Canonical stop consolidation rule merging directional or adjacent platforms. */
export interface StopMergeConfig {
  target: string;
  aliases: string[];
  name?: string;
}

/** Route classification rule mapping GTFS route IDs to a selectable fare/service tier. */
export interface RouteTierConfig extends ServiceTierDefinition {
  routeIds: string[];
  routeNames?: string[];
}

/** Optional authentication config for gated upstream GTFS feed downloads. */
export interface FeedAuthConfig {
  envVar: string;
  header?: string;
  queryParam?: string;
  prefix?: string;
}

/** Coarse rider-facing service class overriding GTFS mode inference. */
export type ServiceClass = 'urban' | 'regional' | 'intercity' | 'long-distance';

/** Strategy used by declarative route branding normalization rules. */
export type BrandingKeyMode =
  'routeId' | 'routeIdLower' | 'shortNameLower' | 'longNameLower';

/** Selector matching GTFS routes inside a declarative branding rule. */
export interface RouteBrandingMatch {
  routeIds?: string[];
  routeShortNames?: string[];
  longNameContains?: string;
}

/** Declarative branding transformation rule for GTFS routes. */
export interface RouteBrandingRule {
  match: RouteBrandingMatch;
  key?: string;
  shortName?: string;
  longName?: string;
  color?: string;
  textColor?: string;
}

/** Per-feed declarative route branding and ordering overrides exported from CUE. */
export interface FeedBrandingConfig {
  keyMode?: BrandingKeyMode;
  collapseKey?: string;
  defaultShortName?: string;
  defaultLongName?: string;
  preferLongName?: boolean;
  shortNameSuffix?: string;
  stripShortNameSuffixes?: string[];
  stripLongNameSuffixes?: string[];
  titleCaseLongName?: boolean;
  defaultColor?: string;
  defaultTextColor?: string;
  shortNameOrder?: string[];
  rules?: RouteBrandingRule[];
}

/** Canonical metro/region display metadata exported from CUE config. */
export interface RegionMetaConfig {
  label: string;
  country: 'US' | 'CA' | 'JP';
  order: number;
}

/** Explicit rider-facing coverage and exclusion summary for a transit feed or curated dataset. */
export interface CoverageSummaryConfig {
  includedSummary: string;
  excludedSummary: string;
  excludesLocalBus: boolean;
}

/** Objective frequent-bus qualification and stop-pairing configuration exported from CUE. */
export interface FrequentBusConfig {
  enabled: boolean;
  minWeekdayTripsPerDir: number;
  maxDaytimeHeadwayMin: number;
  daytimeStartMin: number;
  daytimeEndMin: number;
  oppositeSidePairMaxMeters: number;
}

/** Structured open-data license metadata for a transit feed. */
export interface FeedLicense {
  name: string;
  url: string;
  spdx?: string;
}

/** Whether a feed's raw schedule shards may be redistributed or are derived-only. */
export type RedistributionPolicy = 'derived_only' | 'open';

/** Canonical transit operator/agency grouping exported from `config/agencies/`. */
export interface AgencyDataConfig {
  id: string;
  name: string;
  region: RegionId;
  websiteUrl: string;
  agencyUrl: string;
  publicCommentLabel?: string;
  publicCommentUrl?: string;
  riderAdvocacyLabel?: string;
  riderAdvocacyUrl?: string;
}

/** Declarative GTFS agency feed definition exported from CUE config. */
export interface FeedDataConfig {
  id: string;
  agency: string;
  file: string;
  url?: string;
  redistributionPolicy: RedistributionPolicy;
  name: string;
  mode: ModeCode;
  region: RegionId;
  defaultCity: string;
  defaultLocode: string;
  tzOffsetMin: number;
  codePrefix?: string;
  railOnly: boolean;
  frequentBuses?: FrequentBusConfig;
  excludeRouteTypes?: string[];
  includeRouteIds?: string[];
  includeRouteShortNames?: string[];
  brtRouteIds?: string[];
  brtRouteIdPrefixes?: string[];
  brtRouteShortNames?: string[];
  auth?: FeedAuthConfig;
  mergeTransfers?: boolean;
  mergeDirectionalStops?: boolean;
  stopMerges?: StopMergeConfig[];
  autoIndexRail: boolean;
  defaultAllowTransfers: boolean;
  isMultiTimezone?: boolean;
  defaultServiceClass?: ServiceClass;
  directionalSlashTokens?: string[];
  stripNameSuffixes?: string[];
  branding?: FeedBrandingConfig;
  websiteUrl?: string;
  termsUrl: string;
  licenseName: string;
  attributionText: string;
  license: FeedLicense;
  attribution?: string;
  requiredDisclaimer?: string;
  hostProvider?: string;
  feedKind: 'gtfs-static-regular' | 'gtfs-static-supplemented';
  coverage: CoverageSummaryConfig;
  routeTiers?: RouteTierConfig[];
  /** Optional per-stop city overrides keyed by GTFS `stop_id` or `name:<exact stop_name>`. */
  stopCities?: Record<string, string>;
  stopLocodes?: Record<string, string>;
}

/** Per-stop metadata overrides for single-feed stations inside a region config. */
export interface StationOverrideConfig {
  name?: string;
  shortName?: string;
  subtitle?: string;
  isFeatured?: boolean;
}

/** Canonical station code or direct `{feed, stop}` endpoint reference. */
export type TripEndpoint = string | {feed: string; stop: string};

/** Intermodal crosswalk or featured station entry exported from CUE config. */
export interface CrosswalkStationConfig {
  code: string;
  name: string;
  shortName?: string;
  city?: string;
  subtitle?: string;
  region?: RegionId;
  aliases?: string[];
  isFeatured?: boolean;
  /** Feed-to-stop selectors (literal GTFS `stop_id` or `name:<exact stop_name>`). */
  feedStops: Record<string, string | string[]>;
}

/** Featured trip pair definition linking two station endpoints. */
export interface FeaturedTripConfig {
  origin: TripEndpoint;
  dest: TripEndpoint;
  comparisons?: Array<[TripEndpoint, TripEndpoint]>;
}

/** Regional hub and featured corridor definition exported from CUE config. */
export interface RegionDataConfig {
  region: RegionId;
  crosswalks: CrosswalkStationConfig[];
  stationOverrides?: Record<string, Record<string, StationOverrideConfig>>;
  featuredTrips: FeaturedTripConfig[];
}

/** Piecewise or explicit departure timetable definition in curated corridors. */
export interface PiecewiseDepSpec {
  startHm?: [number, number];
  endHm?: [number, number];
  blocks?: Array<[number, number]>;
  explicitMin?: number[];
}

/** Curated destination row compiled into a curated station hub. */
export interface CuratedDestinationSpec {
  destCode?: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  operatorSlug: string;
  routeLabel: string;
  note?: string;
  isPartWeek?: boolean;
  wdDeps: PiecewiseDepSpec;
  wkDeps: PiecewiseDepSpec;
  dirWdDeps?: PiecewiseDepSpec;
}

/** Curated station referencing an evaluated curated multi-tier corridor. */
export interface CuratedStationTripRef {
  destCode: string;
  destName: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  operatorSlug: string;
  routeLabel: string;
  note?: string;
}

/** Declarative curated station hub entry (e.g. Tokaido Shinkansen hubs). */
export interface CuratedStationConfig {
  code: string;
  name: string;
  shortName?: string;
  city: string;
  subtitle?: string;
  region: RegionId;
  aliases?: string[];
  isFeatured: boolean;
  weekdayTrips: number;
  sampleDates: Record<string, string>;
  services: Array<{slug: string; name: string; mode: ModeCode}>;
  serviceLines?: StationServiceLine[];
  destinations: CuratedDestinationSpec[];
  tripRefs?: CuratedStationTripRef[];
}

/** Selectable service/fare tier inside a declarative curated trip corridor. */
export interface CuratedTripTierSpec {
  slug: string;
  name: string;
  tagline: string;
  durMin: number;
  wdDeps: PiecewiseDepSpec;
  wkDeps: PiecewiseDepSpec;
}

/** Declarative curated corridor entry with multi-tier timetables. */
export interface CuratedTripConfig {
  originCode: string;
  destCode: string;
  distanceKm: number;
  distanceSource: string;
  operators: string[];
  modes: ModeCode[];
  region: RegionId;
  dates: {weekday: string; saturday: string; sunday: string};
  source: string;
  tiers: CuratedTripTierSpec[];
  comparisons?: Array<[string, string]>;
}

/** Curated data bundle exported from CUE config. */
export interface CuratedDataConfig {
  id: string;
  datasetName: string;
  agencyName: string;
  operatorGroup?: string;
  websiteUrl?: string;
  sourceKind: 'curated-estimate';
  timetableEdition: string;
  sourceUrl: string;
  scopeNote: string;
  disclaimer: string;
  coverage: CoverageSummaryConfig;
  region: RegionId;
  stations?: CuratedStationConfig[];
  trips?: CuratedTripConfig[];
}

/** Walkable or complex cross-feed transfer override exported from CUE config. */
export interface TransferOverrideConfig {
  fromFeed: string;
  fromStopId: string;
  toFeed: string;
  toStopId: string;
  walkMin: number;
  kind: TransferKind;
  label?: string;
  bidirectional?: boolean;
  blocked?: boolean;
}

/** Combined validated configuration exported from `config/export.cue`. */
export interface LoadedDataConfig {
  targetDate: string;
  regionMeta: Record<RegionId, RegionMetaConfig>;
  cityLocodeMap?: Record<string, string>;
  cityRollupRules?: Record<string, Record<string, string>>;
  countryFallbackCities?: string[];
  agencies?: AgencyDataConfig[];
  feeds: FeedDataConfig[];
  regions: RegionDataConfig[];
  curated: CuratedDataConfig[];
  transfers?: TransferOverrideConfig[];
}

const NON_NFD_LATIN: Record<string, string> = {
  ß: 'ss',
  ẞ: 'ss',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  ø: 'o',
  Ø: 'o',
  đ: 'd',
  Đ: 'd',
  ł: 'l',
  Ł: 'l',
  ı: 'i',
  ŧ: 't',
  Ŧ: 't',
  ŀ: 'l',
  Ŀ: 'l',
};

/**
 * Converts a display city string (e.g., `"Oakland, CA"`) to a lowercase ASCII hyphenated
 * URL slug (`"oakland-ca"`), falling back to `"location"` when no alphanumeric characters remain.
 * Mirrors `slugify_city` in `crates/waitgrade-core/src/tiers.rs`.
 */
export function slugifyCity(city: string): string {
  return (
    city
      .replace(/[ßẞæÆœŒøØđĐłŁıŧŦŀĿ]/g, (ch) => NON_NFD_LATIN[ch] ?? ch)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'location'
  );
}
