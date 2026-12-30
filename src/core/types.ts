import type {SPEC_VERSION} from './constants.js';

/** The spec version carried by published snapshots and API payloads; follows `SPEC_VERSION`. */
export interface SpecVersioned {
  specVersion: typeof SPEC_VERSION;
}

import type {
  DisplayGrade,
  DistanceTier,
  GradeLetter,
  ModeCode,
} from './generated/core-types.js';

/**
 * Canonical transit enums re-exported from `ts-rs` generated bindings (`src/core/generated/core-types.ts`):
 * - `DistanceTier`: `< 20 km` Urban, `[20, 100) km` Regional, `[100, 550] km` Inter-City, `> 550 km` Long-Distance.
 * - `GradeLetter`: Base A–F convenience grade letter.
 * - `DisplayGrade`: UI/badge/snapshot grade token (`★` 24/7 suffix, `—` zero service).
 * - `ModeCode`: Canonical transit mode code.
 */
export type {DisplayGrade, DistanceTier, GradeLetter, ModeCode};

import type {
  AgencyLineSummary,
  AgencyReportHealth,
  AgencyReportSnapshot,
  GradeDistribution,
  HeadwayMetrics,
  LineReportSnapshot,
  LineStopGradeRow,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  SourceKind,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
  TierWinner,
  TimeWindowMetrics,
  TripSnapshot,
  WeekdayPeriodBreakdown,
} from './generated/snapshot-types.js';

/**
 * Canonical transit snapshot DTOs re-exported from `ts-rs` generated bindings (`src/core/generated/snapshot-types.ts`).
 */
export type {
  AgencyLineSummary,
  AgencyReportHealth,
  AgencyReportSnapshot,
  GradeDistribution,
  HeadwayMetrics,
  LineReportSnapshot,
  LineStopGradeRow,
  OdDayEvaluation,
  OdSummary,
  ServiceTierEvaluation,
  SourceKind,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
  TierWinner,
  TimeWindowMetrics,
  TripSnapshot,
  WeekdayPeriodBreakdown,
};

/** Pipeline health and freshness timestamps merged from `v1/feed-state.json`. */
export type AgencyFeedHealth = AgencyReportHealth;

/**
 * Candidate origin-destination itinerary in minutes from service-day midnight.
 * `depMin` and `arrMin` hold physical clock minutes; `transferPenaltyMin` is added
 * only to generalized arrivals during Pareto dominance pruning.
 *
 * @public
 */
export interface Itinerary {
  depMin: number;
  arrMin: number;
  isDirect: boolean;
  tripId: string;
  routeId?: string;
  serviceTier?: string;
  transferPenaltyMin?: number;
}

/** Structured weekend morning, daytime, and evening period breakdown supporting weekend grade transparency. */
export interface WeekendPeriodBreakdown {
  morning: TimeWindowMetrics;
  midday: TimeWindowMetrics;
  evening: TimeWindowMetrics;
}

/** Metadata describing a selectable fare or service tier on a corridor. */
export interface ServiceTierDefinition {
  slug: string;
  name: string;
  tagline: string;
}

/** Geographic region bucket used for directory filtering. */
export type RegionId = string;

export type {FeedLicense} from './config-types.js';
export type * from './transfer-types.js';
import type {FeedLicense} from './config-types.js';

/** Per-feed snapshot summary and agency provenance metadata stored in `index.json`. */
export interface FeedMetaEntry extends Omit<
  CivicSubmissionLink,
  'feedId' | 'agencyName'
> {
  name: string;
  dates: {weekday: string; saturday: string; sunday: string};
  stopCount: number;
  tripCount: number;
  region?: RegionId;
  /** All region shards containing stations served by this feed, including cross-region stops. */
  regions?: RegionId[];
  mode?: ModeCode;
  agencyName?: string;
  sourceUrl?: string;
  agencyUrl?: string;
  termsUrl?: string;
  licenseName?: string;
  attributionText?: string;
  license?: FeedLicense;
  attribution?: string;
  requiredDisclaimer?: string;
  hostProvider?: string;
  feedKind?: 'gtfs-static-regular' | 'gtfs-static-supplemented' | string;
  defaultServiceClass?: string;
  transferClass?: string;
}

