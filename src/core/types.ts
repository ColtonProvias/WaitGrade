/** Distance tier classification for corridor headway thresholds. */
export type DistanceTier =
  'Urban' | 'Regional' | 'Inter-City' | 'Long-Distance';

/** Base A–F convenience grade letter. */
export type GradeLetter = 'A' | 'B' | 'C' | 'D' | 'F';

/** Display grade token including 24/7 star suffix and zero-service dash. */
export type DisplayGrade =
  'A' | 'B' | 'C' | 'D' | 'F' | 'A★' | 'B★' | 'C★' | 'D★' | 'F★' | '—';

/** Canonical transit mode code used across feeds and badges. */
export type ModeCode =
  'HSR' | 'RAIL' | 'METRO' | 'LRT' | 'BRT' | 'BUS' | 'FERRY';

/** Effective headway metrics and excised quiet-window details for one day. */
export interface HeadwayMetrics {
  countRaw: number;
  countActive: number;
  tFastMin: number;
  wMin: number;
  mMin: number;
  /** Null encodes +Infinity (zero trains) cleanly in JSON snapshots. */
  hEff: number | null;
  sumSqMin2: number | null;
  grade: GradeLetter;
  displayGrade: DisplayGrade;
  is247: boolean;
  maxRawGapMin: number;
  excisedWindow: [number, number] | null;
  departuresMod1440: number[];
}

/** Candidate origin-destination itinerary before Pareto overtake filtering. */
export interface Itinerary {
  depMin: number;
  arrMin: number;
  isDirect: boolean;
  tripId: string;
  routeId?: string;
  serviceTier?: string;
}

/** Single-day origin-destination evaluation metrics and filtering counts. */
export interface OdDayEvaluation extends HeadwayMetrics {
  minDurMin: number | null;
  medianDurMin: number | null;
  directKept: number;
  transferKept: number;
  overtakenDropped: number;
  durCapDropped: number;
}

/** Weekday and weekend summary grades for an origin-destination pair. */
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
  condenseDaily: boolean;
}

/** Metadata describing a selectable fare or service tier on a corridor. */
export interface ServiceTierDefinition {
  slug: string;
  name: string;
  tagline: string;
  badgeNote?: string;
}

/** Full weekday/weekend evaluation for one service tier on a corridor. */
export interface ServiceTierEvaluation extends ServiceTierDefinition {
  summary: OdSummary;
  weekday: OdDayEvaluation;
  saturday: OdDayEvaluation;
  sunday: OdDayEvaluation;
}

/** Related corridor comparison entry displayed beneath trip results. */
export interface TripComparison {
  label: string;
  meta: string;
  tripSlug?: string;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  wdHEff: number | null;
  weHEff: number | null;
}

/** Complete origin-destination trip convenience snapshot. */
export interface TripSnapshot {
  originSlug: string;
  originName: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  distanceSource: string;
  tier: DistanceTier;
  operators: string[];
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
  comparisons?: TripComparison[];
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
  slug: string;
  name: string;
  shortName?: string;
  location: string;
  services: Array<{slug: string; name: string; mode: ModeCode}>;
  sampleDates: Record<string, string>;
  bestByTier: Record<DistanceTier, TierWinner | null>;
  destinations: StationDestinationRow[];
  serviceLines?: StationServiceLine[];
  lineLinks?: Array<{agency: string; lineId: string; label: string}>;
}

/** Single-day headway and directional balance metrics for a line station. */
export interface LineDayStationStats {
  hEff: number | null;
  grade: DisplayGrade;
  nbCount: number;
  sbCount: number;
  nbHEff: number | null;
  sbHEff: number | null;
  asymmetricTerminal: boolean;
  tripShare: number;
  is247: boolean;
}

/** Station row along an ordered line strip map. */
export interface LineStationRow {
  stationId: string;
  slug?: string;
  name: string;
  lat: number;
  lon: number;
  distKm: number;
  isMainline: boolean;
  isMajor: boolean;
  transfers: string;
  medDurFromStartMin: number;
  weekdayGrade: DisplayGrade;
  weekdayHEff: number | null;
  weekendGrade: DisplayGrade;
  weekendHEff: number | null;
  nbCountWd: number;
  sbCountWd: number;
  asymmetricTerminal: boolean;
  excludeFromFloor: boolean;
  days: Record<'weekday' | 'saturday' | 'sunday', LineDayStationStats>;
}

