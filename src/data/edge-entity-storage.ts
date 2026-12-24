import {
  entityIndexSchema,
  geoIndexSchema,
  geoRegionStopsSchema,
} from '../core/snapshot-schemas.js';
import type {
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  RegionId,
} from '../core/types.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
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
    const raw = await loadEdgeJson<unknown>(request, 'entity-index.json');
    if (raw === null) {
      return null;
    }
    const parsed = entityIndexSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path: 'entity-index.json',
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const idx = raw as EntityIndex;
    cachedEntityIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
    return idx;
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
    const raw = await loadEdgeJson<unknown>(request, 'geo/index.json');
    if (raw === null) {
      return null;
    }
    const parsed = geoIndexSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path: 'geo/index.json',
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const idx = raw as GeoIndex;
    cachedGeoIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
    return idx;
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
  const path = `geo/${clean}.stops.json`;
  const promise = (async () => {
    const raw = await loadEdgeJson<unknown>(request, path);
    if (raw === null) {
      return null;
    }
    const parsed = geoRegionStopsSchema.safeParse(raw);
    if (!parsed.success) {
      logEdgeEvent('r2_json_validation_error', {
        path,
        issueCount: parsed.error.issues.length,
      });
      return null;
    }
    const data = raw as GeoRegionStopsFile;
    cachedGeoRegionStops.set(clean, {
      value: data,
      expiresAt: Date.now() + ISOLATE_TTL_MS,
    });
    return data;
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
