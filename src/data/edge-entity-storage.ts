import {
  entityIndexSchema,
  geoIndexSchema,
  geoRegionStopsSchema,
  siteIndexSchema,
} from '../core/snapshot-schemas.js';
import type {
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  RegionId,
  SiteIndex,
} from '../core/types.js';
import {isValidSlug} from './edge-http.js';
import {createKeyedLoader, createSingletonLoader} from './edge-resource-io.js';

const indexLoader = createSingletonLoader<SiteIndex>(
  'index.json',
  siteIndexSchema,
);
const entityIndexLoader = createSingletonLoader<EntityIndex>(
  'entity-index.json',
  entityIndexSchema,
);
const geoIndexLoader = createSingletonLoader<GeoIndex>(
  'geo/index.json',
  geoIndexSchema,
);
const geoRegionStopsLoader = createKeyedLoader<GeoRegionStopsFile>({
  pathForKey: (region) => `geo/${region}.stops.json`,
  schema: geoRegionStopsSchema,
  validateKey: isValidSlug,
});

/** Loads and isolate-caches `SiteIndex` alongside its fetch timestamp (`loadedAt`). */
export const loadEdgeIndexWithMeta = indexLoader.load;

/** Loads and isolate-caches (`ISOLATE_TTL_MS`) the global WaitGrade directory index. */
export const loadEdgeIndex = indexLoader.loadValue;

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the canonical agency/line entity
 * and alias index (`v1/entity-index.json`), returning `null` when absent or malformed.
 */
export const loadEdgeEntityIndex = entityIndexLoader.loadValue;

/** Clears isolate-cached entity index (for unit tests). */
export function resetEdgeEntityIndexCache(): void {
  entityIndexLoader.reset();
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the global spatial routing index
 * (`v1/geo/index.json`), deduplicating concurrent in-flight reads and returning `null`
 * when absent or malformed.
 */
export const loadEdgeGeoIndex = geoIndexLoader.loadValue;

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) a regional spatial stop bundle
 * (`v1/geo/<region>.stops.json`), validating slug safety and deduplicating concurrent loads.
 */
export function loadEdgeGeoRegionStops(
  request: Request,
  region: RegionId | string,
): Promise<GeoRegionStopsFile | null> {
  return geoRegionStopsLoader.load(request, region);
}

/** Clears isolate-cached geo index and regional stop bundles (for unit tests). */
export function resetEdgeGeoCache(): void {
  geoIndexLoader.reset();
  geoRegionStopsLoader.reset();
}
