//! Byte-size caps for compiled JSON snapshot artifacts emitted under `public/data/v1/`.
//!
//! Static assets deployed through Cloudflare Workers Static Assets have a 25 MiB
//! per-file limit, while edge hot-path indexes (`meta.json`, `client-index.json`,
//! `geo/index.json`, and `ids/<00..3f>.json`) stay tightly bounded per ADR 0009.
//! Partitioned ID bucket and location page caps live in `id_buckets.rs` and
//! `location_pages.rs`.

/// Maximum byte size of a per-station snapshot (`stations/<slug>.json`).
pub const STATION_SNAPSHOT_MAX_BYTES: usize = 350 * 1024;

/// Maximum byte size of a per-trip corridor snapshot (`trips/<key>.json`).
pub const TRIP_SNAPSHOT_MAX_BYTES: usize = 250 * 1024;

/// Maximum byte size of the build-time/offline site index (`index.json`).
/// Stays below the 25 MiB Cloudflare Workers Static Assets per-file limit while
/// accommodating combined frequent-bus and international rail feeds.
pub const INDEX_JSON_MAX_BYTES: usize = 24 * 1024 * 1024;

/// Maximum byte size of a regional client search shard (`regions/<region>.search.json`).
pub const REGION_SEARCH_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Maximum byte size of the edge hot-path client bootstrap index (`client-index.json`).
pub const CLIENT_INDEX_MAX_BYTES: usize = 500 * 1024;

/// Maximum byte size of a regional geo stop shard (`geo/<region>.stops.json`).
pub const GEO_STOPS_MAX_BYTES: usize = 4 * 1024 * 1024;

/// Maximum byte size of a regional geo places shard (`geo/<region>.places.json`).
pub const GEO_PLACES_MAX_BYTES: usize = 150 * 1024;

/// Maximum byte size of the edge hot-path geo lookup index (`geo/index.json`).
pub const GEO_INDEX_MAX_BYTES: usize = 50 * 1024;

/// Maximum byte size of the agencies directory summary (`agencies.json`).
pub const AGENCIES_DIR_MAX_BYTES: usize = 250 * 1024;

/// Maximum byte size of the build-time/fallback entity index (`entity-index.json`).
/// Live edge lookups use the 64-bucket `ids/<00..3f>.json` shards (ADR 0009).
pub const ENTITY_INDEX_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Maximum byte size of the offline route map (`feed-routes.json`) consumed by
/// `scripts/changelog-diff.ts`.
pub const FEED_ROUTES_MAX_BYTES: usize = 1024 * 1024;

/// Maximum byte size of a per-agency report snapshot (`agencies/<feed>.json`).
pub const AGENCY_REPORT_MAX_BYTES: usize = 1024 * 1024;

/// Maximum byte size of a per-line report snapshot (`lines/<feed>/<line>.json`).
pub const LINE_REPORT_MAX_BYTES: usize = 120 * 1024;
