import {unzipSync} from 'fflate';
import {
  hubTransferPenaltyMin,
  inferFeedIdFromName,
  normalizeFeedService,
} from '../design-system/service-lines.js';
import {computeHEff, mod1440, roundTo} from './headway.js';
import {buildOdSummary, filterAndScoreItineraries} from './pareto.js';
import {
  formatDisplayGrade,
  gradeForHEff,
  pickWorseDay,
  tierForDistance,
} from './tiers.js';
import type {
  DisplayGrade,
  DistanceTier,
  HeadwayMetrics,
  Itinerary,
  ModeCode,
  OdDayEvaluation,
  OdSummary,
} from './types.js';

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

const NEEDED_GTFS_FILES = new Set([
  'feed_info.txt',
  'routes.txt',
  'stops.txt',
  'trips.txt',
  'stop_times.txt',
  'calendar.txt',
  'calendar_dates.txt',
  'transfers.txt',
  'shapes.txt',
]);

/** Representative service date and active service IDs for a day bucket. */
export interface RepresentativeDayInfo {
  date: string;
  tripCount: number;
  services: Set<string>;
}

/** Selected representative weekday, Saturday, and Sunday dates for a feed. */
export type RepresentativeDatesMap = Record<
  'weekday' | 'saturday' | 'sunday',
  RepresentativeDayInfo
>;

/** Canonical physical station name, coordinates, and optional standard-time UTC offset. */
export interface CanonicalStationMeta {
  name: string;
  lat: number;
  lon: number;
  tzOffsetMin?: number;
}

/** Parsed GTFS route metadata from `routes.txt`. */
export interface RouteMeta {
  routeId: string;
  shortName: string;
  longName: string;
  routeType: string;
  color: string;
}

/** Parsed GTFS trip metadata from `trips.txt`. */
export interface TripMeta {
  tripId: string;
  routeId: string;
  serviceId: string;
  shapeId: string;
  directionId: string;
}

/** Normalized stop-time tuple within a trip sequence. */
export interface TripStopTuple {
  seq: number;
  canonId: string;
  arrMin: number;
  depMin: number;
  rawStopId: string;
  pickupType?: number;
  dropOffType?: number;
  hasTime?: boolean;
  shapeDist?: number;
}

/** Single-day origin-destination evaluation output from a full GTFS feed. */
export interface OdEvalResult {
  origin: string;
  destination: string;
  originId: string;
  destinationId: string;
  distanceKm: number;
  distanceSource: string;
  tier: DistanceTier;
  directOnly: OdDayEvaluation;
  withTransfers: OdDayEvaluation;
  directCandidates: Itinerary[];
  transferCandidates: Itinerary[];
}

/** Multi-day origin-destination evaluation summary from a full GTFS feed. */
export interface OdSummarizeResult {
  feed: string;
  origin: string;
  destination: string;
  originId: string;
  destinationId: string;
  distanceKm: number;
  distanceSource: string;
  tier: DistanceTier;
  weekday: {
    date: string;
    withTransfers: OdDayEvaluation;
    directOnly: OdDayEvaluation;
  };
  saturday: {
    date: string;
    withTransfers: OdDayEvaluation;
    directOnly: OdDayEvaluation;
  };
  sunday: {
    date: string;
    withTransfers: OdDayEvaluation;
    directOnly: OdDayEvaluation;
  };
  summary: OdSummary;
}

/**
 * Computes great-circle Haversine distance in kilometers between two WGS-84 coordinates.
 * Mirrors `haversine_km` in `crates/waitgrade-core/src/headway.rs`.
 */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const r = 6371.0088;
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dp = (lat2 - lat1) * rad;
  const dl = (lon2 - lon1) * rad;
  const a =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * r * Math.asin(Math.min(1.0, Math.sqrt(a)));
}

/**
 * Parses a GTFS `HH:MM:SS` time string (including post-midnight `>= 24:00:00`) into
 * fractional minutes since service-day midnight, returning `null` if blank or malformed.
 */
export function parseGtfsTime(ts: string): number | null {
  const s = ts.trim();
  if (!s) {
    return null;
  }
  const parts = s.split(':');
  if (parts.length !== 3) {
    return null;
  }
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  const sec = Number.parseFloat(parts[2]);
  if (Number.isNaN(h) || Number.isNaN(m) || Number.isNaN(sec)) {
    return null;
  }
  return h * 60.0 + m + sec / 60.0;
}

/**
 * Generates deduplicated, ascending departures modulo 1440 from `[untilMin, headwayMin]` blocks.
 * Steps from `startHm` until `endHm` (inclusive) using the first block whose `untilMin` exceeds
 * the current timestamp.
 */
