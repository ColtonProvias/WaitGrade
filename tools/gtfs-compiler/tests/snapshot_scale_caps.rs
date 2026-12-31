#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeMap;

use serde_json::json;

use gtfs_compiler::id_buckets::{
    FEATURED_TRIPS_MAX_BYTES, ID_BUCKET_MAX_BYTES, META_MAX_BYTES, STATION_IMPORTANCE_MAX_BYTES,
};
use gtfs_compiler::snapshot_caps::{
    AGENCY_REPORT_MAX_BYTES, CLIENT_INDEX_MAX_BYTES, ENTITY_INDEX_MAX_BYTES, FEED_ROUTES_MAX_BYTES,
    GEO_INDEX_MAX_BYTES, GEO_PLACES_MAX_BYTES, GEO_STOPS_MAX_BYTES, INDEX_JSON_MAX_BYTES,
    REGION_SEARCH_MAX_BYTES,
};

#[test]
fn index_json_cap_is_decoupled_from_assets_limit_and_public_caps_stay_below() {
    const WORKERS_STATIC_ASSET_MAX_BYTES: usize = 25 * 1024 * 1024;
    const OBSERVED_INDEX_JSON_BYTES: usize = 24_431_821;

    const {
        assert!(INDEX_JSON_MAX_BYTES > WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(INDEX_JSON_MAX_BYTES > OBSERVED_INDEX_JSON_BYTES);

        assert!(REGION_SEARCH_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(GEO_STOPS_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(GEO_PLACES_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(ENTITY_INDEX_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(AGENCY_REPORT_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(FEED_ROUTES_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(CLIENT_INDEX_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(GEO_INDEX_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(ID_BUCKET_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(STATION_IMPORTANCE_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(FEATURED_TRIPS_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
        assert!(META_MAX_BYTES < WORKERS_STATIC_ASSET_MAX_BYTES);
    }
}

#[test]
fn edge_hot_path_caps_remain_tight() {
    const {
        assert!(META_MAX_BYTES <= 50 * 1024);
        assert!(STATION_IMPORTANCE_MAX_BYTES <= 256 * 1024);
        assert!(FEATURED_TRIPS_MAX_BYTES <= 256 * 1024);
        assert!(CLIENT_INDEX_MAX_BYTES <= 500 * 1024);
        assert!(GEO_INDEX_MAX_BYTES <= 50 * 1024);
        assert!(ID_BUCKET_MAX_BYTES <= 512 * 1024);
    }
}

#[test]
fn bus_and_rail_scale_caps_have_expected_headroom() {
    const OBSERVED_CHICAGO_GEO_STOPS_BYTES: usize = 2_401_891;
    const OBSERVED_FRANCE_GEO_STOPS_BYTES: usize = 4_550_801;
    const OBSERVED_ENTITY_INDEX_BYTES: usize = 2_142_090;
    const OBSERVED_NYC_GEO_PLACES_BYTES: usize = 147_419;
    const OBSERVED_SBB_AGENCY_REPORT_BYTES: usize = 484_942;

    assert_eq!(REGION_SEARCH_MAX_BYTES, 8 * 1024 * 1024);
    const {
        assert!(FEED_ROUTES_MAX_BYTES >= 1024 * 1024);
        assert!(ENTITY_INDEX_MAX_BYTES >= 8 * 1024 * 1024);
        assert!(ENTITY_INDEX_MAX_BYTES > OBSERVED_ENTITY_INDEX_BYTES);
        assert!(GEO_STOPS_MAX_BYTES >= 8 * 1024 * 1024);
        assert!(GEO_STOPS_MAX_BYTES > OBSERVED_CHICAGO_GEO_STOPS_BYTES);
        assert!(GEO_STOPS_MAX_BYTES > OBSERVED_FRANCE_GEO_STOPS_BYTES);
        assert!(GEO_PLACES_MAX_BYTES >= 256 * 1024);
        assert!(GEO_PLACES_MAX_BYTES > OBSERVED_NYC_GEO_PLACES_BYTES);
        assert!(AGENCY_REPORT_MAX_BYTES >= 1024 * 1024);
        assert!(AGENCY_REPORT_MAX_BYTES > OBSERVED_SBB_AGENCY_REPORT_BYTES);
        assert!(ID_BUCKET_MAX_BYTES == 512 * 1024);
    }
}

#[test]
fn five_hundred_thousand_stops_selects_4096_buckets_within_256_kib_each() {
    use gtfs_compiler::id_buckets::{id_bucket_index_for_count, select_id_bucket_count};
    const TOTAL_STOPS: usize = 500_000;
    const AVG_STATION_JSON_BYTES: usize = 600;
    let bucket_count = select_id_bucket_count(TOTAL_STOPS);
    assert_eq!(bucket_count, 4096);
    let mut counts = vec![0usize; bucket_count];
    for i in 0..TOTAL_STOPS {
        let slug = format!("stop-{i:06}-metro-central");
        let idx = id_bucket_index_for_count(&slug, bucket_count).unwrap();
        counts[idx] += 1;
    }
    let max_stops = counts.into_iter().max().unwrap_or(0);
    let est_max_bytes = max_stops * AVG_STATION_JSON_BYTES;
    assert!(
        est_max_bytes <= 256 * 1024,
        "estimated max bucket size {est_max_bytes} bytes exceeds 256 KiB (max_stops={max_stops})"
    );
}

#[test]
fn representative_feed_routes_map_exceeds_old_cap_and_fits_new_cap() {
    let mut feed_routes = BTreeMap::<String, BTreeMap<String, Vec<String>>>::new();
    for i in 0..2_500usize {
        let feed_id = format!("agency-{:02}", i % 50);
        let route_id = format!("route-{i:04}-express-weekday-service");
        let stops = vec![
            format!("stop-{i:04}-north"),
            format!("stop-{i:04}-central"),
            format!("stop-{i:04}-south"),
        ];
        feed_routes
            .entry(feed_id)
            .or_default()
            .insert(route_id, stops);
    }

    let bytes = serde_json::to_vec(&feed_routes).expect("serialize feed-routes map");
    assert!(
        bytes.len() > 150 * 1024,
        "representative feed-routes.json should exceed old 150 KiB cap ({} bytes)",
        bytes.len()
    );
    assert!(
        bytes.len() <= FEED_ROUTES_MAX_BYTES,
        "representative feed-routes.json ({} bytes) exceeds cap ({FEED_ROUTES_MAX_BYTES})",
        bytes.len()
    );
}

#[test]
fn representative_entity_index_exceeds_old_cap_and_fits_new_cap() {
    let mut agencies = serde_json::Map::new();
    let mut agency_aliases = BTreeMap::<String, String>::new();
    let mut lines = serde_json::Map::new();
    let mut line_aliases = BTreeMap::<String, String>::new();

    for a in 0..50usize {
        let agency_id = format!("a{:025}", a);
        let feed_id = format!("agency-{a:02}");
        agencies.insert(
            agency_id.clone(),
            json!({
                "feedId": feed_id,
                "aliases": [feed_id, format!("rta-{a:02}")],
            }),
        );
        agency_aliases.insert(feed_id, agency_id);
    }

    for i in 0..2_500usize {
        let agency_idx = i % 50;
        let agency_id = format!("a{:025}", agency_idx);
        let feed_id = format!("agency-{agency_idx:02}");
        let line_id = format!("l{:025}", i);
        let line_slug = format!("route-{i:04}-express");
        let full_alias = format!("{feed_id}/{line_slug}");
        lines.insert(
            line_id.clone(),
            json!({
                "feedId": feed_id,
                "lineSlug": line_slug,
                "agencyId": agency_id,
                "aliases": [full_alias, format!("{feed_id}/r{i}")],
            }),
        );
        line_aliases.insert(full_alias, line_id);
    }

    let entity_index = json!({
        "schemaVersion": 1,
        "agencies": agencies,
        "agencyAliases": agency_aliases,
        "lines": lines,
        "lineAliases": line_aliases,
    });

    let bytes = serde_json::to_vec(&entity_index).expect("serialize entity-index");
    assert!(
        bytes.len() > 500 * 1024,
        "representative entity-index.json should exceed old 500 KiB cap ({} bytes)",
        bytes.len()
    );
    assert!(
        bytes.len() <= ENTITY_INDEX_MAX_BYTES,
        "representative entity-index.json ({} bytes) exceeds cap ({ENTITY_INDEX_MAX_BYTES})",
        bytes.len()
    );
}