/** Provenance metadata for curated benchmark timetable datasets. */
export interface CuratedMetaEntry {
  id: string;
  datasetName?: string;
  region: RegionId;
  sourceKind?: string;
  timetableEdition?: string;
  sourceUrl?: string;
  scopeNote?: string;
  disclaimer?: string;
  stationCount: number;
  tripCount: number;
}

/** Explicit included/excluded service coverage summary for an agency feed or curated benchmark. */
export interface AgencyCoverageSummary {
  includedSummary: string;
  excludedSummary: string;
  excludesLocalBus: boolean;
}

/** Region-level summary entry included in `v1/agencies.json`. */
export interface AgencyRegionSummary {
  id: RegionId;
  entityId: string;
  label: string;
  country: 'US' | 'CA' | 'JP' | string;
  order: number;
  feedCount: number;
  curatedCount: number;
  stationCount: number;
}

/** Official GTFS agency entry derived at compile time into `v1/agencies.json`. */
export interface AgencyDirectoryEntry extends Omit<
  CivicSubmissionLink,
  'feedId' | 'agencyName'
> {
  id: string;
  entityId: string;
  name: string;
  agencyName: string;
  region: RegionId;
  websiteUrl?: string;
  agencyUrl: string;
  termsUrl: string;
  licenseName: string;
  attributionText: string;
  license?: FeedLicense;
  attribution?: string;
  requiredDisclaimer?: string;
  sourceUrl?: string;
  hostProvider?: string;
  feedKind: 'gtfs-static-regular' | 'gtfs-static-supplemented' | string;
  coverage: AgencyCoverageSummary;
  modes: ModeCode[];
  stationCount: number;
  stopCount: number;
  routeCount: number;
  weekdayTripCount: number;
  tripCount: number;
  featuredCorridorCount: number;
  gradeDistribution: GradeDistribution;
  repDates: {weekday: string; saturday: string; sunday: string};
  calendarEndDate?: string;
  health?: AgencyFeedHealth;
}

/** Official agency public-comment portal and/or independent riders' union link for Zone 3 drawers. */
export interface CivicSubmissionLink {
  readonly feedId: string;
  readonly agencyName: string;
  readonly publicCommentUrl?: string;
  readonly publicCommentLabel?: string;
  readonly riderAdvocacyUrl?: string;
  readonly riderAdvocacyLabel?: string;
}

/** Curated benchmark agency entry derived at compile time into `v1/agencies.json`. */
export interface CuratedAgencyEntry {
  id: string;
  entityId: string;
  datasetName: string;
  agencyName: string;
  operatorGroup?: string;
  region: RegionId;
  sourceKind: string;
  timetableEdition: string;
  websiteUrl?: string;
  sourceUrl: string;
  scopeNote: string;
  disclaimer: string;
  coverage: AgencyCoverageSummary;
  modes: ModeCode[];
  stationCount: number;
  tripCount: number;
  gradeDistribution: GradeDistribution;
}

/** Canonical site-wide agencies, scope, provenance, and freshness manifest (`v1/agencies.json`). */
export interface AgenciesDirectoryData extends SpecVersioned {
  generatedAt: string;
  disclaimer: string;
  totals: {
    metroCount: number;
    feedCount: number;
    curatedCount: number;
    stationCount: number;
  };
  regions: AgencyRegionSummary[];
  feeds: AgencyDirectoryEntry[];
  curated: CuratedAgencyEntry[];
}

