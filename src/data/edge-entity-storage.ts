import type {
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  RegionId,
} from '../core/types.js';
import {isValidSlug} from './edge-http.js';
import {ISOLATE_TTL_MS, loadEdgeJson} from './edge-resource-io.js';

let cachedEntityIndex: {
  value: EntityIndex;
  expiresAt: number;
} | null = null;
let entityIndexInFlight: Promise<EntityIndex | null> | null = null;

let cachedGeoIndex: {
  value: GeoIndex;
  expiresAt: number;
} | null = null;
let geoIndexInFlight: Promise<GeoIndex | null> | null = null;

const cachedGeoRegionStops = new Map<
  string,
  {value: GeoRegionStopsFile; expiresAt: number}
>();
const geoRegionStopsInFlight = new Map<
  string,
  Promise<GeoRegionStopsFile | null>
>();

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the canonical agency/line entity
 * and alias index (`v1/entity-index.json`), returning `null` when absent or malformed.
 */
export async function loadEdgeEntityIndex(
  request: Request,
): Promise<EntityIndex | null> {
  const now = Date.now();
  if (cachedEntityIndex && cachedEntityIndex.expiresAt > now) {
    return cachedEntityIndex.value;
  }
  if (entityIndexInFlight) {
    return entityIndexInFlight;
  }
  entityIndexInFlight = (async () => {
    const idx = await loadEdgeJson<EntityIndex>(request, 'entity-index.json');
    if (
      idx &&
      idx.schemaVersion === 1 &&
      typeof idx.agencies === 'object' &&
      idx.agencies !== null &&
      typeof idx.agencyAliases === 'object' &&
      idx.agencyAliases !== null &&
      typeof idx.lines === 'object' &&
      idx.lines !== null &&
      typeof idx.lineAliases === 'object' &&
      idx.lineAliases !== null
    ) {
      cachedEntityIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return idx;
    }
    return null;
  })().finally(() => {
    entityIndexInFlight = null;
  });
  return entityIndexInFlight;
}

/** Clears isolate-cached entity index (for unit tests). */
export function resetEdgeEntityIndexCache(): void {
  cachedEntityIndex = null;
  entityIndexInFlight = null;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the global spatial routing index
 * (`v1/geo/index.json`), deduplicating concurrent in-flight reads and returning `null`
 * when absent or malformed.
 */
export async function loadEdgeGeoIndex(
  request: Request,
): Promise<GeoIndex | null> {
  const now = Date.now();
  if (cachedGeoIndex && cachedGeoIndex.expiresAt > now) {
    return cachedGeoIndex.value;
  }
  if (geoIndexInFlight) {
    return geoIndexInFlight;
  }
  geoIndexInFlight = (async () => {
    const idx = await loadEdgeJson<GeoIndex>(request, 'geo/index.json');
    if (
      idx &&
      typeof idx.regions === 'object' &&
      idx.regions !== null &&
      typeof idx.zip3ToRegion === 'object' &&
      idx.zip3ToRegion !== null &&
      typeof idx.fsa1ToRegions === 'object' &&
      idx.fsa1ToRegions !== null
    ) {
      cachedGeoIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return idx;
    }
    return null;
  })().finally(() => {
    geoIndexInFlight = null;
  });
  return geoIndexInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) a regional spatial stop bundle
 * (`v1/geo/<region>.stops.json`), validating slug safety and deduplicating concurrent loads.
 */
export async function loadEdgeGeoRegionStops(
  request: Request,
  region: RegionId | string,
): Promise<GeoRegionStopsFile | null> {
  const clean = region.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const now = Date.now();
  const hit = cachedGeoRegionStops.get(clean);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const pending = geoRegionStopsInFlight.get(clean);
  if (pending) {
    return pending;
  }
  const promise = (async () => {
    const data = await loadEdgeJson<GeoRegionStopsFile>(
      request,
      `geo/${clean}.stops.json`,
    );
    if (data && typeof data.region === 'string' && Array.isArray(data.stops)) {
      cachedGeoRegionStops.set(clean, {
        value: data,
        expiresAt: Date.now() + ISOLATE_TTL_MS,
      });
      return data;
    }
    return null;
  })().finally(() => {
    if (geoRegionStopsInFlight.get(clean) === promise) {
      geoRegionStopsInFlight.delete(clean);
    }
  });
  geoRegionStopsInFlight.set(clean, promise);
  return promise;
}

/** Clears isolate-cached geo index and regional stop bundles (for unit tests). */
export function resetEdgeGeoCache(): void {
  cachedGeoIndex = null;
  geoIndexInFlight = null;
  cachedGeoRegionStops.clear();
  geoRegionStopsInFlight.clear();
}
