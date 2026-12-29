//! Regression tests for ADR 0010 / ADR 0012 two-layer transit entity identity stability:
//! 1. STM Montreal volume-shuffle invariance (zero ID swaps when trip counts change).
//! 2. TTC rotated `stop_id` preservation via spatial + script-preserving name reconciliation.
//! 3. APAC CJK / homophone / multi-operator complex isolation (zero accidental merges/collisions).
//! 4. Strict append-only monotonicity guard (dropped ID, changed kind, dropped alias, reassigned alias).
//! 5. Cap'n Proto registry round-trip and CUE metro/agency + Cap'n Proto snapshot integrity.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use indexmap::IndexMap;
use serde_json::Value;
use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::shard_io::write_shard_capnp;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::config::{
    CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionId, RegionMetaConfig,
};
use gtfs_compiler::registry::{AliasNamespace, EntityRegistry, REGISTRY_SCHEMA_VERSION};

fn make_test_feed_cfg(
    id: &str,
    name: &str,
    region: RegionId,
    default_city: &str,
    default_locode: &str,
) -> FeedDataConfig {
    FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: name.to_string(),
        mode: ModeCode::Metro,
        region,
        default_city: default_city.to_string(),
        default_locode: default_locode.to_string(),
        tz_offset_min: -300,
        code_prefix: None,
        rail_only: true,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: None,
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
        frequent_buses: None,
        auth: None,
        merge_transfers: None,
        merge_directional_stops: None,
        stop_merges: None,
        auto_index_rail: true,
        default_allow_transfers: true,
        is_multi_timezone: None,
        default_service_class: Some(DefaultServiceClass::Urban),
        transfer_class: None,
        min_guaranteed_conn_min: None,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: name.to_string(),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "CC BY 4.0".to_string(),
        attribution_text: format!("Data provided by {name}."),
        license: None,
        attribution: None,
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs-static-regular".to_string(),
        coverage: CoverageSummaryConfig::default(),
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    }
}

fn make_shard_with_stop_volumes(
    feed_id: &str,
    name: &str,
    stops: Vec<(&str, &str, f64, f64)>,
    pair_trip_counts: &[(usize, usize, usize)],
) -> FeedScheduleShard {
    let stop_records: Vec<FeedStopRecord> = stops
        .into_iter()
        .map(|(id, nm, lat, lon)| FeedStopRecord {
            id: id.to_string(),
            code: None,
            slug: String::new(),
            name: nm.to_string(),
            lat,
            lon,
            tz_offset_min: None,
        })
        .collect();

    let mut patterns = Vec::new();
    let mut weekday = Vec::new();
    for (p_idx, &(a, b, count)) in pair_trip_counts.iter().enumerate() {
        patterns.push(vec![a, b]);
        for k in 0..count {
            weekday.push(CompactTripTuple {
                route_idx: 0,
                pattern_idx: p_idx as u32,
                dep_off_idx: 0,
                t0: 360.0 + (k as f64) * 5.0,
                arr_off_idx: None,
            });
        }
    }

    FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: name.to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: stop_records,
        routes: vec![FeedRouteRecord {
            id: "L1".to_string(),
            short_name: "Line 1".to_string(),
            long_name: "Line 1".to_string(),
            mode: ModeCode::Metro,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("line-1".to_string()),
            display_short_name: Some("Line 1".to_string()),
            display_long_name: Some("Line 1".to_string()),
            color: Some("#0066CC".to_string()),
            text_color: Some("#FFFFFF".to_string()),
            sort_rank: Some(1),
        }],
        patterns,
        pattern_flags: None,
        offsets: vec![vec![0.0, 4.0]],
        weekday,
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    }
}