/** Site-wide station and featured trip directory index (`index.json`). */
export interface SiteIndex extends SpecVersioned {
  generatedAt: string;
  feedMeta?: Record<string, FeedMetaEntry>;
  curatedMeta?: CuratedMetaEntry[];
  feedGraph?: Record<string, string[]>;
  stations: Array<{
    id?: string;
    code: string;
    slug: string;
    name: string;
    city: string;
    citySlug: string;
    location: string;
    region?: RegionId;
    sourceKind?: SourceKind;
    services: string[];
    modes: ModeCode[];
    destinationCount: number;
    weekdayTrips: number;
    weekendTrips?: number;
    aliases?: string[];
    feeds?: string[];
    feedStops?: Record<string, string | string[]>;
    isFeatured?: boolean;
    wdGrade?: DisplayGrade;
    weGrade?: DisplayGrade;
  }>;
  featuredTrips: Array<{
    tripSlug: string;
    originCode: string;
    originSlug: string;
    originName: string;
    destCode: string;
    destSlug: string;
    destName: string;
    distanceKm: number;
    fastestDurMin?: number;
    tier: DistanceTier;
    region?: RegionId;
    wdGrade: DisplayGrade;
    weGrade: DisplayGrade;
    operators: string[];
    hasTiers: boolean;
  }>;
}

/** Compact per-route summary emitted into `v1/feed-routes.json` for system-wide line diffs. */
export interface FeedRouteSummary {
  id: string;
  shortName: string;
  mode: ModeCode;
  wdTrips: number;
}

/** Map of feed IDs to active route summaries stored at `v1/feed-routes.json`. */
export type FeedRoutesMap = Record<string, FeedRouteSummary[]>;

/** Root cause classification distinguishing upstream GTFS edits from WaitGrade changes. */
export type ChangelogTrigger =
  'gtfs-refresh' | 'config-update' | 'compiler-update' | 'spec-update';

/** Directional badge polarity surfaced on changelog badges and cross-site pills. */
export type ChangeDirection = 'up' | 'down' | 'changed';

/** Representative service day driving a weekday or weekend WaitGrade change. */
export type ChangeDriverDay = 'weekday' | 'saturday' | 'sunday';

/** Tier 1 or Tier 2 corridor grade or notable headway shift event. */
export interface CorridorChangeEvent {
  id: string;
  tier: 1 | 2;
  kind: 'grade-up' | 'grade-down' | 'headway-up' | 'headway-down';
  tripKey: string;
  tripSlug: string;
  originName: string;
  destName: string;
  distanceTier: DistanceTier;
  region?: RegionId;
  feedIds: string[];
  operators: string[];
  modes: ModeCode[];
  period: 'wd' | 'we';
  driverDay: ChangeDriverDay;
  before: DisplayGrade;
  after: DisplayGrade;
  prevHEff: number | null;
  nextHEff: number | null;
  deltaHEff: number | null;
  prevDate?: string;
  nextDate?: string;
  trigger: ChangelogTrigger;
  date: string;
}

/** Tier 1–3 featured station hub grade/headway change or indexed station addition/removal. */
export interface StationChangeEvent {
  id: string;
  tier: 1 | 2 | 3;
  kind:
    | 'grade-up'
    | 'grade-down'
    | 'headway-up'
    | 'headway-down'
    | 'station-added'
    | 'station-removed';
  code: string;
  slug: string;
  name: string;
  city: string;
  region?: RegionId;
  distanceTier?: DistanceTier;
  feedIds: string[];
  services: string[];
  modes: ModeCode[];
  period?: 'wd' | 'we';
  driverDay?: ChangeDriverDay;
  before?: DisplayGrade;
  after?: DisplayGrade;
  prevHEff?: number | null;
  nextHEff?: number | null;
  deltaHEff?: number | null;
  prevDate?: string;
  nextDate?: string;
  trigger: ChangelogTrigger;
  date: string;
}

/** Tier 3 network coverage event tracking added or removed agencies and transit lines. */
export interface CoverageChangeEvent {
  id: string;
  tier: 3;
  kind: 'agency-added' | 'agency-removed' | 'line-added' | 'line-removed';
  feedId: string;
  feedName: string;
  region?: RegionId;
  routeId?: string;
  routeShortName?: string;
  mode?: ModeCode;
  wdTrips?: number;
  stationCount?: number;
  trigger: ChangelogTrigger;
  date: string;
}

