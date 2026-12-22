/**
 * Distance tier classification governing headway grade boundaries.
 * Thresholds: `< 20 km` Urban, `[20, 100) km` Regional, `[100, 550] km` Inter-City,
 * `> 550 km` Long-Distance.
 */
export type DistanceTier =
  'Urban' | 'Regional' | 'Inter-City' | 'Long-Distance';

/** Base A–F convenience grade letter before 24/7 or zero-service decoration. */
export type GradeLetter = 'A' | 'B' | 'C' | 'D' | 'F';

/**
 * Display grade token surfaced in UI, badges, and JSON snapshots.
 * `'★'` denotes qualifying 24/7 coverage (max gap `<= 30m` Urban or `<= 60m` Regional);
 * `'—'` denotes zero scheduled departures on that service day.
 */
export type DisplayGrade =
  'A' | 'B' | 'C' | 'D' | 'F' | 'A★' | 'B★' | 'C★' | 'D★' | 'F★' | '—';

/** Canonical transit mode code used across feeds, filters, and icon pills. */
export type ModeCode =
  'HSR' | 'RAIL' | 'METRO' | 'LRT' | 'BRT' | 'BUS' | 'FERRY';

/**
 * Effective headway metrics and excised overnight window for one service day.
 * Mirrors `HeadwayMetrics` in `crates/waitgrade-core/src/types.rs`.
 */
export interface HeadwayMetrics {
  countRaw: number;
  countActive: number;
  tFastMin: number;
  wMin: number;
  mMin: number;
  /** Effective headway in minutes; `null` encodes `+Infinity` (zero trips). */
  hEff: number | null;
  /** Sum of squared active-window gaps in minutes squared; `null` when zero trips. */
  sumSqMin2: number | null;
  grade: GradeLetter;
  displayGrade: DisplayGrade;
  is247: boolean;
  maxRawGapMin: number;
  /** `[startMin, endMin)` on `[0, 1440)` of the excised quiet window, or `null` when zero trips. */
  excisedWindow: [number, number] | null;
  /** Deduplicated sorted departure timestamps wrapped onto `[0, 1440)`. */
  departuresMod1440: number[];
}

/**
 * Candidate origin-destination itinerary in minutes from service-day midnight.
 * `depMin` and `arrMin` hold physical clock minutes; `transferPenaltyMin` is added
 * only to generalized arrivals during Pareto dominance pruning.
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

/** Single-day origin-destination evaluation metrics and Pareto/cap filtering counts. */
export interface OdDayEvaluation extends HeadwayMetrics {
  /** Fastest kept physical travel duration in minutes, or `null` when zero trips. */
  minDurMin: number | null;
  /** Median kept physical travel duration in minutes, or `null` when zero trips. */
  medianDurMin: number | null;
  directKept: number;
  transferKept: number;
  overtakenDropped: number;
  durCapDropped: number;
}

/**
 * Weekday and weekend summary grades for an origin-destination pair.
 * `weekendGrade`/`weekendHEff` always reflect the worse of Saturday and Sunday.
 */
export interface OdSummary {
  weekdayGrade: DisplayGrade;
  weekdayHEff: number | null;
  weekendGrade: DisplayGrade;
  weekendHEff: number | null;
  directWeekdayGrade: DisplayGrade;
  directWeekdayHEff: number | null;
  directWeekendGrade: DisplayGrade;
  directWeekendHEff: number | null;
  is247Weekday: boolean;
  is247Weekend: boolean;
  /** `true` when weekday and weekend display grades are equal and non-empty (`!== '—'`). */
  condenseDaily: boolean;
}

/**
 * Effective headway metrics over a fixed `[startMin, endMin)` daytime window
 * (without overnight excision or `★` suffixes).
 */
export interface TimeWindowMetrics {
  hEff: number | null;
  grade: DisplayGrade;
  count: number;
}