/** Hub (75th-percentile) and floor (10th-percentile) summary for a line. */
export interface LineCorridorSummary {
  hubHEff: number | null;
  hubGrade: DisplayGrade;
  floorHEff: number | null;
  floorGrade: DisplayGrade;
  wkndHubHEff: number | null;
  wkndHubGrade: DisplayGrade;
  wkndFloorHEff: number | null;
  wkndFloorGrade: DisplayGrade;
}

/** Complete ordered line strip snapshot for a transit corridor. */
export interface LineStripSnapshot {
  agency: string;
  agencyName: string;
  lineId: string;
  name: string;
  mode: ModeCode;
  tier: DistanceTier;
  tFastMin: number;
  dates: {weekday: string; saturday: string; sunday: string};
  mainlineSummary: LineCorridorSummary;
  fullSummary: LineCorridorSummary;
  stations: LineStationRow[];
}

/** Compact canonical stop entry stored inside a feed schedule shard. */
export interface FeedStopRecord {
  id: string;
  slug: string;
  name: string;
  lat: number;
  lon: number;
}

/** Compact route metadata entry stored inside a feed schedule shard. */
export interface FeedRouteRecord {
  id: string;
  shortName: string;
  longName: string;
  mode: ModeCode;
  tierSlug?: string;
  tierName?: string;
  tierTagline?: string;
}

/** Geographic region bucket used for directory filtering. */
export type RegionId =
  'bay-area' | 'nyc' | 'chicago' | 'national' | 'international';

/**
 * Compact trip tuple stored in schedule shards: `[routeIdx, patternIdx, depOffsetIdx, t0]`
 * with an optional `arrOffsetIdx` when arrival offsets differ from departures.
 */
export type CompactTripTuple =
  | [r: number, p: number, depOff: number, t0: number]
  | [r: number, p: number, depOff: number, t0: number, arrOff: number];

/** Precompiled per-feed schedule shard used for on-demand edge evaluation. */
export interface FeedScheduleShard {
  feedId: string;
  name: string;
  defaultMode: ModeCode;
  allowTransfers: boolean;
  dates: {weekday: string; saturday: string; sunday: string};
  stops: FeedStopRecord[];
  routes: FeedRouteRecord[];
  patterns: number[][];
  offsets: number[][];
  weekday: CompactTripTuple[];
  saturday: CompactTripTuple[];
  sunday: CompactTripTuple[];
}

/** Site-wide station, featured trip, and line directory index (`index.json`). */
export interface SiteIndex {
  generatedAt: string;
  specVersion: '0.1';
  feedMeta?: Record<
    string,
    {
      name: string;
      dates: {weekday: string; saturday: string; sunday: string};
      stopCount: number;
      tripCount: number;
    }
  >;
  stations: Array<{
    slug: string;
    name: string;
    location: string;
    region?: RegionId;
    services: string[];
    modes: ModeCode[];
    destinationCount: number;
    feeds?: string[];
    feedStops?: Record<string, string | string[]>;
    isFeatured?: boolean;
  }>;
  featuredTrips: Array<{
    tripSlug: string;
    originSlug: string;
    originName: string;
    destSlug: string;
    destName: string;
    distanceKm: number;
    tier: DistanceTier;
    region?: RegionId;
    wdGrade: DisplayGrade;
    weGrade: DisplayGrade;
    operators: string[];
    hasTiers: boolean;
  }>;
  lines: Array<{
    agency: string;
    lineId: string;
    name: string;
    stationCount: number;
  }>;
}

/** Precompiled Print Signage Studio preset bundle (`studio.json`). */
export interface StudioBundle {
  generatedAt: string;
  specVersion: '0.1';
  presets: {
    millbrae: StationHubSnapshot;
    sanJoseDiridon: StationHubSnapshot;
    shinOsaka: StationHubSnapshot;
    caltrainMainline: LineStripSnapshot;
  };
}

/** Browser-local custom station payload passed from Calculator to Print Studio. */
export interface CustomStudioPayload {
  title: string;
  subtitle: string;
  station: StationHubSnapshot;
  lineStrip?: LineStripSnapshot;
  createdAt: string;
}
