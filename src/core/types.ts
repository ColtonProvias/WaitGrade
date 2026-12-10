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

/** Structured weekend daytime and evening period breakdown supporting weekend grade transparency. */
export interface WeekendPeriodBreakdown {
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

/** Curated benchmark agency entry derived at compile time into `v1/agencies.json`. */
export interface CuratedAgencyEntry {
  id: string;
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

/** Site-wide station and featured trip directory index (`index.json`). */
export interface SiteIndex {
  generatedAt: string;
  specVersion: '0.3';
  feedMeta?: Record<string, FeedMetaEntry>;
  curatedMeta?: CuratedMetaEntry[];
  feedGraph?: Record<string, string[]>;
  stations: Array<{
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