/** Diagnostic weekday peak, midday, and evening breakdown supporting the 18-hour headline grade. */
export interface WeekdayPeriodBreakdown {
  amPeak: TimeWindowMetrics;
  midday: TimeWindowMetrics;
  pmPeak: TimeWindowMetrics;
  evening: TimeWindowMetrics;
}

/** Structured weekend morning, daytime, and evening period breakdown supporting weekend grade transparency. */
export interface WeekendPeriodBreakdown {
  morning: TimeWindowMetrics;
  midday: TimeWindowMetrics;
  evening: TimeWindowMetrics;
}

/** Provenance category distinguishing live GTFS feeds from curated timetable estimates. */
export type SourceKind = 'gtfs' | 'curated-estimate';

/** Metadata describing a selectable fare or service tier on a corridor. */
export interface ServiceTierDefinition {
  slug: string;
  name: string;
  tagline: string;
}

/** Full weekday/weekend evaluation for one service tier on a corridor. */
export interface ServiceTierEvaluation extends ServiceTierDefinition {
  summary: OdSummary;
  weekday: OdDayEvaluation;
  saturday: OdDayEvaluation;
  sunday: OdDayEvaluation;
  weekdayPeriods?: WeekdayPeriodBreakdown;
}

/** Related corridor comparison entry displayed beneath trip results. */
export interface TripComparison {
  label: string;
  meta: string;
  tripSlug?: string;
  durMin?: number;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  wdHEff: number | null;
  weHEff: number | null;
}

/** Geographic region bucket used for directory filtering. */
export type RegionId =
  | 'bay-area'
  | 'nyc'
  | 'chicago'
  | 'boston'
  | 'dc-baltimore'
  | 'philadelphia'
  | 'los-angeles'
  | 'toronto'
  | 'seattle'
  | 'montreal'
  | 'national'
  | 'japan';

/** Physical relationship classifying a transfer edge. */
export type TransferKind = 'in-station' | 'same-complex' | 'street-walk';

/** Representative transfer or access/egress walk segment between transit legs. */
export interface JourneyTransfer {
  atStopName: string;
  toStopName?: string;
  atStopSlug?: string;
  toStopSlug?: string;
  walkMin: number;
  kind?: TransferKind;
  waitMinTypical: number;
  penaltyMin?: number;
  label?: string;
}

/** One representative transit leg in a multi-hop corridor itinerary. */
export interface JourneyLeg {
  feedId: string;
  operator: string;
  serviceName: string;
  mode: ModeCode;
  fromStopName: string;
  toStopName: string;
  fromStopSlug?: string;
  toStopSlug?: string;
  rideMinTypical?: number;
  wdGrade?: DisplayGrade;
  weGrade?: DisplayGrade;
  wdHEff?: number;
  weHEff?: number;
  tier?: DistanceTier;
  distanceKm?: number;
  transferAfter?: JourneyTransfer;
}

/** Summary of transfer chain structure and representative hops for multi-agency corridors. */
export interface TransferSummary {
  maxTransfers: number;
  typicalTransfers: number;
  includesWalkTransfer: boolean;
  totalWalkMinTypical: number;
  spansMultipleDays: boolean;
  directTripCount?: number;
  transferTripCount?: number;
  transferHubs?: string[];
  calculationNote?: string;
  accessWalk?: JourneyTransfer;
  egressWalk?: JourneyTransfer;
  representativeLegs: JourneyLeg[];
  bottleneckNote?: string;
}

/** Complete origin-destination trip convenience snapshot. */
export interface TripSnapshot {
  originCode: string;
  originSlug: string;
  originName: string;
  destCode: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  distanceSource: string;
  tier: DistanceTier;
  operators: string[];
  feedIds?: string[];
  modes: ModeCode[];
  fastestDurMin: number | null;
  medianDurMin: number | null;
  combined: ServiceTierEvaluation;
  tiers: ServiceTierEvaluation[];
  directOnlySummary: OdSummary;
  dates: {
    weekday: string;
    saturday: string;
    sunday: string;
  };
  source: string;
  sourceKind?: SourceKind;
  comparisons?: TripComparison[];
  transferSummary?: TransferSummary;
}

