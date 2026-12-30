import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {
  GeoIndex,
  GeoRegionStopsFile,
  RegionId,
} from '../../src/core/types.js';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  resolveCompilerBinary,
} from '../lib/cli-utils.js';
import {loadExportedConfig} from '../load-config.js';
import type {GeoBbox} from './build-boundaries.js';

/** Maximum distance in km from a metro stop for postal/city coverage. */
export const MAX_METRO_STOP_DIST_KM = 35;

/** Maximum distance in km from a national rail stop for postal/city coverage. */
export const MAX_NATIONAL_STOP_DIST_KM = 3.2;

/** Padding in degrees applied when testing region bounding box membership. */
export const METRO_BBOX_PAD_DEG = 0.25;

const EARTH_RADIUS_KM = 6371.0088;

/** All metro region IDs. */
export const METRO_REGIONS = new Set<RegionId>([
  'bay-area',
  'nyc',
  'chicago',
  'boston',
  'dc-baltimore',
  'philadelphia',
  'los-angeles',
  'toronto',
  'seattle',
  'montreal',
  'portland',
  'denver',
  'minneapolis',
  'atlanta',
  'san-diego',
  'vancouver',
  'ottawa',
]);

/** United States metro region IDs. */
export const US_METRO_REGIONS = new Set<RegionId>([
  'bay-area',
  'nyc',
  'chicago',
  'boston',
  'dc-baltimore',
  'philadelphia',
  'los-angeles',
  'seattle',
  'portland',
  'denver',
  'minneapolis',
  'atlanta',
  'san-diego',
]);

/** Canadian metro region IDs. */
export const CA_METRO_REGIONS = new Set<RegionId>([
  'toronto',
  'montreal',
  'vancouver',
  'ottawa',
]);

/** Indexed GTFS stop coordinate with its assigned region and metro flag. */
export interface StopPoint {
  region: RegionId;
  lat: number;
  lon: number;
  isMetro: boolean;
}

/** Loaded GTFS stop coordinates, region bboxes, and indexed city names. */
export interface LoadedGeoStopsContext {
  stops: StopPoint[];
  bboxes: Partial<Record<RegionId, GeoBbox>>;
  indexedCitiesByRegion: Map<RegionId, Set<string>>;
}

/** Rounds a coordinate to 5 decimal places without returning `-0`. */
export function round5(value: number): number {
  const r = Math.round(value * 100_000) / 100_000;
  return r === 0 ? 0 : r;
}

/** Returns true when `(lat, lon)` is a finite non-null-island geographic coordinate. */
export function isValidCoord(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6)
  );
}

/** Computes great-circle distance in kilometers between two WGS-84 coordinates. */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dp = (lat2 - lat1) * rad;
  const dl = (lon2 - lon1) * rad;
  const sinDp = Math.sin(dp * 0.5);
  const sinDl = Math.sin(dl * 0.5);
  const a = sinDp * sinDp + Math.cos(p1) * Math.cos(p2) * sinDl * sinDl;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Produces a lowercase ASCII URL/key slug from a place name. */
export function slugifyPlaceKey(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'place'
  );
}