/** Tier 4 feed refresh, curated edition bump, or prolonged upstream fetch failure. */
export interface FeedRefreshEvent {
  id: string;
  tier: 4;
  kind: 'feed-refreshed' | 'curated-updated' | 'feed-error';
  feedId: string;
  feedName: string;
  region?: RegionId;
  prevDates?: {weekday: string; saturday: string; sunday: string};
  nextDates?: {weekday: string; saturday: string; sunday: string};
  prevTrips?: number;
  nextTrips?: number;
  tripDeltaPct?: number;
  prevEdition?: string;
  nextEdition?: string;
  consecutiveFailures?: number;
  trigger: ChangelogTrigger;
  date: string;
}

/** Exact uncapped event counts recorded inside a UTC calendar day bucket. */
export interface ChangelogDayTotals {
  upgrades: number;
  downgrades: number;
  headwayShifts: number;
  corridorChanges: number;
  stationChanges: number;
  coverageChanges: number;
  feedRefreshes: number;
  feedErrors: number;
  quietUpdates: number;
}

/** One UTC calendar day bucket in `v1/changelog.json`. */
export interface ChangelogDayBucket {
  date: string;
  updatedAt: string;
  triggers: ChangelogTrigger[];
  gitSha?: string;
  totals: ChangelogDayTotals;
  corridorChanges: CorridorChangeEvent[];
  stationChanges: StationChangeEvent[];
  lineChanges: CoverageChangeEvent[];
  feedRefreshes: FeedRefreshEvent[];
}

/** Compact Tier 1–3 highlight retained up to 30 days for quiet-week display. */
export interface ChangelogHighlight {
  id: string;
  date: string;
  tier: 1 | 2 | 3;
  category: 'corridor' | 'station' | 'coverage';
  kind:
    | 'grade-up'
    | 'grade-down'
    | 'headway-up'
    | 'headway-down'
    | 'station-added'
    | 'station-removed'
    | 'agency-added'
    | 'agency-removed'
    | 'line-added'
    | 'line-removed';
  title: string;
  subtitle: string;
  href: string;
  region?: RegionId;
  feedIds: string[];
  before?: DisplayGrade;
  after?: DisplayGrade;
  deltaHEff?: number | null;
  period?: 'wd' | 'we';
  driverDay?: ChangeDriverDay;
  prevDate?: string;
  nextDate?: string;
  trigger: ChangelogTrigger;
}

/** Minimal badge hint for `/` / `/trip/*` / `/station/*` cross-site 7-day freshness pills. */
export interface RecentChangedBadge {
  dir: ChangeDirection;
  date: string;
}

/** Daily count of suppressed zero-impact upstream archive repacks within the rolling window. */
export interface QuietArchiveRecord {
  date: string;
  count: number;
}

/** Rolling 7-day site-wide changelog manifest published at `v1/changelog.json`. */
export interface ChangelogData extends SpecVersioned {
  schemaVersion: 1;
  lastCheckedAt: string;
  lastChangedAt: string | null;
  feedsCheckedCount: number;
  quietUpdatesCount: number;
  windowDays: 7;
  quietArchiveDays?: QuietArchiveRecord[];
  summary: {
    upgrades: number;
    downgrades: number;
    headwayShifts: number;
    coverageChanges: number;
    feedRefreshes: number;
    feedErrors: number;
    activeFeedIds: string[];
  };
  days: ChangelogDayBucket[];
  recentHighlights: ChangelogHighlight[];
  recentChangedSlugs: {
    stations: Record<string, RecentChangedBadge>;
    trips: Record<string, RecentChangedBadge>;
  };
}

/** Browser-safe station search entry omitting server-only `feedStops` (`v1/client-index.json`, `v1/regions/*.search.json`). */
export type ClientSiteStation = Omit<
  SiteIndex['stations'][number],
  'feedStops'
>;

/** Per-region station count and search shard path stored inside {@link ClientSiteIndex}. */
export interface ClientRegionShardMeta {
  stationCount: number;
  searchFile: string;
}

/** Lightweight browser bootstrap index (`v1/client-index.json`) holding featured stations and regional shard pointers. */
export interface ClientSiteIndex extends SpecVersioned {
  generatedAt: string;
  totalStationCount: number;
  feedMeta?: Record<string, FeedMetaEntry>;
  curatedMeta?: CuratedMetaEntry[];
  feedGraph?: Record<string, string[]>;
  regions: Partial<Record<RegionId, ClientRegionShardMeta>>;
  stations: ClientSiteStation[];
  featuredTrips: SiteIndex['featuredTrips'];
}