/** Reachable destination row rendered on a station convenience board. */
export interface StationDestinationRow {
  destSlug: string;
  destName: string;
  distanceKm: number;
  tier: DistanceTier;
  durMin: number | null;
  operator: string;
  operatorSlug: string;
  mode: ModeCode;
  routeLabel?: string;
  note?: string;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  satHEff?: number | null;
  sunHEff?: number | null;
  wdCount: number;
  weCount: number;
  isPartWeek: boolean;
  directWdGrade?: DisplayGrade;
  directWdHEff?: number | null;
}

/** Best-performing corridor summary within a single distance tier. */
export interface TierWinner {
  route: string;
  destination: string;
  mode: ModeCode;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
}

/** Ordered directional branch of destination slugs on a station service line. */
export interface StationServiceBranch {
  directionLabel: string;
  destSlugs: string[];
  position?: 'before' | 'after';
}

/** Transit service line serving a station along with its directional branches. */
export interface StationServiceLine {
  id: string;
  operatorSlug: string;
  operator: string;
  mode: ModeCode;
  shortName: string;
  longName?: string;
  color: string;
  textColor?: string;
  wdTrips: number;
  branches: StationServiceBranch[];
}

/** Unified multi-service station convenience snapshot. */
export interface StationHubSnapshot {
  id?: string;
  code: string;
  slug: string;
  name: string;
  shortName?: string;
  city: string;
  citySlug: string;
  location: string;
  sourceKind?: SourceKind;
  services: Array<{slug: string; name: string; mode: ModeCode}>;
  sampleDates: Record<string, string>;
  bestByTier: Record<DistanceTier, TierWinner | null>;
  destinations: StationDestinationRow[];
  serviceLines?: StationServiceLine[];
}

