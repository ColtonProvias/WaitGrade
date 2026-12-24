import {z} from 'zod/mini';
import {SPEC_VERSION} from '../core/constants.js';
import type {
  GeoBbox,
  GeoIndex,
  GeoStopEntry,
  NearApiResponse,
  NearStopResult,
  RegionId,
} from '../core/types.js';
import {loadEdgeGeoIndex, loadEdgeGeoRegionStops} from './edge-storage.js';

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;

/** Default straight-line search radius in meters (`0.5 mi`). */
export const NEAR_DEFAULT_RADIUS_M = 800;

/** Minimum supported search radius in meters. */
export const NEAR_MIN_RADIUS_M = 400;

/** Maximum supported search radius in meters. */
export const NEAR_MAX_RADIUS_M = 3200;

/** Step size in meters when snapping `radius_m`. */
export const NEAR_RADIUS_STEP_M = 100;

/** Maximum number of in-radius stops returned by `/api/v1/near`. */
export const NEAR_MAX_STOPS = 25;

/** Maximum number of fallback outside-radius stops returned when `stops` is empty. */
export const NEAR_OUTSIDE_LIMIT = 5;

/** Bounding-box padding in decimal degrees (~28 km latitude) for metro edge matching. */
export const NEAR_METRO_BBOX_PAD_DEG = 0.25;

/** Maximum straight-line proximity in meters (`2 mi` + quantization margin) for `national`-only fallback coverage. */
export const NEAR_NATIONAL_MAX_PROXIMITY_M = NEAR_MAX_RADIUS_M + 150;

/** Honest straight-line distance caveat returned in `/api/v1/near`. */
export const NEAR_BARRIER_CAVEAT =
  'Distances are straight-line (“as the crow flies”). Highways, rail tracks, rivers, or missing sidewalks can make the real walk much longer—check a walking map before relying on a stop.';

/** Validated and quantized `/api/v1/near` query parameters. */
export type ParsedNearQuery =
  | {ok: true; lat: number; lon: number; radiusM: number}
  | {ok: false; error: string};

interface ScoredStop {
  stop: GeoStopEntry;
  distanceM: number;
}

/**
 * Quantizes a coordinate to 3 decimal places (`~110 m`) and normalizes `-0` to `0`.
 */
export function quantizeCoord3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Snaps `radius_m` to `[400, 3200]` in steps of `100` m, defaulting to `800` m
 * when omitted or non-finite.
 */
export function snapNearRadiusM(raw: string | null | undefined): number {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return NEAR_DEFAULT_RADIUS_M;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return NEAR_DEFAULT_RADIUS_M;
  }
  const clamped = Math.min(
    NEAR_MAX_RADIUS_M,
    Math.max(NEAR_MIN_RADIUS_M, parsed),
  );
  return Math.round(clamped / NEAR_RADIUS_STEP_M) * NEAR_RADIUS_STEP_M;
}

function requiredParam(name: string) {
  const error = `Missing required query parameter: ${name}`;
  return z
    .string({error})
    .check(z.refine((value) => value.trim() !== '', {error}));
}

function coordinate(name: string, limit: number) {
  const error = `Parameter ${name} must be a finite number in [-${limit}, ${limit}]`;
  return z.coerce
    .number({error})
    .check(z.minimum(-limit, {error}), z.maximum(limit, {error}));
}

// Both coordinates must be present before either is range-checked, so a missing `lon`
// is reported ahead of an invalid `lat`.
const nearPresenceSchema = z.object({
  lat: requiredParam('lat'),
  lon: requiredParam('lon'),
});
const nearCoordinateSchema = z.object({
  lat: coordinate('lat', 90),
  lon: coordinate('lon', 180),
});

/**
 * Validates, quantizes (`~110 m`), and snaps query parameters for `GET /api/v1/near`.
 */