fn read_stop_id_to_canonical_slug(out_dir: &Path, feed_id: &str) -> HashMap<String, String> {
    let idx_val: Value =
        serde_json::from_slice(&fs::read(out_dir.join("index.json")).expect("read index.json"))
            .expect("parse index.json");
    let mut out = HashMap::new();
    for st in idx_val["stations"].as_array().expect("stations array") {
        let slug = st["slug"].as_str().expect("station slug");
        assert!(
            is_canonical_entity_id(slug),
            "station slug '{slug}' must be canonical 26-char UUIDv4"
        );
        assert_eq!(st["id"].as_str(), Some(slug));
        if let Some(fs_val) = st["feedStops"].get(feed_id) {
            if let Some(sid) = fs_val.as_str() {
                out.insert(sid.to_string(), slug.to_string());
            } else if let Some(arr) = fs_val.as_array() {
                for v in arr {
                    if let Some(sid) = v.as_str() {
                        out.insert(sid.to_string(), slug.to_string());
                    }
                }
            }
        }
    }
    out
}

#[test]
fn stm_montreal_volume_shuffle_produces_zero_id_swaps() {
    let tmp = std::env::temp_dir().join(format!("wg-stm-shuffle-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let shards_a = tmp.join("shards_a");
    let shards_b = tmp.join("shards_b");
    let out_a = tmp.join("out_a");
    let out_b = tmp.join("out_b");
    let reg_bin = tmp.join("registry.capnp.bin");
    fs::create_dir_all(&shards_a).unwrap();
    fs::create_dir_all(&shards_b).unwrap();

    // Long prefix-colliding stop_ids + accented French names matching STM Montreal failure mode.
    let stops = vec![
        ("STM_510000000001", "Station Crémazie", 45.5459, -73.6385),
        ("STM_510000000002", "Côte-Ste-Catherine", 45.4922, -73.6327),
        ("STM_510000000003", "Édouard-Montpetit", 45.5099, -73.6126),
        ("STM_510000000004", "Berri-UQAM", 45.5152, -73.5611),
        ("STM_510000000005", "Côte-des-Neiges", 45.4967, -73.6231),
        ("STM_510000000006", "Bonaventure", 45.4981, -73.5671),
    ];

    let shard_a = make_shard_with_stop_volumes(
        "stm-montreal",
        "STM Metro",
        stops.clone(),
        &[(0, 1, 140), (2, 3, 60), (4, 5, 12)],
    );
    let shard_b = make_shard_with_stop_volumes(
        "stm-montreal",
        "STM Metro",
        stops,
        &[(0, 1, 10), (2, 3, 180), (4, 5, 150)],
    );

    fs::write(
        shards_a.join("stm-montreal.schedule.capnp.bin"),
        write_shard_capnp(&shard_a).unwrap(),
    )
    .unwrap();
    fs::write(
        shards_b.join("stm-montreal.schedule.capnp.bin"),
        write_shard_capnp(&shard_b).unwrap(),
    )
    .unwrap();

    let mut region_meta = IndexMap::new();
    let montreal = RegionId::parse("montreal").unwrap();
    region_meta.insert(
        montreal.clone(),
        RegionMetaConfig {
            label: "Montréal".to_string(),
            country: "CA".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("Montréal, QC".to_string(), "CAMTR".to_string());

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: Vec::new(),
        feeds: vec![make_test_feed_cfg(
            "stm-montreal",
            "STM Metro",
            montreal,
            "Montréal, QC",
            "CAMTR",
        )],
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    };

    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_a),
        &out_a,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_bin),
            update_registry: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile STM A");

    let reg_snapshot_before = fs::read(&reg_bin).unwrap();
    assert_eq!(
        reg_snapshot_before,
        fs::read(out_a.join("registry.capnp.bin")).unwrap()
    );

    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_b),
        &out_b,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_bin),
            update_registry: false,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile STM B");

    let map_a = read_stop_id_to_canonical_slug(&out_a, "stm-montreal");
    let map_b = read_stop_id_to_canonical_slug(&out_b, "stm-montreal");
    assert_eq!(map_a.len(), 6);
    assert_eq!(
        map_a, map_b,
        "shuffling trip volumes must cause zero ID swaps"
    );

    let reg_snapshot_after = fs::read(&reg_bin).unwrap();
    assert_eq!(
        reg_snapshot_before, reg_snapshot_after,
        "read-only compile must not modify external registry.capnp.bin"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn ttc_rotated_stop_ids_preserve_canonical_uuids_and_append_aliases() {
    let tmp = std::env::temp_dir().join(format!("wg-ttc-rotate-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let shards_v1 = tmp.join("shards_v1");
    let shards_v2 = tmp.join("shards_v2");
    let out_v1 = tmp.join("out_v1");
    let out_v2 = tmp.join("out_v2");
    let reg_bin = tmp.join("registry.capnp.bin");
    fs::create_dir_all(&shards_v1).unwrap();
    fs::create_dir_all(&shards_v2).unwrap();

    let shard_v1 = make_shard_with_stop_volumes(
        "ttc",
        "TTC Subway",
        vec![
            ("TTC_1001", "Bloor-Yonge", 43.67090, -79.38570),
            ("TTC_1002", "St. George", 43.66820, -79.39980),
            ("TTC_1003", "Union", 43.64560, -79.38060),
        ],
        &[(0, 1, 80), (1, 2, 80)],
    );
    // Upstream rotates all stop_ids with ~35m coordinate drift and punctuation/case changes.
    let shard_v2 = make_shard_with_stop_volumes(
        "ttc",
        "TTC Subway",
        vec![
            ("TTC_9001", "BLOOR / YONGE", 43.67120, -79.38550),
            ("TTC_9002", "St George", 43.66840, -79.39950),
            ("TTC_9003", "Union", 43.64580, -79.38040),
        ],
        &[(0, 1, 80), (1, 2, 80)],
    );

    fs::write(
        shards_v1.join("ttc.schedule.capnp.bin"),
        write_shard_capnp(&shard_v1).unwrap(),
    )
    .unwrap();
    fs::write(
        shards_v2.join("ttc.schedule.capnp.bin"),
        write_shard_capnp(&shard_v2).unwrap(),
    )
    .unwrap();

    let mut region_meta = IndexMap::new();
    let toronto = RegionId::parse("toronto").unwrap();
    region_meta.insert(
        toronto.clone(),
        RegionMetaConfig {
            label: "Toronto".to_string(),
            country: "CA".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("Toronto, ON".to_string(), "CATOR".to_string());

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: Vec::new(),
        feeds: vec![make_test_feed_cfg(
            "ttc",
            "TTC Subway",
            toronto,
            "Toronto, ON",
            "CATOR",
        )],
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    };

    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_v1),
        &out_v1,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_bin),
            update_registry: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile TTC v1");

    let map_v1 = read_stop_id_to_canonical_slug(&out_v1, "ttc");

    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_v2),
        &out_v2,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_bin),
            update_registry: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile TTC v2");

    let map_v2 = read_stop_id_to_canonical_slug(&out_v2, "ttc");
    assert_eq!(map_v1["TTC_1001"], map_v2["TTC_9001"]);
    assert_eq!(map_v1["TTC_1002"], map_v2["TTC_9002"]);
    assert_eq!(map_v1["TTC_1003"], map_v2["TTC_9003"]);

    let (schema_ver, reg) = EntityRegistry::load_capnp_file(&reg_bin).expect("reload TTC registry");
    assert_eq!(schema_ver, REGISTRY_SCHEMA_VERSION);
    let counts = reg.counts();
    assert_eq!(
        counts.metros, 1,
        "unified binary registry must persist metro records"
    );
    assert_eq!(
        counts.agencies, 1,
        "unified binary registry must persist agency records"
    );
    assert_eq!(
        counts.stations, 3,
        "rotated stop_ids must reuse existing stations, not mint duplicates"
    );
    for (old_id, new_id) in [
        ("TTC_1001", "TTC_9001"),
        ("TTC_1002", "TTC_9002"),
        ("TTC_1003", "TTC_9003"),
    ] {
        let rec = reg.record(&map_v1[old_id]).expect("station record");
        let gtfs_stops: HashSet<&str> = rec
            .aliases
            .iter()
            .filter(|a| a.namespace == AliasNamespace::GtfsStop)
            .map(|a| a.value.as_str())
            .collect();
        assert!(gtfs_stops.contains(format!("ttc:{old_id}").as_str()));
        assert!(gtfs_stops.contains(format!("ttc:{new_id}").as_str()));
    }

    let _ = fs::remove_dir_all(&tmp);
}
