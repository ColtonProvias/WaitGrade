//! Byte-size caps for compiled JSON snapshot artifacts emitted under `public/data/v1/`.
//!
//! Public static assets deployed through Cloudflare Workers Static Assets have a
//! 25 MiB per-file limit, while edge hot-path indexes (`meta.json`,
//! `client-index.json`, `geo/index.json`, and `ids/<00..3f>.json`) stay tightly
//! bounded per ADR 0009. `index.json` is excluded from Static Assets and stored
//! privately in R2 (and locally for build-time SSG). Partitioned ID bucket and
//! location page caps live in `id_buckets.rs` and `location_pages.rs`.

/// Maximum byte size of the private build-time/R2 site index (`index.json`).
/// Decoupled from the 25 MiB Workers Static Assets per-file limit (pruned
/// post-build by `scripts/prune-private-static-assets.ts` and blocked from
/// `env.ASSETS` fallback) while remaining a bounded sanity cap until #365
/// retires it.
pub const INDEX_JSON_MAX_BYTES: usize = 128 * 1024 * 1024;

/// Maximum byte size of a regional client search shard (`regions/<region>.search.json`).
pub const REGION_SEARCH_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Maximum byte size of the edge hot-path client bootstrap index (`client-index.json`).
pub const CLIENT_INDEX_MAX_BYTES: usize = 500 * 1024;

/// Maximum byte size of a regional geo stop shard (`geo/<region>.stops.json`).
/// Matches `REGION_SEARCH_MAX_BYTES` and `LOCATION_PAGE_MAX_BYTES` while
/// staying well below the 25 MiB Workers Static Assets per-file limit,
/// accommodating multi-feed frequent-bus regional shards such as
/// `geo/france.stops.json` (4.55 MB observed) until spatial tiling (#363) and
/// region splitting (#419) land.
pub const GEO_STOPS_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Maximum byte size of a regional geo places shard (`geo/<region>.places.json`).
pub const GEO_PLACES_MAX_BYTES: usize = 256 * 1024;

/// Maximum byte size of the edge hot-path geo lookup index (`geo/index.json`).
pub const GEO_INDEX_MAX_BYTES: usize = 50 * 1024;

/// Maximum byte size of the agencies directory summary (`agencies.json`).
pub const AGENCIES_DIR_MAX_BYTES: usize = 250 * 1024;

/// Maximum byte size of the build-time/fallback entity index (`entity-index.json`).
/// Observed at 2.14 MB across 75 feeds / 5,098 routes; matches
/// `REGION_SEARCH_MAX_BYTES`, `GEO_STOPS_MAX_BYTES`, and `LOCATION_PAGE_MAX_BYTES`
/// while staying far below the 25 MiB Workers Static Assets per-file limit.
/// Live edge lookups use partitioned `ids/<hex>.json` shards (ADR 0009).
pub const ENTITY_INDEX_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Maximum byte size of the offline route map (`feed-routes.json`) consumed by
/// `scripts/changelog-diff.ts`.
pub const FEED_ROUTES_MAX_BYTES: usize = 1024 * 1024;

/// Maximum byte size of a per-agency report snapshot (`agencies/<feed>.json`).
pub const AGENCY_REPORT_MAX_BYTES: usize = 1024 * 1024;
