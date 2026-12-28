/**
 * Deterministic synthetic GTFS feed payloads for offline PR fixtures.
 * All identifiers, station names, and schedules are fictional so no real
 * agency schedule binaries are ever committed to Git.
 */

import type {SyntheticFeedId} from './synthetic-config.js';

export {
  SYNTHETIC_FEED_IDS,
  SYNTHETIC_REGION_ID,
  SYNTHETIC_TARGET_DATE,
  buildSyntheticExportedConfig,
  type SyntheticFeedId,
} from './synthetic-config.js';
export {buildZipArchive} from './synthetic-zip-archive.js';

type CsvRow = ReadonlyArray<string | number>;
type CsvTable = Array<Array<string | number>>;
type StopPattern = ReadonlyArray<{stopId: string; offsetMin: number}>;

function fmtTime(totalMin: number): string {
  const h = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const m = String(totalMin % 60).padStart(2, '0');
  return `${h}:${m}:00`;
}

function csv(rows: readonly CsvRow[]): string {
  return `${rows.map((r) => r.join(',')).join('\n')}\n`;
}

function rangeMins(start: number, end: number, step: number): number[] {
  const out: number[] = [];
  for (let m = start; m <= end; m += step) {
    out.push(m);
  }
  return out;
}

function appendTrips(
  trips: CsvTable,
  stopTimes: CsvTable,
  prefix: string,
  routeId: string,
  serviceId: string,
  dir: 0 | 1,
  depMins: readonly number[],
  pattern: StopPattern,
): void {
  for (const [idx, dep] of depMins.entries()) {
    const tripId = `${prefix}_${serviceId}_d${dir}_${idx}`;
    trips.push([routeId, serviceId, tripId, `Dir ${dir}`, dir]);
    for (const [seq, st] of pattern.entries()) {
      const t = fmtTime(dep + st.offsetMin);
      stopTimes.push([tripId, t, t, st.stopId, seq + 1]);
    }
  }
}

const TRIPS_HDR = [
  'route_id',
  'service_id',
  'trip_id',
  'trip_headsign',
  'direction_id',
];
const STOP_TIMES_HDR = [
  'trip_id',
  'arrival_time',
  'departure_time',
  'stop_id',
  'stop_sequence',
];
const CALENDAR_TXT = csv([
  [
    'service_id',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
    'start_date',
    'end_date',
  ],
  ['WD', 1, 1, 1, 1, 1, 0, 0, '20260101', '20271231'],
  ['WK', 0, 0, 0, 0, 0, 1, 1, '20260101', '20271231'],
]);

function baseGtfsTables(
  id: SyntheticFeedId,
  name: string,
  stops: readonly CsvRow[],
  routes: readonly CsvRow[],
  trips: CsvTable,
  stopTimes: CsvTable,
): Record<string, string> {
  return {
    'agency.txt': csv([
      ['agency_id', 'agency_name', 'agency_url', 'agency_timezone'],
      [id, name, `https://example.invalid/${id}`, 'America/Los_Angeles'],
    ]),
    'calendar.txt': CALENDAR_TXT,
    'stops.txt': csv([
      ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
      ...stops,
    ]),
    'routes.txt': csv([
      [
        'route_id',
        'agency_id',
        'route_short_name',
        'route_long_name',
        'route_type',
        'route_color',
        'route_text_color',
      ],
      ...routes,
    ]),
    'trips.txt': csv(trips),
    'stop_times.txt': csv(stopTimes),
  };
}