export function makePiecewiseDepartures(
  startHm: readonly [number, number],
  endHm: readonly [number, number],
  blocks: ReadonlyArray<readonly [number, number]>,
): number[] {
  const set = new Set<number>();
  let cur = startHm[0] * 60.0 + startHm[1];
  const stop = endHm[0] * 60.0 + endHm[1];
  let bIdx = 0;
  while (cur <= stop + 1e-6) {
    set.add(roundTo(mod1440(cur), 2));
    while (bIdx < blocks.length - 1 && cur >= blocks[bIdx][0]) {
      bIdx++;
    }
    cur += blocks[bIdx][1];
  }
  return Array.from(set).sort((a, b) => a - b);
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  const len = line.length;
  let i = 0;
  let field = '';
  let inQuotes = false;

  while (i < len) {
    const ch = line.charCodeAt(i);
    if (inQuotes) {
      if (ch === 34) {
        if (i + 1 < len && line.charCodeAt(i + 1) === 34) {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += line[i];
      i++;
    } else {
      if (ch === 44) {
        fields.push(field.trim());
        field = '';
        i++;
      } else if (ch === 34 && field.trim().length === 0) {
        field = '';
        inQuotes = true;
        i++;
      } else {
        field += line[i];
        i++;
      }
    }
  }
  fields.push(field.trim());
  return fields;
}

function forEachCsvRow(
  bytes: Uint8Array | undefined,
  onRow: (row: string[], colIdx: Record<string, number>) => void,
): void {
  if (!bytes || bytes.length === 0) {
    return;
  }

  const decoder = new TextDecoder('utf-8');
  const chunkSize = 2 * 1024 * 1024;
  let offset = 0;
  let carry = '';
  let colIdx: Record<string, number> | null = null;

  const processLine = (rawLine: string, isFirst: boolean) => {
    let line = rawLine;
    if (line.endsWith('\r')) {
      line = line.slice(0, -1);
    }
    if (isFirst && line.charCodeAt(0) === 0xfeff) {
      line = line.slice(1);
    }
    if (!line.trim()) {
      return;
    }

    const cols = parseCsvLine(line);
    if (colIdx === null) {
      colIdx = {};
      for (let idx = 0; idx < cols.length; idx++) {
        colIdx[cols[idx].trim()] = idx;
      }
      return;
    }
    onRow(cols, colIdx);
  };

  let isFirstLine = true;
  while (offset < bytes.length) {
    const end = Math.min(bytes.length, offset + chunkSize);
    const slice = bytes.subarray(offset, end);
    const text = carry + decoder.decode(slice, {stream: end < bytes.length});
    offset = end;

    let lineStart = 0;
    let nl = text.indexOf('\n', lineStart);
    while (nl !== -1) {
      processLine(text.slice(lineStart, nl), isFirstLine);
      isFirstLine = false;
      lineStart = nl + 1;
      nl = text.indexOf('\n', lineStart);
    }
    carry = text.slice(lineStart);
  }
  if (carry.length > 0) {
    processLine(carry, isFirstLine);
  }
}

function parseYmdUtc(ymd: string): number {
  const clean = ymd.trim();
  const y = Number.parseInt(clean.slice(0, 4), 10);
  const m = Number.parseInt(clean.slice(4, 6), 10);
  const d = Number.parseInt(clean.slice(6, 8), 10);
  return Date.UTC(y, m - 1, d);
}

function parseIsoUtc(iso: string): number {
  const [y, m, d] = iso.split('-').map((v) => Number.parseInt(v, 10));
  return Date.UTC(y, m - 1, d);
}

function formatUtcIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatUtcYmd(ms: number): string {
  const iso = formatUtcIso(ms);
  return iso.replace(/-/g, '');
}

function medianNumber(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Route inclusion, exclusion, and BRT classification options for GTFS feeds. */
export interface RouteFilterOptions {
  railOnly?: boolean;
  excludeRouteTypes?: readonly string[];
  includeRouteIds?: readonly string[];
  includeRouteShortNames?: readonly string[];
  brtRouteIds?: readonly string[];
  brtRouteShortNames?: readonly string[];
}

/**
 * Maps standard (0–12) and extended GTFS `route_type` codes to WaitGrade {@link ModeCode}.
 * Falls back to `fallback` when `routeType` is unrecognized or blank.
 * Mirrors `route_type_to_mode` in `tools/gtfs-compiler/src/gtfs.rs`.
 */
export function routeTypeToMode(
  routeType: string,
  fallback: ModeCode,
): ModeCode {
  const t = routeType.trim();
  if (t === '101' || t === '102') {
    return 'HSR';
  }
  if (
    t === '1' ||
    t === '400' ||
    t === '401' ||
    t === '402' ||
    t === '403' ||
    t === '404' ||
    t === '405'
  ) {
    return 'METRO';
  }
  if (
    t === '0' ||
    t === '5' ||
    t === '6' ||
    t === '7' ||
    t === '12' ||
    (t.length === 3 && t.startsWith('9')) ||
    (t.length === 4 && (t.startsWith('13') || t.startsWith('14')))
  ) {
    return 'LRT';
  }
  if (t === '4' || t === '1000' || t === '1200') {
    return 'FERRY';
  }
  if (t === '2' || (t.length === 3 && t.startsWith('1'))) {
    return 'RAIL';
  }
  if (t === '3' || t === '11' || (t.length === 3 && t.startsWith('7'))) {
    return 'BUS';
  }
  return fallback;
}

/**
 * Evaluates route eligibility and BRT mode overrides identically to the Rust GTFS compiler
 * (`tools/gtfs-compiler/src/gtfs.rs`). Forced inclusions and BRT overrides supersede
 * `excludeRouteTypes` and `railOnly` bus filtering.
 */
export class GtfsRouteFilter {
  readonly railOnly: boolean;
  readonly excludeRouteTypes: ReadonlySet<string> | null;
  readonly includeRouteIds: ReadonlySet<string>;
  readonly includeRouteShortNames: ReadonlySet<string>;
  readonly brtRouteIds: ReadonlySet<string>;
  readonly brtRouteShortNames: ReadonlySet<string>;

  constructor(opts: RouteFilterOptions = {}) {
    const toSet = (list?: readonly string[]) =>
      new Set((list ?? []).map((s) => s.trim()).filter(Boolean));
    this.railOnly = opts.railOnly ?? true;
    this.excludeRouteTypes = opts.excludeRouteTypes
      ? new Set(opts.excludeRouteTypes.map((s) => s.trim()))
      : null;
    this.includeRouteIds = toSet(opts.includeRouteIds);
    this.includeRouteShortNames = toSet(opts.includeRouteShortNames);
    this.brtRouteIds = toSet(opts.brtRouteIds);
    this.brtRouteShortNames = toSet(opts.brtRouteShortNames);
  }

  static isBusRouteType(rt: string): boolean {
    const t = rt.trim();
    return t === '3' || t === '11' || (t.length === 3 && t.startsWith('7'));
  }

  isBrt(routeId: string, shortName: string): boolean {
    return (
      this.brtRouteIds.has(routeId.trim()) ||
      this.brtRouteShortNames.has(shortName.trim())
    );
  }

  isForceIncluded(routeId: string, shortName: string): boolean {
    return (
      this.isBrt(routeId, shortName) ||
      this.includeRouteIds.has(routeId.trim()) ||
      this.includeRouteShortNames.has(shortName.trim())
    );
  }

  isExcluded(routeId: string, shortName: string, routeType: string): boolean {
    if (this.isForceIncluded(routeId, shortName)) {
      return false;
    }
    const rt = routeType.trim();
    if (this.excludeRouteTypes !== null) {
      return this.excludeRouteTypes.has(rt);
    }
    if (this.railOnly) {
      return GtfsRouteFilter.isBusRouteType(rt);
    }
    return false;
  }

  resolveMode(
    routeId: string,
    shortName: string,
    routeType: string,
    fallback: ModeCode,
  ): ModeCode {
    if (this.isBrt(routeId, shortName)) {
      return 'BRT';
    }
    return routeTypeToMode(routeType, fallback);
  }
}

const STANDARD_IANA_TZ_OFFSETS: Record<string, number> = {
  'America/New_York': -300,
  'America/Detroit': -300,
  'America/Toronto': -300,
  'America/Montreal': -300,
  'America/Indiana/Indianapolis': -300,
  'America/Kentucky/Louisville': -300,
  'US/Eastern': -300,
  'Canada/Eastern': -300,
  'America/Chicago': -360,
  'America/Menominee': -360,
  'America/Winnipeg': -360,
  'America/Indiana/Knox': -360,
  'America/Indiana/Tell_City': -360,
  'US/Central': -360,
  'Canada/Central': -360,
  'America/Denver': -420,
  'America/Boise': -420,
  'America/Phoenix': -420,
  'America/Edmonton': -420,
  'US/Mountain': -420,
  'US/Arizona': -420,
  'Canada/Mountain': -420,
  'America/Los_Angeles': -480,
  'America/Vancouver': -480,
  'US/Pacific': -480,
  'Canada/Pacific': -480,
  'America/Anchorage': -540,
  'America/Juneau': -540,
  'America/Sitka': -540,
  'America/Nome': -540,
  'America/Yakutat': -540,
  'Pacific/Honolulu': -600,
  'America/Halifax': -240,
  'America/Moncton': -240,
  'America/St_Johns': -210,
  'Asia/Tokyo': 540,
  'Europe/London': 0,
  'Europe/Paris': 60,
  'Europe/Berlin': 60,
  'Europe/Amsterdam': 60,
  'Europe/Brussels': 60,
  'Europe/Zurich': 60,
  'Europe/Madrid': 60,
  'Europe/Rome': 60,
  UTC: 0,
  'Etc/UTC': 0,
};

/** Maps an IANA timezone name to its standard-time UTC offset in minutes. */
export function ianaToStandardOffsetMin(tz: string): number | null {
  const trimmed = tz.trim();
  if (!trimmed) {
    return null;
  }
  const direct = STANDARD_IANA_TZ_OFFSETS[trimmed];
  if (direct !== undefined) {
    return direct;
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: trimmed,
      timeZoneName: 'shortOffset',
    }).formatToParts(Date.UTC(2026, 0, 15, 12, 0, 0));
    const offsetPart =
      parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(offsetPart);
    if (m) {
      const sign = m[1] === '-' ? -1 : 1;
      const hrs = Number.parseInt(m[2], 10);
      const mins = Number.parseInt(m[3] ?? '0', 10);
      return sign * (hrs * 60 + mins);
    }
    if (offsetPart === 'GMT' || offsetPart === 'UTC') {
      return 0;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * In-memory GTFS `.zip` archive parser, calendar resolver, and WaitGrade corridor evaluator.
 * Streams only required `.txt` entries into memory, skipping excluded trips before scanning `stop_times.txt`.
 */
export class GtfsFeed {
  readonly name: string;
  readonly feedId: string;
  readonly railOnly: boolean;
  readonly excludeRouteTypes: ReadonlySet<string>;
  readonly routeFilter: GtfsRouteFilter;
  private hubTransferPenaltyCache: Map<string, number> | null = null;

  readonly stops = new Map<
    string,
    {
      stopId: string;
      stopName: string;
      lat: number;
      lon: number;
      locationType: string;
      parentStation: string;
      stopTimezone: string;
    }
  >();
  readonly canonicalMeta = new Map<string, CanonicalStationMeta>();
  readonly stopToCanon = new Map<string, string>();
  readonly routes = new Map<string, RouteMeta>();
  readonly trips = new Map<string, TripMeta>();
  readonly tripStops = new Map<string, TripStopTuple[]>();
  readonly shapeCumKm = new Map<
    string,
    Array<{lat: number; lon: number; cumKm: number}>
  >();
  readonly transfers: Array<{
    fromStopId: string;
    toStopId: string;
    minTransferTime: string;
  }> = [];
  readonly calendar: Array<{
    serviceId: string;
    startDate: string;
    endDate: string;
    days: [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  }> = [];
  readonly calendarDates = new Map<
    string,
    Array<{serviceId: string; exceptionType: string}>
  >();
  feedInfo: Record<string, string> = {};

  constructor(
    name: string,
    zipBytes: Uint8Array,
    options?: RouteFilterOptions & {
      feedId?: string;
    },
  ) {
    this.name = name;
    this.feedId = options?.feedId ?? inferFeedIdFromName(name);
    this.railOnly = options?.railOnly ?? true;
    this.routeFilter = new GtfsRouteFilter(options);
    this.excludeRouteTypes = new Set(
      options?.excludeRouteTypes ?? (this.railOnly ? ['3', '11'] : []),
    );
    this.load(zipBytes);
  }

  /** Computes or retrieves cached 4–9m station-size transfer penalty by canonical stop ID. */
  private getHubTransferPenalty(canonStopId: string): number {
    if (!this.hubTransferPenaltyCache) {
      const routeKeyId = new Map<string, string>();
      for (const r of this.routes.values()) {
        routeKeyId.set(
          r.routeId,
          normalizeFeedService(this.feedId, {
            id: r.routeId,
            shortName: r.shortName,
            longName: r.longName,
            mode: 'RAIL',
          }).key,
        );
      }
      const stopServices = new Map<string, Set<string>>();
      for (const [tid, stops] of this.tripStops.entries()) {
        const tMeta = this.trips.get(tid);
        if (!tMeta) {
          continue;
        }
        const svcKey = routeKeyId.get(tMeta.routeId) ?? tMeta.routeId;
        const seenAtStop = new Set<string>();
        for (const s of stops) {
          if (seenAtStop.has(s.canonId)) {
            continue;
          }
          seenAtStop.add(s.canonId);
          let set = stopServices.get(s.canonId);
          if (!set) {
            set = new Set<string>();
            stopServices.set(s.canonId, set);
          }
          set.add(svcKey);
        }
      }
      const cache = new Map<string, number>();
      for (const [cid, set] of stopServices.entries()) {
        cache.set(cid, hubTransferPenaltyMin(set.size));
      }
      this.hubTransferPenaltyCache = cache;
    }
    return this.hubTransferPenaltyCache.get(canonStopId) ?? 4;
  }

  private pickFileEntries(zipBytes: Uint8Array): Map<string, Uint8Array> {
    const rawEntries = unzipSync(zipBytes, {
      filter: (file) => {
        const base = file.name.split('/').pop()?.toLowerCase() ?? '';
        return NEEDED_GTFS_FILES.has(base);
      },
    });
    const out = new Map<string, Uint8Array>();
    for (const [entryPath, data] of Object.entries(rawEntries)) {
      const base = entryPath.split('/').pop()?.toLowerCase() ?? '';
      if (!NEEDED_GTFS_FILES.has(base)) {
        continue;
      }
      if (!out.has(base)) {
        out.set(base, data);
      }
    }
    return out;
  }

  private load(zipBytes: Uint8Array): void {
    const files = this.pickFileEntries(zipBytes);

    // 1. feed_info.txt
    forEachCsvRow(files.get('feed_info.txt'), (row, cols) => {
      if (Object.keys(this.feedInfo).length > 0) {
        return;
      }
      for (const [k, idx] of Object.entries(cols)) {
        this.feedInfo[k] = row[idx] ?? '';
      }
    });

    // 2. routes.txt
    forEachCsvRow(files.get('routes.txt'), (row, cols) => {
      const routeId = row[cols['route_id']] ?? '';
      if (!routeId) {
        return;
      }
      this.routes.set(routeId, {
        routeId,
        shortName: row[cols['route_short_name']] ?? '',
        longName: row[cols['route_long_name']] ?? '',
        routeType: row[cols['route_type']] ?? '',
        color: row[cols['route_color']] ?? '',
      });
    });

    // 3. stops.txt
    forEachCsvRow(files.get('stops.txt'), (row, cols) => {
      const stopId = row[cols['stop_id']] ?? '';
      if (!stopId) {
        return;
      }
      const lat = Number.parseFloat(row[cols['stop_lat']] ?? '0');
      const lon = Number.parseFloat(row[cols['stop_lon']] ?? '0');
      const stopTimezone = (row[cols['stop_timezone']] ?? '').trim();
      this.stops.set(stopId, {
        stopId,
        stopName: row[cols['stop_name']] ?? stopId,
        lat: Number.isNaN(lat) ? 0 : lat,
        lon: Number.isNaN(lon) ? 0 : lon,
        locationType: (row[cols['location_type']] ?? '').trim(),
        parentStation: (row[cols['parent_station']] ?? '').trim(),
        stopTimezone,
      });
    });

    for (const s of this.stops.values()) {
      const resolveTzOffset = (rawTz: string): number | undefined => {
        const off = ianaToStandardOffsetMin(rawTz);
        return off === null ? undefined : off;
      };
      if (s.locationType === '1') {
        this.stopToCanon.set(s.stopId, s.stopId);
        const tzOffsetMin = resolveTzOffset(s.stopTimezone);
        this.canonicalMeta.set(s.stopId, {
          name: s.stopName,
          lat: s.lat,
          lon: s.lon,
          ...(tzOffsetMin !== undefined ? {tzOffsetMin} : {}),
        });
      } else {
        const cid = s.parentStation || s.stopId;
        this.stopToCanon.set(s.stopId, cid);
        const existingMeta = this.canonicalMeta.get(cid);
        if (!existingMeta) {
          const parent = this.stops.get(cid) ?? s;
          const tzStr = parent.stopTimezone || s.stopTimezone;
          const tzOffsetMin = resolveTzOffset(tzStr);
          this.canonicalMeta.set(cid, {
            name: parent.stopName,
            lat: parent.lat,
            lon: parent.lon,
            ...(tzOffsetMin !== undefined ? {tzOffsetMin} : {}),
          });
        } else if (existingMeta.tzOffsetMin === undefined && s.stopTimezone) {
          const tzOffsetMin = resolveTzOffset(s.stopTimezone);
          if (tzOffsetMin !== undefined) {
            existingMeta.tzOffsetMin = tzOffsetMin;
          }
        }
      }
    }

    // 4. trips.txt (skip bus/excluded route types before stop_times scan)
    const usedShapes = new Set<string>();
    forEachCsvRow(files.get('trips.txt'), (row, cols) => {
      const tripId = row[cols['trip_id']] ?? '';
      const routeId = row[cols['route_id']] ?? '';
      if (!tripId) {
        return;
      }
      const rm = this.routes.get(routeId);
      if (
        this.routeFilter.isExcluded(
          routeId,
          rm?.shortName ?? '',
          rm?.routeType ?? '',
        )
      ) {
        return;
      }
      const shapeId = (row[cols['shape_id']] ?? '').trim();
      if (shapeId) {
        usedShapes.add(shapeId);
      }
      this.trips.set(tripId, {
        tripId,
        routeId,
        serviceId: row[cols['service_id']] ?? '',
        shapeId,
        directionId: (row[cols['direction_id']] ?? '').trim(),
      });
    });

    // 5. stop_times.txt (stream line-by-line, skip unused trips immediately)
    forEachCsvRow(files.get('stop_times.txt'), (row, cols) => {
      const tripId = row[cols['trip_id']] ?? '';
      if (!this.trips.has(tripId)) {
        return;
      }

      let arr = parseGtfsTime(row[cols['arrival_time']] ?? '');
      let dep = parseGtfsTime(row[cols['departure_time']] ?? '');
      if (arr === null && dep !== null) {
        arr = dep;
      } else if (dep === null && arr !== null) {
        dep = arr;
      }
      const hasTime = arr !== null && dep !== null;

      const rawStopId = row[cols['stop_id']] ?? '';
      const canonId = this.stopToCanon.get(rawStopId) ?? rawStopId;
      const seq = Number.parseInt(row[cols['stop_sequence']] ?? '0', 10);
      const pickupType =
        (row[cols['pickup_type']] ?? '').trim() === '1' ? 1 : 0;
      const dropOffType =
        (row[cols['drop_off_type']] ?? '').trim() === '1' ? 1 : 0;
      const shapeDistRaw = Number.parseFloat(
        row[cols['shape_dist_traveled']] ?? '',
      );
      const shapeDist = Number.isFinite(shapeDistRaw)
        ? shapeDistRaw
        : undefined;

      let list = this.tripStops.get(tripId);
      if (!list) {
        list = [];
        this.tripStops.set(tripId, list);
      }
      list.push({
        seq,
        canonId,
        arrMin: arr ?? Number.NaN,
        depMin: dep ?? Number.NaN,
        rawStopId,
        pickupType,
        dropOffType,
        hasTime,
        ...(shapeDist !== undefined ? {shapeDist} : {}),
      });
    });

    for (const [tid, list] of this.tripStops.entries()) {
      list.sort((a, b) => a.seq - b.seq);
      // Drop leading/trailing untimed stops and linearly interpolate interior blank stop_times
      let firstTimed = -1;
      let lastTimed = -1;
      for (let i = 0; i < list.length; i++) {
        if (list[i].hasTime !== false) {
          if (firstTimed === -1) {
            firstTimed = i;
          }
          lastTimed = i;
        }
      }
      if (firstTimed === -1 || firstTimed === lastTimed) {
        this.tripStops.delete(tid);
        continue;
      }
      const trimmed =
        firstTimed > 0 || lastTimed < list.length - 1
          ? list.slice(firstTimed, lastTimed + 1)
          : list;
      let anchor = 0;
      while (anchor < trimmed.length - 1) {
        let next = anchor + 1;
        while (next < trimmed.length && trimmed[next].hasTime === false) {
          next++;
        }
        if (next - anchor > 1 && next < trimmed.length) {
          const tStart = trimmed[anchor].depMin;
          const tEnd = trimmed[next].arrMin;
          let useShape = true;
          let prevDist = trimmed[anchor].shapeDist;
          if (prevDist === undefined) {
            useShape = false;
          } else {
            for (let k = anchor + 1; k <= next; k++) {
              const d = trimmed[k].shapeDist;
              if (d === undefined || d < prevDist) {
                useShape = false;
                break;
              }
              prevDist = d;
            }
          }
          const dStart = trimmed[anchor].shapeDist ?? 0;
          const dEnd = trimmed[next].shapeDist ?? 0;
          const distSpan = dEnd - dStart;
          const idxSpan = next - anchor;
          for (let k = anchor + 1; k < next; k++) {
            const frac =
              useShape && distSpan > 1e-6
                ? ((trimmed[k].shapeDist ?? dStart) - dStart) / distSpan
                : (k - anchor) / idxSpan;
            const interp = tStart + frac * (tEnd - tStart);
            trimmed[k].arrMin = interp;
            trimmed[k].depMin = interp;
            trimmed[k].hasTime = true;
          }
        }
        anchor = next;
      }
      this.tripStops.set(tid, trimmed);
    }

    // 6. calendar.txt & calendar_dates.txt
    forEachCsvRow(files.get('calendar.txt'), (row, cols) => {
      const serviceId = row[cols['service_id']] ?? '';
      if (!serviceId) {
        return;
      }
      // Indexed by JS getUTCDay(): 0=Sun, 1=Mon, ..., 6=Sat
      this.calendar.push({
        serviceId,
        startDate: (row[cols['start_date']] ?? '').trim(),
        endDate: (row[cols['end_date']] ?? '').trim(),
        days: [
          row[cols['sunday']] === '1',
          row[cols['monday']] === '1',
          row[cols['tuesday']] === '1',
          row[cols['wednesday']] === '1',
          row[cols['thursday']] === '1',
          row[cols['friday']] === '1',
          row[cols['saturday']] === '1',
        ],
      });
    });

    forEachCsvRow(files.get('calendar_dates.txt'), (row, cols) => {
      const ds = (row[cols['date']] ?? '').trim();
      const serviceId = row[cols['service_id']] ?? '';
      const exceptionType = (row[cols['exception_type']] ?? '').trim();
      if (!ds || !serviceId) {
        return;
      }
      let list = this.calendarDates.get(ds);
      if (!list) {
        list = [];
        this.calendarDates.set(ds, list);
      }
      list.push({serviceId, exceptionType});
    });

    // 7. transfers.txt
    forEachCsvRow(files.get('transfers.txt'), (row, cols) => {
      const fromStopId = row[cols['from_stop_id']] ?? '';
      const toStopId = row[cols['to_stop_id']] ?? '';
      const minTransferTime = (row[cols['min_transfer_time']] ?? '').trim();
      if (fromStopId && toStopId) {
        this.transfers.push({fromStopId, toStopId, minTransferTime});
      }
    });

    // 8. shapes.txt (only shapes referenced by rail trips)
    if (usedShapes.size > 0 && files.has('shapes.txt')) {
      const rawShapes = new Map<
        string,
        Array<{seq: number; lat: number; lon: number}>
      >();
      forEachCsvRow(files.get('shapes.txt'), (row, cols) => {
        const shid = (row[cols['shape_id']] ?? '').trim();
        if (!usedShapes.has(shid)) {
          return;
        }
        const seq = Number.parseInt(row[cols['shape_pt_sequence']] ?? '0', 10);
        const lat = Number.parseFloat(row[cols['shape_pt_lat']] ?? '0');
        const lon = Number.parseFloat(row[cols['shape_pt_lon']] ?? '0');
        let arr = rawShapes.get(shid);
        if (!arr) {
          arr = [];
          rawShapes.set(shid, arr);
        }
        arr.push({seq, lat, lon});
      });

      for (const [shid, pts] of rawShapes.entries()) {
        pts.sort((a, b) => a.seq - b.seq);
        let cumKm = 0;
        const out: Array<{lat: number; lon: number; cumKm: number}> = [];
        for (let idx = 0; idx < pts.length; idx++) {
          if (idx > 0) {
            cumKm += haversineKm(
              pts[idx - 1].lat,
              pts[idx - 1].lon,
              pts[idx].lat,
              pts[idx].lon,
            );
          }
          out.push({lat: pts[idx].lat, lon: pts[idx].lon, cumKm});
        }
        this.shapeCumKm.set(shid, out);
      }
    }
  }

  activeServicesOnUtcMs(utcMs: number): Set<string> {
    const ds = formatUtcYmd(utcMs);
    const dow = new Date(utcMs).getUTCDay();
    const active = new Set<string>();
    for (const row of this.calendar) {
      if (row.startDate <= ds && ds <= row.endDate && row.days[dow]) {
        active.add(row.serviceId);
      }
    }
    for (const ex of this.calendarDates.get(ds) ?? []) {
      if (ex.exceptionType === '1') {
        active.add(ex.serviceId);
      } else if (ex.exceptionType === '2') {
        active.delete(ex.serviceId);
      }
    }
    return active;
  }

  pickRepresentativeDates(
    targetIsoDate = '2026-12-09',
  ): RepresentativeDatesMap {
    const dayMs = 86_400_000;
    const targetMs = parseIsoUtc(targetIsoDate);

    const allMs: number[] = [];
    for (const row of this.calendar) {
      if (row.startDate.length === 8) {
        allMs.push(parseYmdUtc(row.startDate));
      }
      if (row.endDate.length === 8) {
        allMs.push(parseYmdUtc(row.endDate));
      }
    }
    for (const ds of this.calendarDates.keys()) {
      if (ds.length === 8) {
        allMs.push(parseYmdUtc(ds));
      }
    }
    if (allMs.length === 0) {
      return {
        weekday: {date: targetIsoDate, tripCount: 0, services: new Set()},
        saturday: {date: targetIsoDate, tripCount: 0, services: new Set()},
        sunday: {date: targetIsoDate, tripCount: 0, services: new Set()},
      };
    }

    const minAll = Math.min(...allMs);
    const maxAll = Math.max(...allMs);
    let minD = Math.max(minAll, targetMs - 45 * dayMs);
    let maxD = Math.min(maxAll, targetMs + 90 * dayMs);
    if (minD > maxD) {
      minD = Math.max(minAll, maxAll - 90 * dayMs);
      maxD = maxAll;
    }

    const tripsPerSvc = new Map<string, number>();
    for (const t of this.trips.values()) {
      tripsPerSvc.set(t.serviceId, (tripsPerSvc.get(t.serviceId) ?? 0) + 1);
    }

    interface BucketItem {
      ms: number;
      tripCount: number;
      services: Set<string>;
    }
    const buckets: Record<'weekday' | 'saturday' | 'sunday', BucketItem[]> = {
      weekday: [],
      saturday: [],
      sunday: [],
    };
    const dowToLabel: Record<number, 'weekday' | 'saturday' | 'sunday'> = {
      3: 'weekday',
      6: 'saturday',
      0: 'sunday',
    };

    for (let cur = minD; cur <= maxD; cur += dayMs) {
      const label = dowToLabel[new Date(cur).getUTCDay()];
      if (!label) {
        continue;
      }
      const svcs = this.activeServicesOnUtcMs(cur);
      let cnt = 0;
      for (const s of svcs) {
        cnt += tripsPerSvc.get(s) ?? 0;
      }
      if (cnt > 0) {
        buckets[label].push({ms: cur, tripCount: cnt, services: svcs});
      }
    }

    if (buckets.weekday.length === 0) {
      for (const fallbackDow of [2, 4, 1, 5]) {
        for (let cur = minD; cur <= maxD; cur += dayMs) {
          if (new Date(cur).getUTCDay() !== fallbackDow) {
            continue;
          }
          const svcs = this.activeServicesOnUtcMs(cur);
          let cnt = 0;
          for (const s of svcs) {
            cnt += tripsPerSvc.get(s) ?? 0;
          }
          if (cnt > 0) {
            buckets.weekday.push({ms: cur, tripCount: cnt, services: svcs});
          }
        }
        if (buckets.weekday.length > 0) {
          break;
        }
      }
    }

    const chosen = {} as RepresentativeDatesMap;
    for (const label of ['weekday', 'saturday', 'sunday'] as const) {
      const items = buckets[label];
      if (items.length === 0) {
        chosen[label] = {
          date: formatUtcIso(targetMs),
          tripCount: 0,
          services: new Set(),
        };
        continue;
      }
      const sortedCounts = items.map((i) => i.tripCount).sort((a, b) => a - b);
      const refCnt =
        sortedCounts[Math.floor(((sortedCounts.length - 1) * 3) / 4)];
      const eligible = items.filter((i) => i.tripCount * 4 >= refCnt * 3);
      const pool = eligible.length === 0 ? items : eligible;

      const freq = new Map<number, number>();
      for (const item of pool) {
        freq.set(item.tripCount, (freq.get(item.tripCount) ?? 0) + 1);
      }
      let modalCnt = pool[0].tripCount;
      let bestFreq = -1;
      for (const [cnt, f] of freq.entries()) {
        if (f > bestFreq || (f === bestFreq && cnt > modalCnt)) {
          bestFreq = f;
          modalCnt = cnt;
        }
      }
      const matching = pool.filter((x) => x.tripCount === modalCnt);
      let best = matching[0];
      let bestDiff = Math.abs(best.ms - targetMs);
      for (const item of matching) {
        const diff = Math.abs(item.ms - targetMs);
        if (diff < bestDiff) {
          best = item;
          bestDiff = diff;
        }
      }
      chosen[label] = {
        date: formatUtcIso(best.ms),
        tripCount: best.tripCount,
        services: best.services,
      };
    }

    return chosen;
  }

  shapeDistanceKm(
    shapeId: string | undefined,
    origCid: string,
    destCid: string,
  ): number | null {
    if (!shapeId) {
      return null;
    }
    const pts = this.shapeCumKm.get(shapeId);
    const om = this.canonicalMeta.get(origCid);
    const dm = this.canonicalMeta.get(destCid);
    if (!pts || pts.length === 0 || !om || !dm) {
      return null;
    }

    let bestOIdx = 0;
    let bestODist = Number.POSITIVE_INFINITY;
    let bestDIdx = 0;
    let bestDDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dO = (p.lat - om.lat) ** 2 + (p.lon - om.lon) ** 2;
      if (dO < bestODist) {
        bestODist = dO;
        bestOIdx = i;
      }
      const dD = (p.lat - dm.lat) ** 2 + (p.lon - dm.lon) ** 2;
      if (dD < bestDDist) {
        bestDDist = dD;
        bestDIdx = i;
      }
    }

    const dist = Math.abs(pts[bestDIdx].cumKm - pts[bestOIdx].cumKm);
    const hav = haversineKm(om.lat, om.lon, dm.lat, dm.lon);
    if (hav > 0.2 && dist >= 1.0 * hav && dist <= 2.2 * hav) {
      return dist;
    }
    return null;
  }

  measureOdDistanceKm(
    origCid: string,
    destCid: string,
    sampleTrips: readonly string[],
  ): {distanceKm: number; source: string} {
    const om = this.canonicalMeta.get(origCid);
    const dm = this.canonicalMeta.get(destCid);
    if (!om || !dm) {
      throw new Error(
        `Unknown stop ID(s) in ${this.name}: ${origCid} -> ${destCid}`,
      );
    }
    const hav = haversineKm(om.lat, om.lon, dm.lat, dm.lon);
    const dists: number[] = [];
    const seenShapes = new Set<string>();
    for (const tid of sampleTrips) {
      const shid = this.trips.get(tid)?.shapeId;
      if (shid && !seenShapes.has(shid)) {
        seenShapes.add(shid);
        const d = this.shapeDistanceKm(shid, origCid, destCid);
        if (d !== null) {
          dists.push(d);
        }
        if (dists.length >= 5) {
          break;
        }
      }
    }
    if (dists.length > 0) {
      return {
        distanceKm: roundTo(medianNumber(dists), 2),
        source: 'shapes.txt',
      };
    }
    return {distanceKm: roundTo(1.2 * hav, 2), source: '1.2x_haversine'};
  }

  evaluateOd(
    origCid: string,
    destCid: string,
    dayInfo: RepresentativeDayInfo,
    options?: {
      allowTransfers?: boolean;
      routeIds?: ReadonlySet<string>;
      disableTransferPenalty?: boolean;
    },
  ): OdEvalResult {
    const allowTransfers = options?.allowTransfers ?? true;
    const disableTransferPenalty = options?.disableTransferPenalty ?? false;
    const routeIds = options?.routeIds;
    const svcs = dayInfo.services;

    const activeTids: string[] = [];
    for (const [tid, t] of this.trips.entries()) {
      if (!svcs.has(t.serviceId)) {
        continue;
      }
      if (routeIds && !routeIds.has(t.routeId)) {
        continue;
      }
      activeTids.push(tid);
    }

    const directItins: Itinerary[] = [];
    const sampleTids: string[] = [];
    for (const tid of activeTids) {
      const stops = this.tripStops.get(tid);
      if (!stops) {
        continue;
      }
      const oIdx = stops.findIndex((s) => s.canonId === origCid);
      if (oIdx === -1) {
        continue;
      }
      let dIdx = -1;
      for (let i = oIdx + 1; i < stops.length; i++) {
        if (stops[i].canonId === destCid) {
          dIdx = i;
          break;
        }
      }
      if (dIdx === -1) {
        continue;
      }
      const dep = stops[oIdx].depMin;
      const arr = stops[dIdx].arrMin;
      if (arr <= dep) {
        continue;
      }
      directItins.push({
        depMin: dep,
        arrMin: arr,
        isDirect: true,
        tripId: tid,
        routeId: this.trips.get(tid)?.routeId,
      });
      sampleTids.push(tid);
    }

    let {distanceKm, source: distSrc} = this.measureOdDistanceKm(
      origCid,
      destCid,
      sampleTids,
    );
    let tier = tierForDistance(distanceKm);

    const transferItins: Itinerary[] = [];
    if (allowTransfers) {
      const leg1ByHub = new Map<
        string,
        Array<{depO: number; arrH: number; tid: string; rawStop: string}>
      >();
      const leg2ByHub = new Map<
        string,
        Array<{depH: number; arrD: number; tid: string; rawStop: string}>
      >();

      for (const tid of activeTids) {
        const stops = this.tripStops.get(tid);
        if (!stops) {
          continue;
        }

        const oIdx = stops.findIndex((s) => s.canonId === origCid);
        if (oIdx !== -1) {
          const depO = stops[oIdx].depMin;
          for (let j = oIdx + 1; j < stops.length; j++) {
            const hubCid = stops[j].canonId;
            if (hubCid === destCid) {
              break;
            }
            let list = leg1ByHub.get(hubCid);
            if (!list) {
              list = [];
              leg1ByHub.set(hubCid, list);
            }
            list.push({
              depO,
              arrH: stops[j].arrMin,
              tid,
              rawStop: stops[j].rawStopId,
            });
          }
        }

        const dIdx = stops.findIndex((s) => s.canonId === destCid);
        if (dIdx !== -1) {
          const arrD = stops[dIdx].arrMin;
          for (let j = 0; j < dIdx; j++) {
            const hubCid = stops[j].canonId;
            if (hubCid === origCid) {
              continue;
            }
            let list = leg2ByHub.get(hubCid);
            if (!list) {
              list = [];
              leg2ByHub.set(hubCid, list);
            }
            list.push({
              depH: stops[j].depMin,
              arrD,
              tid,
              rawStop: stops[j].rawStopId,
            });
          }
        }
      }

      const minXferLookup = new Map<string, number>();
      for (const tr of this.transfers) {
        if (tr.minTransferTime) {
          minXferLookup.set(
            `${tr.fromStopId}|${tr.toStopId}`,
            Number.parseFloat(tr.minTransferTime) / 60.0,
          );
        }
      }

      for (const [hub, leg1s] of leg1ByHub.entries()) {
        const leg2sRaw = leg2ByHub.get(hub);
        if (!leg2sRaw) {
          continue;
        }
        const hubPen = disableTransferPenalty
          ? 0
          : this.getHubTransferPenalty(hub);
        const leg2s = [...leg2sRaw].sort((a, b) => a.depH - b.depH);
        for (const l1 of leg1s) {
          for (const l2 of leg2s) {
            if (l1.tid === l2.tid) {
              continue;
            }
            const wait = l2.depH - l1.arrH;
            if (wait < 0 || wait > 15.0) {
              continue;
            }
            const key = `${l1.rawStop}|${l2.rawStop}`;
            const explicitMin = minXferLookup.get(key);
            if (explicitMin === undefined && wait < 2.0) {
              continue;
            }
            if (explicitMin !== undefined && wait < explicitMin) {
              continue;
            }
            if (l2.arrD <= l1.depO) {
              continue;
            }
            transferItins.push({
              depMin: l1.depO,
              arrMin: l2.arrD,
              isDirect: false,
              tripId: `${l1.tid}->${l2.tid}`,
              transferPenaltyMin: hubPen,
            });
          }
        }
      }

      if (sampleTids.length === 0) {
        const om = this.canonicalMeta.get(origCid);
        const dm = this.canonicalMeta.get(destCid);
        if (om && dm) {
          distanceKm = roundTo(
            1.2 * haversineKm(om.lat, om.lon, dm.lat, dm.lon),
            2,
          );
          distSrc = '1.2x_haversine_xfer';
          tier = tierForDistance(distanceKm);
        }
      }
    }

    const directMetrics = filterAndScoreItineraries(directItins, tier).metrics;
    const combinedMetrics = allowTransfers
      ? filterAndScoreItineraries([...directItins, ...transferItins], tier)
          .metrics
      : directMetrics;

    return {
      origin: this.canonicalMeta.get(origCid)?.name ?? origCid,
      destination: this.canonicalMeta.get(destCid)?.name ?? destCid,
      originId: origCid,
      destinationId: destCid,
      distanceKm,
      distanceSource: distSrc,
      tier,
      directOnly: directMetrics,
      withTransfers: combinedMetrics,
      directCandidates: directItins,
      transferCandidates: transferItins,
    };
  }

  summarizeOd(
    origCid: string,
    destCid: string,
    repDates: RepresentativeDatesMap,
    options?: {
      allowTransfers?: boolean;
      routeIds?: ReadonlySet<string>;
      disableTransferPenalty?: boolean;
    },
  ): OdSummarizeResult {
    const wd = this.evaluateOd(origCid, destCid, repDates.weekday, options);
    const sat = this.evaluateOd(origCid, destCid, repDates.saturday, options);
    const sun = this.evaluateOd(origCid, destCid, repDates.sunday, options);

    return {
      feed: this.name,
      origin: wd.origin,
      destination: wd.destination,
      originId: origCid,
      destinationId: destCid,
      distanceKm: wd.distanceKm,
      distanceSource: wd.distanceSource,
      tier: wd.tier,
      weekday: {
        date: repDates.weekday.date,
        withTransfers: wd.withTransfers,
        directOnly: wd.directOnly,
      },
      saturday: {
        date: repDates.saturday.date,
        withTransfers: sat.withTransfers,
        directOnly: sat.directOnly,
      },
      sunday: {
        date: repDates.sunday.date,
        withTransfers: sun.withTransfers,
        directOnly: sun.directOnly,
      },
      summary: buildOdSummary(
        wd.withTransfers,
        sat.withTransfers,
        sun.withTransfers,
        wd.directOnly,
        sat.directOnly,
        sun.directOnly,
      ),
    };
  }

  /**
   * Evaluates per-station convenience across an entire corridor ordered North to South,
   * returning individual station rows plus 75th-percentile hub and 10th-percentile floor summaries.
   */
  evaluateLineStrip(params: {
    repDates: RepresentativeDatesMap;
    tier?: DistanceTier;
    tFastMin?: number;
    excludedStopIds?: ReadonlySet<string>;
    mainlineAnchorId?: string;
    majorStopIds?: ReadonlySet<string>;
    transfersMap?: Readonly<Record<string, string>>;
    slugMap?: Readonly<Record<string, string>>;
    startAnchorId?: string;
  }): {
    stations: LineStationRow[];
    mainlineSummary: LineCorridorSummary;
    fullSummary: LineCorridorSummary;
  } {
    const {
      repDates,
      tier = 'Regional',
      tFastMin = 37.0,
      excludedStopIds = new Set(['777402', '777403']),
      mainlineAnchorId = 'sj_diridon',
      majorStopIds = new Set<string>(),
      transfersMap = {},
      slugMap = {},
      startAnchorId = 'san_francisco',
    } = params;

    const usedCanons = new Set<string>();
    for (const stops of this.tripStops.values()) {
      for (const s of stops) {
        if (!excludedStopIds.has(s.canonId)) {
          usedCanons.add(s.canonId);
        }
      }
    }

    const ordered = Array.from(usedCanons).sort(
      (a, b) =>
        (this.canonicalMeta.get(b)?.lat ?? 0) -
        (this.canonicalMeta.get(a)?.lat ?? 0),
    );
    const anchorLat =
      this.canonicalMeta.get(mainlineAnchorId)?.lat ?? Number.NEGATIVE_INFINITY;

    const stations: LineStationRow[] = [];
    for (const cid of ordered) {
      const meta = this.canonicalMeta.get(cid);
      if (!meta) {
        continue;
      }
      const cleanName = meta.name
        .replace(' Caltrain Station', '')
        .replace(' Station', '');
      const isMainline = meta.lat >= anchorLat - 1e-5;
      const days = {} as Record<
        'weekday' | 'saturday' | 'sunday',
        LineDayStationStats
      >;

      for (const dayLabel of ['weekday', 'saturday', 'sunday'] as const) {
        const svcs = repDates[dayLabel].services;
        const nbDeps: number[] = [];
        const sbDeps: number[] = [];
        let nbTrips = 0;
        let sbTrips = 0;
        let totalNb = 0;
        let totalSb = 0;

        for (const [tid, t] of this.trips.entries()) {
          if (!svcs.has(t.serviceId)) {
            continue;
          }
          const stops = this.tripStops.get(tid);
          if (!stops || stops.length < 2) {
            continue;
          }
          const firstLat = this.canonicalMeta.get(stops[0].canonId)?.lat ?? 0;
          const lastLat =
            this.canonicalMeta.get(stops[stops.length - 1].canonId)?.lat ?? 0;
          const isNb = lastLat > firstLat;
          if (isNb) {
            totalNb++;
          } else {
            totalSb++;
          }

          for (let idx = 0; idx < stops.length; idx++) {
            if (stops[idx].canonId === cid) {
              if (idx < stops.length - 1) {
                if (isNb) {
                  nbDeps.push(mod1440(stops[idx].depMin));
                  nbTrips++;
                } else {
                  sbDeps.push(mod1440(stops[idx].depMin));
                  sbTrips++;
                }
              }
              break;
            }
          }
        }

        const resNb = computeHEff(nbDeps, tFastMin, tier);
        const resSb = computeHEff(sbDeps, tFastMin, tier);
        const asymmetricTerminal =
          Math.min(nbTrips, sbTrips) < 0.6 * Math.max(nbTrips, sbTrips);

        let chosen: HeadwayMetrics;
        let tripShare: number;
        if (asymmetricTerminal) {
          chosen = nbTrips >= sbTrips ? resNb : resSb;
          tripShare =
            nbTrips >= sbTrips
              ? nbTrips / Math.max(1, totalNb)
              : sbTrips / Math.max(1, totalSb);
        } else {
          const nbH = resNb.hEff ?? Number.POSITIVE_INFINITY;
          const sbH = resSb.hEff ?? Number.POSITIVE_INFINITY;
          chosen = nbH >= sbH ? resNb : resSb;
          tripShare = Math.min(
            nbTrips / Math.max(1, totalNb),
            sbTrips / Math.max(1, totalSb),
          );
        }

        days[dayLabel] = {
          hEff: chosen.hEff,
          grade: chosen.displayGrade,
          nbCount: nbTrips,
          sbCount: sbTrips,
          nbHEff: resNb.hEff,
          sbHEff: resSb.hEff,
          asymmetricTerminal,
          tripShare: roundTo(tripShare, 3),
          is247: chosen.is247,
        };
      }

      const wd = days.weekday;
      const sat = days.saturday;
      const sun = days.sunday;
      const wknd = pickWorseDay(sat, sun);
      const wkndGrade = (
        sat.is247 && sun.is247 ? wknd.grade : wknd.grade.replace('★', '')
      ) as DisplayGrade;

      let distKm = 0;
      let medDurFromStartMin = 0;
      if (cid !== startAnchorId && this.canonicalMeta.has(startAnchorId)) {
        const sampleTids: string[] = [];
        for (const [tid, stops] of this.tripStops.entries()) {
          let hasStart = false;
          let hasEnd = false;
          for (const s of stops) {
            if (s.canonId === startAnchorId) {
              hasStart = true;
            }
            if (s.canonId === cid) {
              hasEnd = true;
            }
          }
          if (hasStart && hasEnd) {
            sampleTids.push(tid);
            if (sampleTids.length >= 5) {
              break;
            }
          }
        }
        distKm = roundTo(
          this.measureOdDistanceKm(startAnchorId, cid, sampleTids).distanceKm,
          1,
        );
        const odStart = this.summarizeOd(startAnchorId, cid, repDates, {
          allowTransfers: false,
        });
        const dVal =
          odStart.weekday.withTransfers.medianDurMin ??
          odStart.saturday.withTransfers.medianDurMin ??
          odStart.sunday.withTransfers.medianDurMin ??
          0;
        medDurFromStartMin = Math.round(dVal);
      }

      stations.push({
        stationId: cid,
        slug: slugMap[cid],
        name: cleanName + (wd.tripShare < 0.05 ? '*' : ''),
        lat: roundTo(meta.lat, 5),
        lon: roundTo(meta.lon, 5),
        distKm,
        isMainline,
        isMajor: majorStopIds.has(cid),
        transfers: transfersMap[cid] ?? '',
        medDurFromStartMin,
        weekdayGrade: wd.grade,
        weekdayHEff: wd.hEff,
        weekendGrade: wkndGrade,
        weekendHEff: wknd.hEff,
        nbCountWd: wd.nbCount,
        sbCountWd: wd.sbCount,
        asymmetricTerminal: wd.asymmetricTerminal,
        excludeFromFloor: wd.tripShare < 0.05,
        days,
      });
    }

    const summarizeSubset = (subset: LineStationRow[]): LineCorridorSummary => {
      const wdVals = subset
        .filter((r) => !r.excludeFromFloor && r.weekdayHEff !== null)
        .map((r) => r.weekdayHEff as number)
        .sort((a, b) => a - b);
      const wkVals = subset
        .filter((r) => !r.excludeFromFloor && r.weekendHEff !== null)
        .map((r) => r.weekendHEff as number)
        .sort((a, b) => a - b);

      const p75 = (arr: number[]) =>
        arr.length
          ? arr[Math.max(0, Math.floor(0.25 * (arr.length - 1)))]
          : null;
      const p10 = (arr: number[]) =>
        arr.length
          ? arr[arr.length - Math.max(1, Math.floor(0.1 * arr.length))]
          : null;

      const hubH = p75(wdVals);
      const floorH = p10(wdVals);
      const wkHubH = p75(wkVals);
      const wkFloorH = p10(wkVals);

      return {
        hubHEff: hubH !== null ? roundTo(hubH, 2) : null,
        hubGrade:
          hubH !== null
            ? formatDisplayGrade(gradeForHEff(hubH, tier), false, 1)
            : '—',
        floorHEff: floorH !== null ? roundTo(floorH, 2) : null,
        floorGrade:
          floorH !== null
            ? formatDisplayGrade(gradeForHEff(floorH, tier), false, 1)
            : '—',
        wkndHubHEff: wkHubH !== null ? roundTo(wkHubH, 2) : null,
        wkndHubGrade:
          wkHubH !== null
            ? formatDisplayGrade(gradeForHEff(wkHubH, tier), false, 1)
            : '—',
        wkndFloorHEff: wkFloorH !== null ? roundTo(wkFloorH, 2) : null,
        wkndFloorGrade:
          wkFloorH !== null
            ? formatDisplayGrade(gradeForHEff(wkFloorH, tier), false, 1)
            : '—',
      };
    };

    return {
      stations,
      mainlineSummary: summarizeSubset(stations.filter((r) => r.isMainline)),
      fullSummary: summarizeSubset(stations),
    };
  }

  /**
   * Remaps canonical stop IDs (e.g., MTA/CTA transfer complexes or directional surface stops)
   * across stopToCanon, tripStops, and canonicalMeta, collapsing consecutive duplicate stops.
   */
  applyStopCanonicalMap(
    remap: ReadonlyMap<string, string>,
    nameOverrides?: ReadonlyMap<string, string>,
  ): void {
    if (remap.size === 0 && (!nameOverrides || nameOverrides.size === 0)) {
      return;
    }

    const resolveId = (cid: string): string => remap.get(cid) ?? cid;

    for (const [rawId, cid] of this.stopToCanon.entries()) {
      const target = resolveId(cid);
      if (target !== cid) {
        this.stopToCanon.set(rawId, target);
      }
    }

    for (const [srcId, targetId] of remap.entries()) {
      if (srcId === targetId) {
        continue;
      }
      if (!this.canonicalMeta.has(targetId)) {
        const srcMeta = this.canonicalMeta.get(srcId);
        if (srcMeta) {
          this.canonicalMeta.set(targetId, {...srcMeta});
        }
      }
      this.canonicalMeta.delete(srcId);
    }

    if (nameOverrides) {
      for (const [cid, nextName] of nameOverrides.entries()) {
        const meta = this.canonicalMeta.get(cid);
        if (meta && nextName) {
          meta.name = nextName;
        }
      }
    }

    for (const [tid, list] of this.tripStops.entries()) {
      const collapsed: TripStopTuple[] = [];
      for (const st of list) {
        const nextCid = resolveId(st.canonId);
        const prev = collapsed[collapsed.length - 1];
        if (prev && prev.canonId === nextCid) {
          prev.arrMin = Math.min(prev.arrMin, st.arrMin);
          prev.depMin = Math.max(prev.depMin, st.depMin);
        } else {
          collapsed.push({
            seq: st.seq,
            canonId: nextCid,
            arrMin: st.arrMin,
            depMin: st.depMin,
            rawStopId: st.rawStopId,
          });
        }
      }
      this.tripStops.set(tid, collapsed);
    }
    this.hubTransferPenaltyCache = null;
  }
}
