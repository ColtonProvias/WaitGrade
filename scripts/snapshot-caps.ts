/**
 * Byte-size caps for compiled JSON snapshot artifacts under `public/data/v1/`.
 *
 * Mirrors the authoritative Rust constants in
 * `tools/gtfs-compiler/src/snapshot_caps.rs` and
 * `tools/gtfs-compiler/src/id_buckets.rs`. Parity is verified by
 * `scripts/snapshot-caps.test.ts`.
 */

/** Maximum byte size of the private build-time/R2 site index (`index.json`). */
export const INDEX_JSON_MAX_BYTES = 128 * 1024 * 1024;

/** Maximum byte size of a regional client search shard (`regions/<region>.search.json`). */
export const REGION_SEARCH_MAX_BYTES = 8 * 1024 * 1024;

/** Maximum byte size of the edge hot-path client bootstrap index (`client-index.json`). */
export const CLIENT_INDEX_MAX_BYTES = 500 * 1024;

/** Maximum byte size of a regional geo stop shard (`geo/<region>.stops.json`). */
export const GEO_STOPS_MAX_BYTES = 8 * 1024 * 1024;

/** Maximum byte size of a regional geo places shard (`geo/<region>.places.json`). */
export const GEO_PLACES_MAX_BYTES = 256 * 1024;

/** Maximum byte size of the edge hot-path geo lookup index (`geo/index.json`). */
export const GEO_INDEX_MAX_BYTES = 50 * 1024;

/** Maximum byte size of a per-agency report snapshot (`agencies/<feed>.json`). */
export const AGENCY_REPORT_MAX_BYTES = 1024 * 1024;

/** Maximum byte size of the build-time/fallback entity index (`entity-index.json`). */
export const ENTITY_INDEX_MAX_BYTES = 8 * 1024 * 1024;

/** Maximum byte size of the compact site metadata file (`meta.json`). */
export const META_MAX_BYTES = 50 * 1024;

/** Maximum byte size of a partitioned ID lookup bucket (`ids/<hex>.json`). */
export const ID_BUCKET_MAX_BYTES = 512 * 1024;

/** Maximum byte size of the station importance sidecar (`station-importance.json`). */
export const STATION_IMPORTANCE_MAX_BYTES = 256 * 1024;

/** Maximum byte size of the featured trips sidecar (`featured-trips.json`). */
export const FEATURED_TRIPS_MAX_BYTES = 256 * 1024;