export function parseNearQueryParams(params: URLSearchParams): ParsedNearQuery {
  const present = nearPresenceSchema.safeParse({
    lat: params.get('lat'),
    lon: params.get('lon'),
  });
  if (!present.success) {
    return {ok: false, error: present.error.issues[0].message};
  }
  const coords = nearCoordinateSchema.safeParse(present.data);
  if (!coords.success) {
    return {ok: false, error: coords.error.issues[0].message};
  }
  return {
    ok: true,
    lat: quantizeCoord3(coords.data.lat),
    lon: quantizeCoord3(coords.data.lon),
    radiusM: snapNearRadiusM(params.get('radius_m')),
  };
}

/**
 * Computes straight-line Haversine distance in rounded integer meters between two WGS84 coordinates.
 */
export function haversineDistanceM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a =
    sinLat * sinLat +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(EARTH_RADIUS_M * c);
}

function pointInPaddedBbox(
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

function toNearStopResult(
  stop: GeoStopEntry,
  distanceM: number,
): NearStopResult {
  return {
    slug: stop.slug,
    code: stop.code,
    name: stop.name,
    city: stop.city,
    location: stop.location,
    region: stop.region,
    lat: stop.lat,
    lon: stop.lon,
    modes: stop.modes,
    services: stop.services,
    feeds: stop.feeds,
    ...(stop.wdGrade !== undefined ? {wdGrade: stop.wdGrade} : {}),
    ...(stop.weGrade !== undefined ? {weGrade: stop.weGrade} : {}),
    ...(stop.wdHEff !== undefined ? {wdHEff: stop.wdHEff} : {}),
    ...(stop.weHEff !== undefined ? {weHEff: stop.weHEff} : {}),
    weekdayTrips: stop.weekdayTrips,
    distanceM,
  };
}

function compareScoredStops(a: ScoredStop, b: ScoredStop): number {
  return (
    a.distanceM - b.distanceM ||
    b.stop.weekdayTrips - a.stop.weekdayTrips ||
    a.stop.slug.localeCompare(b.stop.slug)
  );
}

function insertTopBounded(
  list: ScoredStop[],
  candidate: ScoredStop,
  limit: number,
): void {
  const existingIdx = list.findIndex(
    (item) => item.stop.slug === candidate.stop.slug,
  );
  if (existingIdx !== -1) {
    if (compareScoredStops(candidate, list[existingIdx]) < 0) {
      list[existingIdx] = candidate;
      list.sort(compareScoredStops);
    }
    return;
  }
  if (
    list.length === limit &&
    compareScoredStops(candidate, list[limit - 1]) >= 0
  ) {
    return;
  }
  list.push(candidate);
  list.sort(compareScoredStops);
  if (list.length > limit) {
    list.length = limit;
  }
}

/**
 * Evaluates a straight-line nearby-station lookup against cached geo bundles, returning
 * `{unavailable: true}` if required geo index or region files cannot be loaded.
 */
export async function evaluateNearStops(
  request: Request,
  lat: number,
  lon: number,
  radiusM: number,
): Promise<
  | {unavailable: false; payload: NearApiResponse}
  | {unavailable: true; error: string}
> {
  const geoIndex = await loadEdgeGeoIndex(request);
  if (!geoIndex) {
    return {unavailable: true, error: 'Geo index unavailable'};
  }

  return evaluateNearStopsFromIndex(request, geoIndex, lat, lon, radiusM);
}

async function evaluateNearStopsFromIndex(
  request: Request,
  geoIndex: GeoIndex,
  lat: number,
  lon: number,
  radiusM: number,
): Promise<
  | {unavailable: false; payload: NearApiResponse}
  | {unavailable: true; error: string}
> {
  const matchedMetros: RegionId[] = [];
  for (const [regionKey, meta] of Object.entries(geoIndex.regions)) {
    const region = regionKey as RegionId;
    if (!meta || region === 'national' || region === 'japan') {
      continue;
    }
    if (pointInPaddedBbox(lat, lon, meta.bbox, NEAR_METRO_BBOX_PAD_DEG)) {
      matchedMetros.push(region);
    }
  }

  const nationalMeta = geoIndex.regions.national;
  const inNationalBbox =
    nationalMeta !== undefined &&
    pointInPaddedBbox(lat, lon, nationalMeta.bbox, NEAR_METRO_BBOX_PAD_DEG);

  const cosLat1 = Math.cos(lat * DEG_TO_RAD);
  const topInRadius: ScoredStop[] = [];
  const topOutside: ScoredStop[] = [];
  let metroLoadedCount = 0;

  const scoreStop = (stop: GeoStopEntry): number => {
    const dLat = (stop.lat - lat) * DEG_TO_RAD;
    const dLon = (stop.lon - lon) * DEG_TO_RAD;
    const sinLat = Math.sin(dLat * 0.5);
    const sinLon = Math.sin(dLon * 0.5);
    const a =
      sinLat * sinLat +
      cosLat1 * Math.cos(stop.lat * DEG_TO_RAD) * sinLon * sinLon;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(a < 1 ? 1 - a : 0));
    return Math.round(EARTH_RADIUS_M * c);
  };

  if (matchedMetros.length > 0) {
    const metroFiles = await Promise.all(
      matchedMetros.map((region) => loadEdgeGeoRegionStops(request, region)),
    );
    for (let i = 0; i < matchedMetros.length; i++) {
      const region = matchedMetros[i];
      const file = metroFiles[i];
      const expectedStops = geoIndex.regions[region]?.stopCount ?? 0;
      if (!file) {
        if (expectedStops === 0) {
          metroLoadedCount++;
        }
        continue;
      }
      metroLoadedCount++;
      for (const stop of file.stops) {
        const dist = scoreStop(stop);
        if (dist <= radiusM) {
          insertTopBounded(
            topInRadius,
            {stop, distanceM: dist},
            NEAR_MAX_STOPS,
          );
        } else if (topInRadius.length === 0) {
          insertTopBounded(
            topOutside,
            {stop, distanceM: dist},
            NEAR_OUTSIDE_LIMIT,
          );
        }
      }
    }

    if (metroLoadedCount === 0) {
      return {unavailable: true, error: 'Geo region stops unavailable'};
    }
  }

  let nationalMatched = false;
  if (inNationalBbox) {
    const nationalFile = await loadEdgeGeoRegionStops(request, 'national');
    if (!nationalFile) {
      if (matchedMetros.length === 0 && (nationalMeta?.stopCount ?? 0) > 0) {
        return {unavailable: true, error: 'Geo region stops unavailable'};
      }
    } else {
      for (const stop of nationalFile.stops) {
        const dist = scoreStop(stop);
        if (dist <= NEAR_NATIONAL_MAX_PROXIMITY_M) {
          nationalMatched = true;
          if (dist <= radiusM) {
            insertTopBounded(
              topInRadius,
              {stop, distanceM: dist},
              NEAR_MAX_STOPS,
            );
          } else if (topInRadius.length === 0) {
            insertTopBounded(
              topOutside,
              {stop, distanceM: dist},
              NEAR_OUTSIDE_LIMIT,
            );
          }
        }
      }
    }
  }

  const covered = matchedMetros.length > 0 || nationalMatched;
  if (!covered) {
    return {
      unavailable: false,
      payload: {
        specVersion: SPEC_VERSION,
        generatedAt: geoIndex.generatedAt,
        query: {lat, lon, radiusM},
        covered: false,
        distanceKind: 'straight-line',
        barrierCaveat: NEAR_BARRIER_CAVEAT,
        stops: [],
        outsideRadiusNearest: [],
      },
    };
  }

  const stops = topInRadius.map((entry) =>
    toNearStopResult(entry.stop, entry.distanceM),
  );
  const outsideRadiusNearest =
    stops.length === 0
      ? topOutside.map((entry) => toNearStopResult(entry.stop, entry.distanceM))
      : [];

  return {
    unavailable: false,
    payload: {
      specVersion: SPEC_VERSION,
      generatedAt: geoIndex.generatedAt,
      query: {lat, lon, radiusM},
      covered: true,
      distanceKind: 'straight-line',
      barrierCaveat: NEAR_BARRIER_CAVEAT,
      stops,
      outsideRadiusNearest,
    },
  };
}