/** Strips combining diacritical marks and trims surrounding whitespace. */
export function asciiFold(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Replaces tabs and newlines with single spaces and trims a TSV field value. */
export function cleanTsvField(raw: string): string {
  return raw.replace(/[\t\r\n]+/g, ' ').trim();
}

/** Compares two strings lexicographically by UTF-16 code units. */
export function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns true when `(lat, lon)` lies inside `bbox` expanded by `padDeg`. */
export function pointInPaddedBbox(
  lat: number,
  lon: number,
  bbox: GeoBbox,
  padDeg: number,
): boolean {
  return (
    lat >= bbox.minLat - padDeg &&
    lat <= bbox.maxLat + padDeg &&
    lon >= bbox.minLon - padDeg &&
    lon <= bbox.maxLon + padDeg
  );
}

function collectFromGeoDir(dir: string): LoadedGeoStopsContext {
  const idx = JSON.parse(
    readFileSync(join(dir, 'index.json'), 'utf-8'),
  ) as GeoIndex;
  const stops: StopPoint[] = [];
  const bboxes: Partial<Record<RegionId, GeoBbox>> = {};
  const indexedCitiesByRegion = new Map<RegionId, Set<string>>();

  for (const [regId, meta] of Object.entries(idx.regions)) {
    if (!meta) {
      continue;
    }
    const region = regId as RegionId;
    bboxes[region] = meta.bbox;
    const citySet = new Set<string>();
    indexedCitiesByRegion.set(region, citySet);

    const stopsPath = join(dir, '..', meta.stopsFile);
    if (!existsSync(stopsPath)) {
      continue;
    }
    const parsed = JSON.parse(
      readFileSync(stopsPath, 'utf-8'),
    ) as GeoRegionStopsFile;
    for (const s of parsed.stops) {
      if (isValidCoord(s.lat, s.lon)) {
        stops.push({
          region,
          lat: s.lat,
          lon: s.lon,
          isMetro: METRO_REGIONS.has(region),
        });
      }
      const cityNorm = asciiFold(s.city).toLowerCase();
      if (cityNorm) {
        citySet.add(cityNorm);
        const cityBase = cityNorm.split(',')[0]?.trim();
        if (cityBase) {
          citySet.add(cityBase);
        }
      }
    }
  }
  return {stops, bboxes, indexedCitiesByRegion};
}

/** Loads compiled stop coordinates from `public/data/v1/geo/`, assembling shards if needed. */
export function loadIndexedStopPoints(): LoadedGeoStopsContext {
  const geoDir = join(DEFAULT_DATA_V1_DIR, 'geo');
  if (existsSync(join(geoDir, 'index.json'))) {
    const ctx = collectFromGeoDir(geoDir);
    if (ctx.stops.length > 0) {
      return ctx;
    }
  }
  const feedsDir = join(DEFAULT_DATA_V1_DIR, 'feeds');
  if (!existsSync(feedsDir)) {
    throw new Error(
      'Missing compiled stop coordinates in public/data/v1/geo/ or public/data/v1/feeds/ — run `npm run pull:data` or `npm run compile:shards` first.',
    );
  }
  const tmpOut = mkdtempSync(join(tmpdir(), 'waitgrade-gazetteer-stops-'));
  try {
    const cfg = loadExportedConfig(REPO_ROOT);
    const cfgPath = join(tmpOut, 'exported-config.json');
    const outV1 = join(tmpOut, 'v1');
    writeFileSync(cfgPath, `${JSON.stringify(cfg)}\n`, 'utf-8');
    execFileSync(
      resolveCompilerBinary(),
      [
        'assemble',
        '--config',
        cfgPath,
        '--shards-dir',
        feedsDir,
        '--out',
        outV1,
      ],
      {cwd: REPO_ROOT, stdio: 'pipe'},
    );
    const ctx = collectFromGeoDir(join(outV1, 'geo'));
    if (ctx.stops.length === 0) {
      throw new Error('Assembled shards produced 0 stop coordinates');
    }
    return ctx;
  } finally {
    rmSync(tmpOut, {recursive: true, force: true});
  }
}

/** Indexes stop coordinates into a 1°×1° spatial hash grid. */
export function buildSpatialGrid(
  stops: readonly StopPoint[],
): Map<string, StopPoint[]> {
  const grid = new Map<string, StopPoint[]>();
  for (const s of stops) {
    const key = `${Math.floor(s.lat)}:${Math.floor(s.lon)}`;
    const bucket = grid.get(key);
    if (bucket) {
      bucket.push(s);
    } else {
      grid.set(key, [s]);
    }
  }
  return grid;
}

/** Finds the nearest covered region and stop distance for a US or Canadian coordinate. */
export function findCoveredPlaceRegion(
  lat: number,
  lon: number,
  country: 'US' | 'CA',
  grid: ReadonlyMap<string, StopPoint[]>,
  bboxes: Partial<Record<RegionId, GeoBbox>>,
  preferredRegion?: RegionId,
): {region: RegionId; distKm: number} | null {
  const allowedMetros = country === 'CA' ? CA_METRO_REGIONS : US_METRO_REGIONS;
  const cLat = Math.floor(lat);
  const cLon = Math.floor(lon);
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLonCells = Math.ceil(MAX_METRO_STOP_DIST_KM / (111.32 * cosLat));
  let bestMetro: {region: RegionId; distKm: number} | null = null;
  let bestNationalDist = Number.POSITIVE_INFINITY;
  let bestPreferredDist = Number.POSITIVE_INFINITY;

  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLon = -dLonCells; dLon <= dLonCells; dLon++) {
      const bucket = grid.get(`${cLat + dLat}:${cLon + dLon}`);
      if (!bucket) {
        continue;
      }
      for (const s of bucket) {
        if (s.isMetro) {
          if (!allowedMetros.has(s.region)) {
            continue;
          }
          const bbox = bboxes[s.region];
          if (bbox && !pointInPaddedBbox(lat, lon, bbox, METRO_BBOX_PAD_DEG)) {
            continue;
          }
          const d = haversineKm(lat, lon, s.lat, s.lon);
          if (d > MAX_METRO_STOP_DIST_KM) {
            continue;
          }
          if (
            preferredRegion &&
            s.region === preferredRegion &&
            d < bestPreferredDist
          ) {
            bestPreferredDist = d;
          }
          if (
            !bestMetro ||
            d < bestMetro.distKm - 1e-9 ||
            (Math.abs(d - bestMetro.distKm) <= 1e-9 &&
              s.region < bestMetro.region)
          ) {
            bestMetro = {region: s.region, distKm: d};
          }
        } else if (country === 'US') {
          const d = haversineKm(lat, lon, s.lat, s.lon);
          if (d <= MAX_NATIONAL_STOP_DIST_KM && d < bestNationalDist) {
            bestNationalDist = d;
          }
        }
      }
    }
  }
  if (preferredRegion && Number.isFinite(bestPreferredDist)) {
    return {region: preferredRegion, distKm: bestPreferredDist};
  }
  if (bestMetro) {
    return bestMetro;
  }
  if (country === 'US' && Number.isFinite(bestNationalDist)) {
    return {region: 'national', distKm: bestNationalDist};
  }
  return null;
}
