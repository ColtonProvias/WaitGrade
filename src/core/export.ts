import type {
  AgencyLineSummary,
  AgencyReportSnapshot,
  LineReportSnapshot,
} from './types.js';

/**
 * Escapes a single CSV cell per RFC 4180 while prefixing leading spreadsheet formula
 * characters (`=`, `+`, `-`, `@`, `\t`, `\r`) on string values with a leading apostrophe
 * to prevent formula execution without altering numeric cells.
 * Converts `null` and `undefined` to an empty string.
 */
export function escapeCsvCell(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Serializes header columns and data rows into an RFC 4180 LF-delimited CSV document
 * prefixed with a UTF-8 BOM (`\uFEFF`) for Windows Excel compatibility and ending with
 * a trailing newline, neutralizing formula injection in every string cell.
 */
export function buildCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const headLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${[headLine, ...bodyLines].join('\n')}\n`;
}

/**
 * Escapes `&`, `<`, `>`, `"`, and `'` for safe HTML attribute interpolation.
 */
export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapes `\`, `[`, and `]` and normalizes newlines inside Markdown image alt text.
 */
export function escapeMarkdownAlt(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Percent-encodes parentheses and whitespace so URLs remain valid inside Markdown `(...)` targets.
 */
export function escapeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s+/g, '%20');
}

/**
 * Formats a display grade (`'A'`, `'F★'`, `'—'`) into a clean ASCII filename segment.
 */
export function formatGradeFilenamePart(grade: string): string {
  return (
    grade
      .replace(/—/g, 'none')
      .replace(/★/g, '-247')
      .replace(/[^a-zA-Z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'none'
  );
}

/**
 * Triggers an immediate client-side file download of `content` via a temporary object URL.
 * Defers revocation by 1 second so iOS Safari does not abort blob downloads before reading.
 * Safe no-op when invoked during SSR or outside a browser `Blob`/`window` environment.
 */
export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** Minimal station summary fields required for directory CSV export. */
export interface DirectoryCsvStation {
  code: string;
  slug: string;
  name: string;
  city: string;
  location: string;
  region?: string;
  wdGrade?: string;
  weGrade?: string;
  services: readonly string[];
  modes: readonly string[];
  destinationCount: number;
  weekdayTrips: number;
}

/** Minimal station board fields required for station CSV export. */
export interface StationBoardCsvContext {
  code: string;
  name: string;
  sampleDates: Readonly<Record<string, string>>;
}

/** Minimal destination row fields required for station CSV export. */
export interface StationBoardCsvRow {
  destSlug: string;
  destName: string;
  distanceKm: number;
  tier: string;
  durMin: number | null;
  operator: string;
  mode: string;
  routeLabel?: string;
  wdGrade: string;
  wdHEff: number | null;
  weGrade: string;
  weHEff: number | null;
  satHEff?: number | null;
  sunHEff?: number | null;
  wdCount: number;
  weCount: number;
  directWdGrade?: string;
  isPartWeek: boolean;
}

/** Builds an RFC 4180 CSV export for the Explore or Location station directory. */
export function buildStationDirectoryCsv(
  stations: readonly DirectoryCsvStation[],
  siteOrigin = 'https://waitgrade.org',
): string {
  const headers = [
    'Code',
    'Slug',
    'Station',
    'City',
    'Location',
    'Region',
    'WD_Grade',
    'WE_Grade',
    'Services',
    'Modes',
    'Destinations',
    'Weekday_Trips',
    'URL',
  ];
  const rows = stations.map((s) => [
    s.code,
    s.slug,
    s.name,
    s.city,
    s.location,
    s.region ?? '',
    s.wdGrade ?? '',
    s.weGrade ?? '',
    s.services.join('; '),
    s.modes.join('; '),
    s.destinationCount,
    s.weekdayTrips,
    `${siteOrigin}/station/${encodeURIComponent(s.slug)}`,
  ]);
  return buildCsv(headers, rows);
}

/** Builds an RFC 4180 CSV export for a station's reachable corridor board. */
export function buildStationBoardCsv(
  station: StationBoardCsvContext,
  rows: readonly StationBoardCsvRow[],
  originSlug: string,
  siteOrigin = 'https://waitgrade.org',
): string {
  const snapshotDate = Object.entries(station.sampleDates)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
  const headers = [
    'Origin_Code',
    'Origin_Station',
    'Destination',
    'Dest_Slug',
    'Distance_km',
    'Tier',
    'Fastest_min',
    'Operator',
    'Mode',
    'Route',
    'WD_Grade',
    'WD_HEff_min',
    'WE_Grade',
    'WE_HEff_min',
    'Sat_HEff_min',
    'Sun_HEff_min',
    'WD_Count',
    'WE_Count',
    'Direct_WD_Grade',
    'Part_Week',
    'Snapshot_Date',
    'Trip_URL',
  ];
  const csvRows = rows.map((r) => [
    station.code,
    station.name,
    r.destName,
    r.destSlug,
    r.distanceKm.toFixed(1),
    r.tier,
    r.durMin !== null ? String(r.durMin) : '',
    r.operator,
    r.mode,
    r.routeLabel ?? r.operator,
    r.wdGrade,
    r.wdHEff !== null ? r.wdHEff.toFixed(1) : '',
    r.weGrade,
    r.weHEff !== null ? r.weHEff.toFixed(1) : '',
    r.satHEff !== null && r.satHEff !== undefined ? r.satHEff.toFixed(1) : '',
    r.sunHEff !== null && r.sunHEff !== undefined ? r.sunHEff.toFixed(1) : '',
    r.wdCount,
    r.weCount,
    r.directWdGrade ?? r.wdGrade,
    r.isPartWeek ? 'Yes' : 'No',
    snapshotDate,
    `${siteOrigin}/trip/${encodeURIComponent(originSlug)}/${encodeURIComponent(r.destSlug)}`,
  ]);
  return buildCsv(headers, csvRows);
}

/** Minimal period breakdown shape required for trip CSV export. */
export interface TripCsvWindow {
  hEff: number | null;
  grade: string;
  count: number;
}

/** Minimal trip data required to export a corridor WaitGrade CSV summary. */
export interface TripCsvInput {
  originSlug: string;
  originName: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  tier: string;
  modes: readonly string[];
  operators: readonly string[];
  fastestDurMin: number | null;
  medianDurMin: number | null;
  dates: {weekday: string; saturday: string; sunday: string};
  specVersion: string;
  activeTier: {
    name: string;
    summary: {
      weekdayGrade: string;
      weekdayHEff: number | null;
      weekendGrade: string;
      weekendHEff: number | null;
      directWeekdayGrade: string;
      directWeekdayHEff: number | null;
    };
    weekday: {countRaw: number};
    saturday: {displayGrade: string; hEff: number | null; countRaw: number};
    sunday: {displayGrade: string; hEff: number | null; countRaw: number};
    weekdayPeriods?: {
      amPeak: TripCsvWindow;
      midday: TripCsvWindow;
      pmPeak: TripCsvWindow;
      evening: TripCsvWindow;
    };
  };
  weekendPeriods: {
    saturday: {
      morning: TripCsvWindow;
      midday: TripCsvWindow;
      evening: TripCsvWindow;
    };
    sunday: {
      morning: TripCsvWindow;
      midday: TripCsvWindow;
      evening: TripCsvWindow;
    };
  };
}

/** Builds an RFC 4180 CSV export summarizing a corridor's WaitGrade and period metrics. */
export function buildTripCsv(
  input: TripCsvInput,
  siteOrigin = 'https://waitgrade.org',
): string {
  const {activeTier, weekendPeriods} = input;
  const wp = activeTier.weekdayPeriods;
  const headers = [
    'Origin',
    'Origin_Slug',
    'Destination',
    'Dest_Slug',
    'Service_Tier',
    'Distance_km',
    'Tier',
    'Fastest_min',
    'Median_min',
    'Modes',
    'Operators',
    'WD_Grade',
    'WD_HEff_min',
    'WD_Count',
    'WE_Grade',
    'WE_HEff_min',
    'Sat_Grade',
    'Sat_HEff_min',
    'Sat_Count',
    'Sun_Grade',
    'Sun_HEff_min',
    'Sun_Count',
    'Direct_WD_Grade',
    'Direct_WD_HEff_min',
    'WD_AM_Peak_Grade',
    'WD_AM_Peak_HEff',
    'WD_Midday_Grade',
    'WD_Midday_HEff',
    'WD_PM_Peak_Grade',
    'WD_PM_Peak_HEff',
    'WD_Evening_Grade',
    'WD_Evening_HEff',
    'Sat_Morning_Grade',
    'Sat_Morning_HEff',
    'Sat_Daytime_Grade',
    'Sat_Daytime_HEff',
    'Sat_Evening_Grade',
    'Sat_Evening_HEff',
    'Sun_Morning_Grade',
    'Sun_Morning_HEff',
    'Sun_Daytime_Grade',
    'Sun_Daytime_HEff',
    'Sun_Evening_Grade',
    'Sun_Evening_HEff',
    'Snapshot_Dates',
    'Spec_Version',
    'Trip_URL',
  ];
  const row = [
    input.originName,
    input.originSlug,
    input.destName,
    input.destSlug,
    activeTier.name,
    input.distanceKm.toFixed(1),
    input.tier,
    input.fastestDurMin !== null ? String(Math.round(input.fastestDurMin)) : '',
    input.medianDurMin !== null ? String(Math.round(input.medianDurMin)) : '',
    input.modes.join('; '),
    input.operators.join('; '),
    activeTier.summary.weekdayGrade,
    activeTier.summary.weekdayHEff !== null
      ? activeTier.summary.weekdayHEff.toFixed(1)
      : '',
    activeTier.weekday.countRaw,
    activeTier.summary.weekendGrade,
    activeTier.summary.weekendHEff !== null
      ? activeTier.summary.weekendHEff.toFixed(1)
      : '',
    activeTier.saturday.displayGrade,
    activeTier.saturday.hEff !== null
      ? activeTier.saturday.hEff.toFixed(1)
      : '',
    activeTier.saturday.countRaw,
    activeTier.sunday.displayGrade,
    activeTier.sunday.hEff !== null ? activeTier.sunday.hEff.toFixed(1) : '',
    activeTier.sunday.countRaw,
    activeTier.summary.directWeekdayGrade,
    activeTier.summary.directWeekdayHEff !== null
      ? activeTier.summary.directWeekdayHEff.toFixed(1)
      : '',
    wp?.amPeak.grade ?? '',
    wp?.amPeak.hEff !== null && wp?.amPeak.hEff !== undefined
      ? wp.amPeak.hEff.toFixed(1)
      : '',
    wp?.midday.grade ?? '',
    wp?.midday.hEff !== null && wp?.midday.hEff !== undefined
      ? wp.midday.hEff.toFixed(1)
      : '',
    wp?.pmPeak.grade ?? '',
    wp?.pmPeak.hEff !== null && wp?.pmPeak.hEff !== undefined
      ? wp.pmPeak.hEff.toFixed(1)
      : '',
    wp?.evening.grade ?? '',
    wp?.evening.hEff !== null && wp?.evening.hEff !== undefined
      ? wp.evening.hEff.toFixed(1)
      : '',
    weekendPeriods.saturday.morning.grade,
    weekendPeriods.saturday.morning.hEff !== null
      ? weekendPeriods.saturday.morning.hEff.toFixed(1)
      : '',
    weekendPeriods.saturday.midday.grade,
    weekendPeriods.saturday.midday.hEff !== null
      ? weekendPeriods.saturday.midday.hEff.toFixed(1)
      : '',
    weekendPeriods.saturday.evening.grade,
    weekendPeriods.saturday.evening.hEff !== null
      ? weekendPeriods.saturday.evening.hEff.toFixed(1)
      : '',
    weekendPeriods.sunday.morning.grade,
    weekendPeriods.sunday.morning.hEff !== null
      ? weekendPeriods.sunday.morning.hEff.toFixed(1)
      : '',
    weekendPeriods.sunday.midday.grade,
    weekendPeriods.sunday.midday.hEff !== null
      ? weekendPeriods.sunday.midday.hEff.toFixed(1)
      : '',
    weekendPeriods.sunday.evening.grade,
    weekendPeriods.sunday.evening.hEff !== null
      ? weekendPeriods.sunday.evening.hEff.toFixed(1)
      : '',
    `WD ${input.dates.weekday}; Sat ${input.dates.saturday}; Sun ${input.dates.sunday}`,
    input.specVersion,
    `${siteOrigin}/trip/${encodeURIComponent(input.originSlug)}/${encodeURIComponent(input.destSlug)}`,
  ];
  return buildCsv(headers, [row]);
}

/** Flat changelog event fields required for CSV export on `/changes`. */
export interface ChangesCsvRow {
  date: string;
  tier: 1 | 2 | 3 | 4;
  category: string;
  kind: string;
  title: string;
  agency: string;
  region?: string;
  period?: string;
  driverDay?: string;
  before?: string;
  after?: string;
  prevHEff?: number | null;
  nextHEff?: number | null;
  deltaHEff?: number | null;
  prevDate?: string;
  nextDate?: string;
  trigger: string;
  href: string;
}

/** Builds an RFC 4180 CSV export for filtered changelog events on `/changes`. */
export function buildChangesCsv(
  rows: readonly ChangesCsvRow[],
  siteOrigin = 'https://waitgrade.org',
): string {
  const headers = [
    'Date_UTC',
    'Tier',
    'Category',
    'Kind',
    'Subject',
    'Agency',
    'Region',
    'Period',
    'Driver_Day',
    'Before_Grade',
    'After_Grade',
    'Prev_HEff_min',
    'Next_HEff_min',
    'Delta_HEff_min',
    'Prev_Date',
    'Next_Date',
    'Trigger',
    'URL',
  ];
  const csvRows = rows.map((r) => [
    r.date,
    r.tier,
    r.category,
    r.kind,
    r.title,
    r.agency,
    r.region ?? '',
    r.period ?? '',
    r.driverDay ?? '',
    r.before ?? '',
    r.after ?? '',
    r.prevHEff !== null && r.prevHEff !== undefined
      ? r.prevHEff.toFixed(1)
      : '',
    r.nextHEff !== null && r.nextHEff !== undefined
      ? r.nextHEff.toFixed(1)
      : '',
    r.deltaHEff !== null && r.deltaHEff !== undefined
      ? r.deltaHEff.toFixed(1)
      : '',
    r.prevDate ?? '',
    r.nextDate ?? '',
    r.trigger,
    r.href.startsWith('http') ? r.href : `${siteOrigin}${r.href}`,
  ]);
  return buildCsv(headers, csvRows);
}

/** Builds an RFC 4180 CSV export summarizing all lines in an agency report card. */
export function buildAgencyLinesCsv(
  report: AgencyReportSnapshot,
  siteOrigin = 'https://waitgrade.org',
  linesOverride?: readonly AgencyLineSummary[],
): string {
  const snapshotDates = `WD ${report.dates.weekday}; Sat ${report.dates.saturday}; Sun ${report.dates.sunday}`;
  const headers = [
    'Feed_ID',
    'Agency',
    'Line_Slug',
    'Route',
    'Long_Name',
    'Mode',
    'Tier',
    'Route_Length_km',
    'Tier_Distance_km',
    'Stops',
    'Regular_Stops',
    'Excluded_Stops',
    'Part_Week_Stops',
    'Hubs_WD_Grade',
    'Hubs_WD_HEff_min',
    'Hubs_WE_Grade',
    'Hubs_WE_HEff_min',
    'Floor_WD_Grade',
    'Floor_WD_HEff_min',
    'Floor_WE_Grade',
    'Floor_WE_HEff_min',
    'Floor_Stop',
    'Equity_Spread',
    'Peak_Midday_Skew',
    'Peak_WD_Grade',
    'Midday_WD_Grade',
    'Weekend_Cliff',
    'Part_Week',
    'Snapshot_Dates',
    'Line_URL',
  ];
  const lines = linesOverride ?? report.lines;
  const rows = lines.map((line) => [
    report.feedId,
    report.agencyName,
    line.lineSlug,
    line.shortName,
    line.longName ?? '',
    line.mode,
    line.tier,
    line.routeLengthKm.toFixed(1),
    line.tierDistanceKm.toFixed(1),
    line.stopCount,
    line.regularStopCount,
    line.excludedStopCount,
    line.partWeekStopCount,
    line.hubsWdGrade,
    line.hubsWdHEff !== null ? line.hubsWdHEff.toFixed(1) : '',
    line.hubsWeGrade,
    line.hubsWeHEff !== null ? line.hubsWeHEff.toFixed(1) : '',
    line.floorWdGrade,
    line.floorWdHEff !== null ? line.floorWdHEff.toFixed(1) : '',
    line.floorWeGrade,
    line.floorWeHEff !== null ? line.floorWeHEff.toFixed(1) : '',
    line.floorStopName ?? '',
    line.equitySpread,
    line.peakMiddaySkew !== null ? line.peakMiddaySkew.toFixed(2) : '',
    line.peakWdGrade,
    line.middayWdGrade,
    line.isWeekendCliff ? 'Yes' : 'No',
    line.isPartWeek ? 'Yes' : 'No',
    snapshotDates,
    `${siteOrigin}/line/${encodeURIComponent(report.feedId)}/${encodeURIComponent(line.lineSlug)}`,
  ]);
  return buildCsv(headers, rows);
}

/** Builds an RFC 4180 CSV export of ordered stop grades along a single transit line. */
export function buildLineStopsCsv(
  line: LineReportSnapshot,
  siteOrigin = 'https://waitgrade.org',
): string {
  const snapshotDates = `WD ${line.dates.weekday}; Sat ${line.dates.saturday}; Sun ${line.dates.sunday}`;
  const lineUrl = `${siteOrigin}/line/${encodeURIComponent(line.feedId)}/${encodeURIComponent(line.lineSlug)}`;
  const headers = [
    'Feed_ID',
    'Agency',
    'Line_Slug',
    'Route',
    'Order',
    'Stop_Code',
    'Stop_Slug',
    'Stop_Name',
    'WD_Grade',
    'WD_HEff_min',
    'WE_Grade',
    'WE_HEff_min',
    'Sat_Grade',
    'Sat_HEff_min',
    'Sun_Grade',
    'Sun_HEff_min',
    'WD_Trips_Dir_A',
    'WD_Trips_Dir_B',
    'WE_Trips',
    'Sat_Trips',
    'Sun_Trips',
    'Direction_Rule',
    'Terminus',
    'Major_Hub',
    'Floor_Stop',
    'Excluded_From_Floor',
    'Excluded_From_WD_Floor',
    'Part_Week',
    'Weekend_Cliff',
    'Snapshot_Dates',
    'Station_URL',
    'Line_URL',
  ];
  const rows = line.stops.map((stop) => [
    line.feedId,
    line.agencyName,
    line.lineSlug,
    line.shortName,
    stop.order,
    stop.stopCode ?? '',
    stop.stopSlug,
    stop.stopName,
    stop.wdGrade,
    stop.wdHEff !== null ? stop.wdHEff.toFixed(1) : '',
    stop.weGrade,
    stop.weHEff !== null ? stop.weHEff.toFixed(1) : '',
    stop.satGrade,
    stop.satHEff !== null ? stop.satHEff.toFixed(1) : '',
    stop.sunGrade,
    stop.sunHEff !== null ? stop.sunHEff.toFixed(1) : '',
    stop.wdTripsDirA,
    stop.wdTripsDirB,
    stop.weTrips,
    stop.satTrips,
    stop.sunTrips,
    stop.directionRule,
    stop.isTerminus ? 'Yes' : 'No',
    stop.isMajorHub ? 'Yes' : 'No',
    stop.isFloorStop ? 'Yes' : 'No',
    stop.excludedFromFloor ? 'Yes' : 'No',
    stop.excludedFromWdFloor ? 'Yes' : 'No',
    stop.isPartWeek ? 'Yes' : 'No',
    stop.isWeekendCliff ? 'Yes' : 'No',
    snapshotDates,
    `${siteOrigin}/station/${encodeURIComponent(stop.stopSlug)}`,
    lineUrl,
  ]);
  return buildCsv(headers, rows);
}
