export type DistanceTier = "Urban" | "Regional" | "Inter-City" | "Long-Distance";

export type GradeLetter = "A" | "B" | "C" | "D" | "F";

export type DisplayGrade =
  | "A"
  | "B"
  | "C"
  | "D"
  | "F"
  | "A★"
  | "B★"
  | "C★"
  | "D★"
  | "F★"
  | "—";

export type ModeCode = "HSR" | "RAIL" | "METRO" | "LRT" | "BRT" | "BUS" | "FERRY";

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

export interface Itinerary {
  depMin: number;
  arrMin: number;
  isDirect: boolean;
  tripId: string;
  routeId?: string;
  serviceTier?: string;
}

export interface OdDayEvaluation extends HeadwayMetrics {
  minDurMin: number | null;
  medianDurMin: number | null;
  directKept: number;
  transferKept: number;
  overtakenDropped: number;
  durCapDropped: number;
}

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

export interface ServiceTierDefinition {
  slug: string;
  name: string;
  tagline: string;
  badgeNote?: string;
}

export interface ServiceTierEvaluation extends ServiceTierDefinition {
  summary: OdSummary;
  weekday: OdDayEvaluation;
  saturday: OdDayEvaluation;
  sunday: OdDayEvaluation;
}

export interface TripComparison {
  label: string;
  meta: string;
  tripSlug?: string;
  wdGrade: DisplayGrade;
  weGrade: DisplayGrade;
  wdHEff: number | null;
  weHEff: number | null;
}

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

export interface TierWinner {
  route: string;
  destination: string;
  mode: ModeCode;
  wdGrade: DisplayGrade;
  wdHEff: number | null;
  weGrade: DisplayGrade;
  weHEff: number | null;
}

export interface StationServiceBranch {
  directionLabel: string;
  destSlugs: string[];
}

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

export interface StationHubSnapshot {
  slug: string;
  name: string;
  shortName?: string;
  location: string;
  services: Array<{ slug: string; name: string; mode: ModeCode }>;
  sampleDates: Record<string, string>;
  bestByTier: Record<DistanceTier, TierWinner | null>;
  destinations: StationDestinationRow[];
  serviceLines?: StationServiceLine[];
  lineLinks?: Array<{ agency: string; lineId: string; label: string }>;
}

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
  days: Record<"weekday" | "saturday" | "sunday", LineDayStationStats>;
}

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

export interface LineStripSnapshot {
  agency: string;
  agencyName: string;
  lineId: string;
  name: string;
  mode: ModeCode;
  tier: DistanceTier;
  tFastMin: number;
  dates: { weekday: string; saturday: string; sunday: string };
  mainlineSummary: LineCorridorSummary;
  fullSummary: LineCorridorSummary;
  stations: LineStationRow[];
}

export interface FeedStopRecord {
  id: string;
  slug: string;
  name: string;
  lat: number;
  lon: number;
}

export interface FeedRouteRecord {
  id: string;
  shortName: string;
  longName: string;
  mode: ModeCode;
  tierSlug?: string;
  tierName?: string;
  tierTagline?: string;
}

export type RegionId = "bay-area" | "nyc" | "chicago" | "national" | "international";

export type CompactTripTuple =
  | [r: number, p: number, depOff: number, t0: number]
  | [r: number, p: number, depOff: number, t0: number, arrOff: number];

export interface FeedScheduleShard {
  feedId: string;
  name: string;
  defaultMode: ModeCode;
  allowTransfers: boolean;
  dates: { weekday: string; saturday: string; sunday: string };
  stops: FeedStopRecord[];
  routes: FeedRouteRecord[];
  patterns: number[][];
  offsets: number[][];
  weekday: CompactTripTuple[];
  saturday: CompactTripTuple[];
  sunday: CompactTripTuple[];
}

export interface SiteIndex {
  generatedAt: string;
  specVersion: "0.1";
  feedMeta?: Record<
    string,
    {
      name: string;
      dates: { weekday: string; saturday: string; sunday: string };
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

export interface StudioBundle {
  generatedAt: string;
  specVersion: "0.1";
  presets: {
    millbrae: StationHubSnapshot;
    sanJoseDiridon: StationHubSnapshot;
    shinOsaka: StationHubSnapshot;
    caltrainMainline: LineStripSnapshot;
  };
}

export interface CustomStudioPayload {
  title: string;
  subtitle: string;
  station: StationHubSnapshot;
  lineStrip?: LineStripSnapshot;
  createdAt: string;
}