/** Lazy-loaded per-region station search bundle (`v1/regions/<region>.search.json`). */
export interface RegionSearchFile extends SpecVersioned {
  generatedAt: string;
  region: RegionId;
  stations: ClientSiteStation[];
}

/** Geographic bounding box in WGS84 decimal degrees. */
export interface GeoBbox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/** Per-region spatial metadata and shard paths inside {@link GeoIndex}. */
export interface GeoRegionMeta {
  bbox: GeoBbox;
  stopCount: number;
  stopsFile: string;
  placesFile: string;
}

/** Lightweight spatial routing index (`v1/geo/index.json`) mapping regions and postal prefixes. */
export interface GeoIndex extends SpecVersioned {
  generatedAt: string;
  regions: Partial<Record<RegionId, GeoRegionMeta>>;
  zip3ToRegion: Record<string, RegionId>;
  fsa1ToRegions: Record<string, RegionId[]>;
  postalPrefixToRegions?: Record<string, RegionId[]>;
}

/** Precompiled station record with coordinates and WaitGrade summary (`v1/geo/<region>.stops.json`). */
export interface GeoStopEntry {
  id?: string;
  slug: string;
  code: string;
  name: string;
  city: string;
  location: string;
  region: RegionId;
  lat: number;
  lon: number;
  modes: ModeCode[];
  services: string[];
  feeds: string[];
  wdGrade?: DisplayGrade;
  weGrade?: DisplayGrade;
  wdHEff?: number | null;
  weHEff?: number | null;
  weekdayTrips: number;
}

/** Regional spatial stop file (`v1/geo/<region>.stops.json`) backing `/api/v1/near`. */
export interface GeoRegionStopsFile extends SpecVersioned {
  generatedAt: string;
  region: RegionId;
  stops: GeoStopEntry[];
}

/** Gazetteer entry category for place-to-coordinate resolution on `/near`. */
export type GeoPlaceKind =
  'zip' | 'fsa' | 'postal' | 'neighborhood' | 'city' | 'landmark';

/** Precompiled place centroid entry (`v1/geo/<region>.places.json`) for browser postal/neighborhood lookup. */
export interface GeoPlaceEntry {
  kind: GeoPlaceKind;
  key: string;
  label: string;
  region: RegionId;
  lat: number;
  lon: number;
  aliases?: string[];
}

/** Regional gazetteer bundle (`v1/geo/<region>.places.json`) for client-side place resolution. */
export interface GeoRegionPlacesFile extends SpecVersioned {
  generatedAt: string;
  region: RegionId;
  places: GeoPlaceEntry[];
}

/** Normalized quantized query coordinates and snapped search radius returned by `/api/v1/near`. */
export interface NearQuery {
  lat: number;
  lon: number;
  radiusM: number;
}

/** Nearby transit stop record paired with straight-line distance in meters. */
export interface NearStopResult extends GeoStopEntry {
  distanceM: number;
}

/** Response envelope returned by `GET /api/v1/near`. */
export interface NearApiResponse extends SpecVersioned {
  generatedAt: string;
  query: NearQuery;
  covered: boolean;
  distanceKind: 'straight-line';
  barrierCaveat: string;
  stops: NearStopResult[];
  outsideRadiusNearest: NearStopResult[];
}

/** Precompiled per-location station directory snapshot (`v1/locations/<locationUuid>.json`). */
export interface LocationPageSnapshot extends SpecVersioned {
  generatedAt: string;
  /** Canonical 26-char lowercase Location UUIDv4 primary key. */
  entityId: string;
  /** Canonical 26-char lowercase Location UUIDv4 primary key matching `entityId`. */
  locationSlug: string;
  city: string;
  /** Optional lowercase UN/LOCODE display/alias metadata only. */
  locode?: string;
  primaryRegionId?: RegionId;
  primaryRegionLabel?: string;
  serviceList: string[];
  stations: ClientSiteStation[];
}

export type {EntityIndex, EntityIndexLocationEntry} from './entity-types.js';