/** Per-feed snapshot summary and agency provenance metadata stored in `index.json`. */
export interface FeedMetaEntry {
  name: string;
  dates: {weekday: string; saturday: string; sunday: string};
  stopCount: number;
  tripCount: number;
  region?: RegionId;
  mode?: ModeCode;
  agencyName?: string;
  sourceUrl?: string;
  agencyUrl?: string;
  termsUrl?: string;
  licenseName?: string;
  attributionText?: string;
  requiredDisclaimer?: string;
  hostProvider?: string;
  publicCommentUrl?: string;
  publicCommentLabel?: string;
  riderAdvocacyUrl?: string;
  riderAdvocacyLabel?: string;
  feedKind?: 'gtfs-static-regular' | 'gtfs-static-supplemented' | string;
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

/** Station/corridor weekday grade distribution counts for an agency or benchmark. */
export interface GradeDistribution {
  A: number;
  B: number;
  C: number;
  D: number;
  F: number;
  dash: number;
}

/** Pipeline health and freshness timestamps merged from `v1/feed-state.json`. */
export interface AgencyFeedHealth {
  checkedAt?: string;
  updatedAt?: string;
  compiledAt?: string;
  lastModified?: string;
  status?: 'ok' | 'error' | string;
  consecutiveFailures?: number;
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
export interface AgencyDirectoryEntry {
  id: string;
  entityId: string;
  name: string;
  agencyName: string;
  operatorGroup?: string;
  region: RegionId;
  websiteUrl?: string;
  agencyUrl: string;
  termsUrl: string;
  licenseName: string;
  attributionText: string;
  requiredDisclaimer?: string;
  sourceUrl?: string;
  hostProvider?: string;
  publicCommentUrl?: string;
  publicCommentLabel?: string;
  riderAdvocacyUrl?: string;
  riderAdvocacyLabel?: string;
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
export interface AgenciesDirectoryData {
  generatedAt: string;
  specVersion: '0.3';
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

/** Per-line convenience, equity spread, and weekend-cliff rollup summary inside {@link AgencyReportSnapshot}. */
export interface AgencyLineSummary {
  entityId: string;
  lineSlug: string;
  shortName: string;
  longName?: string;
  color: string;
  textColor?: string;
  mode: ModeCode;
  sortRank: number;
  tier: DistanceTier;
  routeLengthKm: number;
  tierDistanceKm: number;
  stopCount: number;
  regularStopCount: number;
  excludedStopCount: number;
  partWeekStopCount: number;
  hubsWdGrade: DisplayGrade;
  hubsWdHEff: number | null;
  hubsWeGrade: DisplayGrade;
  hubsWeHEff: number | null;
  hubsLabel?: string;
  floorWdGrade: DisplayGrade;
  floorWdHEff: number | null;
  floorWeGrade: DisplayGrade;
  floorWeHEff: number | null;
  floorStopName?: string;
  floorStopSlug?: string;
  equitySpread: number;
  peakMiddaySkew: number | null;
  peakWdGrade: DisplayGrade;
  middayWdGrade: DisplayGrade;
  isWeekendCliff: boolean;
  isPartWeek: boolean;
}

/** Precomputed agency-wide line frequency and equity report card (`v1/agencies/<feedId>.json`). */
export interface AgencyReportSnapshot {
  entityId: string;
  feedId: string;
  name: string;
  agencyName: string;
  region: RegionId;
  mode: ModeCode;
  modes: ModeCode[];
  feedKind: 'gtfs-static-regular' | 'gtfs-static-supplemented' | string;
  dates: {weekday: string; saturday: string; sunday: string};
  calendarEndDate?: string;
  stationCount: number;
  lineCount: number;
  weekendCliffCount: number;
  equitySpreadCount: number;
  medianHubsWdGrade: DisplayGrade;
  medianHubsWdHEff: number | null;
  medianHubsWeGrade: DisplayGrade;
  medianHubsWeHEff: number | null;
  medianFloorWdGrade: DisplayGrade;
  medianFloorWdHEff: number | null;
  medianFloorWeGrade: DisplayGrade;
  medianFloorWeHEff: number | null;
  stationDistribution: GradeDistribution;
  lines: AgencyLineSummary[];
  health?: AgencyFeedHealth;
}

/** Ordered stop slug sequence for one direction or branch of a transit line. */
export interface LineDirectionStops {
  id: string;
  label: string;
  terminusSlug: string;
  terminusName: string;
  wdTrips: number;
  weTrips: number;
  stopSlugs: string[];
}

/** Ordered stop convenience row along a transit line strip map (`v1/lines/<feedId>/<lineSlug>.json`). */
export interface LineStopGradeRow {
  order: number;
  stopSlug: string;
  stopName: string;
  stopCode?: string;
  skipBefore?: number;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
  satGrade: DisplayGrade;
  satHEff: number | null;
  sunGrade: DisplayGrade;
  sunHEff: number | null;
  wdTripsDirA: number;
  wdTripsDirB: number;
  weTrips: number;
  satTrips: number;
  sunTrips: number;
  directionRule: 'primary' | 'worse';
  isTerminus: boolean;
  isMajorHub: boolean;
  isFloorStop: boolean;
  excludedFromFloor: boolean;
  excludedFromWdFloor: boolean;
  isPartWeek: boolean;
  isWeekendCliff: boolean;
}

/** Precomputed line strip-map and stop-by-stop frequency report card (`v1/lines/<feedId>/<lineSlug>.json`). */
export interface LineReportSnapshot {
  entityId: string;
  agencyEntityId: string;
  feedId: string;
  name: string;
  agencyName: string;
  region: RegionId;
  lineSlug: string;
  shortName: string;
  longName?: string;
  color: string;
  textColor?: string;
  mode: ModeCode;
  feedKind: 'gtfs-static-regular' | 'gtfs-static-supplemented' | string;
  dates: {weekday: string; saturday: string; sunday: string};
  tier: DistanceTier;
  routeLengthKm: number;
  tierDistanceKm: number;
  stopCount: number;
  regularStopCount: number;
  excludedStopCount: number;
  wdExcludedStopCount: number;
  partWeekStopCount: number;
  hubsWdGrade: DisplayGrade;
  hubsWdHEff: number | null;
  hubsWeGrade: DisplayGrade;
  hubsWeHEff: number | null;
  hubsLabel?: string;
  floorWdGrade: DisplayGrade;
  floorWdHEff: number | null;
  floorWeGrade: DisplayGrade;
  floorWeHEff: number | null;
  floorStopName?: string;
  floorStopSlug?: string;
  equitySpread: number;
  peakMiddaySkew: number | null;
  peakWdGrade: DisplayGrade;
  middayWdGrade: DisplayGrade;
  isWeekendCliff: boolean;
  stationDistribution: GradeDistribution;
  directions: LineDirectionStops[];
  stops: LineStopGradeRow[];
}

/** Site-wide station and featured trip directory index (`index.json`). */
export interface SiteIndex {
  generatedAt: string;
  specVersion: '0.3';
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

/** Root cause classification distinguishing upstream GTFS schedule edits from WaitGrade changes. */
export type ChangelogTrigger =
  'gtfs-refresh' | 'config-update' | 'compiler-update';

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
export interface ChangelogData {
  schemaVersion: 1;
  specVersion: '0.3';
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
export interface ClientSiteIndex {
  generatedAt: string;
  specVersion: '0.3';
  totalStationCount: number;
  feedMeta?: Record<string, FeedMetaEntry>;
  curatedMeta?: CuratedMetaEntry[];
  feedGraph?: Record<string, string[]>;
  regions: Partial<Record<RegionId, ClientRegionShardMeta>>;
  stations: ClientSiteStation[];
  featuredTrips: SiteIndex['featuredTrips'];
}

/** Lazy-loaded per-region station search bundle (`v1/regions/<region>.search.json`). */
export interface RegionSearchFile {
  generatedAt: string;
  specVersion: '0.3';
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

/** Lightweight spatial routing index (`v1/geo/index.json`) mapping regions, US ZIP3 prefixes, and Canadian FSA1 letters. */
export interface GeoIndex {
  generatedAt: string;
  specVersion: '0.3';
  regions: Partial<Record<RegionId, GeoRegionMeta>>;
  zip3ToRegion: Record<string, RegionId>;
  fsa1ToRegions: Record<string, RegionId[]>;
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
export interface GeoRegionStopsFile {
  generatedAt: string;
  specVersion: '0.3';
  region: RegionId;
  stops: GeoStopEntry[];
}

/** Gazetteer entry category for place-to-coordinate resolution on `/near`. */
export type GeoPlaceKind = 'zip' | 'fsa' | 'neighborhood' | 'city' | 'landmark';

/** Precompiled place centroid entry (`v1/geo/<region>.places.json`) for browser ZIP/neighborhood lookup. */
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
export interface GeoRegionPlacesFile {
  generatedAt: string;
  specVersion: '0.3';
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
export interface NearApiResponse {
  specVersion: '0.3';
  generatedAt: string;
  query: NearQuery;
  covered: boolean;
  distanceKind: 'straight-line';
  barrierCaveat: string;
  stops: NearStopResult[];
  outsideRadiusNearest: NearStopResult[];
}

/** Canonical agency entry inside `v1/entity-index.json`. */
export interface EntityIndexAgencyEntry {
  feedId: string;
  aliases: string[];
}

/** Canonical line entry inside `v1/entity-index.json`. */
export interface EntityIndexLineEntry {
  feedId: string;
  lineSlug: string;
  agencyId: string;
  aliases: string[];
}

/**
 * Canonical agency and line ID-to-alias lookup manifest (`v1/entity-index.json`)
 * backing opaque `/agency/<uuid>` and `/line/<uuid>` routing and legacy `301` redirects.
 */
export interface EntityIndex {
  schemaVersion: 1;
  agencies: Record<string, EntityIndexAgencyEntry>;
  agencyAliases: Record<string, string>;
  lines: Record<string, EntityIndexLineEntry>;
  lineAliases: Record<string, string>;
}