function buildRailFiles(): Record<string, string> {
  const trips: CsvTable = [TRIPS_HDR];
  const stopTimes: CsvTable = [STOP_TIMES_HDR];
  const wdLoc = [
    ...rangeMins(390, 540, 30),
    ...rangeMins(600, 900, 60),
    ...rangeMins(960, 1140, 30),
    ...rangeMins(1170, 1350, 60),
  ];
  const wdExp = [...rangeMins(420, 510, 45), ...rangeMins(990, 1110, 45)];
  const wkLoc = rangeMins(480, 1260, 60);
  const loc0 = [
    {stopId: 'SR1', offsetMin: 0},
    {stopId: 'SR2', offsetMin: 12},
    {stopId: 'SR3', offsetMin: 24},
  ];
  const loc1 = [
    {stopId: 'SR3', offsetMin: 0},
    {stopId: 'SR2', offsetMin: 12},
    {stopId: 'SR1', offsetMin: 24},
  ];
  const exp0 = [
    {stopId: 'SR1', offsetMin: 0},
    {stopId: 'SR3', offsetMin: 12},
  ];
  const exp1 = [
    {stopId: 'SR3', offsetMin: 0},
    {stopId: 'SR1', offsetMin: 12},
  ];
  const wk0 = [...loc0, {stopId: 'SR4', offsetMin: 36}];
  const wk1 = [
    {stopId: 'SR4', offsetMin: 0},
    {stopId: 'SR3', offsetMin: 12},
    {stopId: 'SR2', offsetMin: 24},
    {stopId: 'SR1', offsetMin: 36},
  ];

  appendTrips(trips, stopTimes, 'sr_loc', 'SR_LOC', 'WD', 0, wdLoc, loc0);
  appendTrips(trips, stopTimes, 'sr_loc', 'SR_LOC', 'WD', 1, wdLoc, loc1);
  appendTrips(trips, stopTimes, 'sr_exp', 'SR_EXP', 'WD', 0, wdExp, exp0);
  appendTrips(trips, stopTimes, 'sr_exp', 'SR_EXP', 'WD', 1, wdExp, exp1);
  appendTrips(trips, stopTimes, 'sr_wk', 'SR_LOC', 'WK', 0, wkLoc, wk0);
  appendTrips(trips, stopTimes, 'sr_wk', 'SR_LOC', 'WK', 1, wkLoc, wk1);

  return baseGtfsTables(
    'syn-rail',
    'Synthetic Regional Rail',
    [
      ['SR1', 'Alpha Central', 37.78, -122.41],
      ['SR2', 'Midtown Crossing', 37.76, -122.42],
      ['SR3', 'Beta Junction', 37.74, -122.43],
      ['SR4', 'Meadow Park', 37.72, -122.44],
    ],
    [
      ['SR_LOC', 'syn-rail', 'L', 'Local Line', 2, '1E40AF', 'FFFFFF'],
      ['SR_EXP', 'syn-rail', 'E', 'Express Line', 2, 'B91C1C', 'FFFFFF'],
    ],
    trips,
    stopTimes,
  );
}

function buildMetroFiles(): Record<string, string> {
  const trips: CsvTable = [TRIPS_HDR];
  const stopTimes: CsvTable = [STOP_TIMES_HDR];
  const deps = [
    ...rangeMins(0, 340, 20),
    ...rangeMins(360, 1320, 10),
    ...rangeMins(1340, 1420, 20),
  ];
  const p0 = [
    {stopId: 'SM1', offsetMin: 0},
    {stopId: 'SM2', offsetMin: 5},
    {stopId: 'SM3', offsetMin: 11},
  ];
  const p1 = [
    {stopId: 'SM3', offsetMin: 0},
    {stopId: 'SM2', offsetMin: 6},
    {stopId: 'SM1', offsetMin: 11},
  ];
  for (const svc of ['WD', 'WK'] as const) {
    appendTrips(trips, stopTimes, 'sm', 'SM_BLUE', svc, 0, deps, p0);
    appendTrips(trips, stopTimes, 'sm', 'SM_BLUE', svc, 1, deps, p1);
  }
  return baseGtfsTables(
    'syn-metro',
    'Synthetic Rapid Metro',
    [
      ['SM1', 'Alpha Central Metro', 37.7805, -122.4105],
      ['SM2', 'Harbor Plaza', 37.785, -122.4],
      ['SM3', 'Northgate', 37.795, -122.39],
    ],
    [['SM_BLUE', 'syn-metro', 'B', 'Blue Line', 1, '0284C7', 'FFFFFF']],
    trips,
    stopTimes,
  );
}

function buildBusFiles(): Record<string, string> {
  const trips: CsvTable = [TRIPS_HDR];
  const stopTimes: CsvTable = [STOP_TIMES_HDR];
  const deps = rangeMins(360, 1260, 12);
  const p0 = [
    {stopId: 'SB1', offsetMin: 0},
    {stopId: 'SB2', offsetMin: 7},
    {stopId: 'SB3', offsetMin: 14},
  ];
  const p1 = [
    {stopId: 'SB3', offsetMin: 0},
    {stopId: 'SB2', offsetMin: 7},
    {stopId: 'SB1', offsetMin: 14},
  ];
  for (const svc of ['WD', 'WK'] as const) {
    appendTrips(trips, stopTimes, 'sb', 'SB_10', svc, 0, deps, p0);
    appendTrips(trips, stopTimes, 'sb', 'SB_10', svc, 1, deps, p1);
  }
  return baseGtfsTables(
    'syn-bus',
    'Synthetic Local Bus',
    [
      ['SB1', 'Alpha Central Bus', 37.7802, -122.4098],
      ['SB2', 'Oak Ridge Stop', 37.775, -122.402],
      ['SB3', 'East Market', 37.77, -122.395],
    ],
    [['SB_10', 'syn-bus', '10', 'Crosstown 10', 3, '15803D', 'FFFFFF']],
    trips,
    stopTimes,
  );
}

/** Returns deterministic GTFS text file maps for all three synthetic feeds. */
export function buildSyntheticFeedFiles(): Record<
  SyntheticFeedId,
  Record<string, string>
> {
  return {
    'syn-rail': buildRailFiles(),
    'syn-metro': buildMetroFiles(),
    'syn-bus': buildBusFiles(),
  };
}
