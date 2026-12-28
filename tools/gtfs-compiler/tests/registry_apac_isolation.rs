//! APAC CJK homophone and multi-operator complex isolation test (ADR 0010).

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
use gtfs_compiler::registry::normalize_station_name_for_match;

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
fn apac_cjk_homophones_and_multi_operator_complex_preserve_distinct_ids() {
    assert_eq!(normalize_station_name_for_match("新宿"), "新宿");
    assert_ne!(
        normalize_station_name_for_match("新橋"),
        normalize_station_name_for_match("神橋")
    );
    assert_ne!(
        normalize_station_name_for_match("新宿"),
        normalize_station_name_for_match("新宿三丁目")
    );

    let tmp = std::env::temp_dir().join(format!("wg-apac-cjk-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let shards_v1 = tmp.join("shards_v1");
    let shards_v2 = tmp.join("shards_v2");
    let out_v1 = tmp.join("out_v1");
    let out_v2 = tmp.join("out_v2");
    let reg_bin = tmp.join("registry.capnp.bin");
    fs::create_dir_all(&shards_v1).unwrap();
    fs::create_dir_all(&shards_v2).unwrap();

    let jr_shard = make_shard_with_stop_volumes(
        "jr-east",
        "JR East",
        vec![
            ("JR_SHINJUKU", "新宿", 35.68960, 139.70060),
            ("JR_SHINJUKU_3", "新宿三丁目", 35.69050, 139.70460),
            ("JR_TOKYO", "東京", 35.68120, 139.76710),
            ("JR_SHIBUYA", "渋谷", 35.65800, 139.70160),
            ("JR_SHINBASHI_A", "新橋", 35.66640, 139.75830),
            ("JR_SHINBASHI_B", "神橋", 35.66670, 139.75850),
        ],
        &[(0, 1, 40), (1, 2, 40), (2, 3, 40), (3, 4, 40), (4, 5, 40)],
    );
    // Odakyu shares the exact same CJK names (新宿, 渋谷) within 110m of JR East!
    let odakyu_v1 = make_shard_with_stop_volumes(
        "odakyu",
        "Odakyu Electric Railway",
        vec![
            ("ODK_SHINJUKU", "新宿", 35.68920, 139.69950),
            ("ODK_MINAMI", "南新宿", 35.68380, 139.69890),
            ("ODK_SHIBUYA", "渋谷", 35.65850, 139.70120),
        ],
        &[(0, 1, 50), (1, 2, 50)],
    );
    let odakyu_v2 = make_shard_with_stop_volumes(
        "odakyu",
        "Odakyu Electric Railway",
        vec![
            ("ODK_OH01", "新宿", 35.68930, 139.69960),
            ("ODK_MINAMI", "南新宿", 35.68380, 139.69890),
            ("ODK_SHIBUYA", "渋谷", 35.65850, 139.70120),
        ],
        &[(0, 1, 50), (1, 2, 50)],
    );

    fs::write(
        shards_v1.join("jr-east.schedule.capnp.bin"),
        write_shard_capnp(&jr_shard).unwrap(),
    )
    .unwrap();
    fs::write(
        shards_v1.join("odakyu.schedule.capnp.bin"),
        write_shard_capnp(&odakyu_v1).unwrap(),
    )
    .unwrap();
    fs::write(
        shards_v2.join("jr-east.schedule.capnp.bin"),
        write_shard_capnp(&jr_shard).unwrap(),
    )
    .unwrap();
    fs::write(
        shards_v2.join("odakyu.schedule.capnp.bin"),
        write_shard_capnp(&odakyu_v2).unwrap(),
    )
    .unwrap();

    let mut region_meta = IndexMap::new();
    let japan = RegionId::parse("japan").unwrap();
    region_meta.insert(
        japan.clone(),
        RegionMetaConfig {
            label: "Japan".to_string(),
            country: "JP".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("Tokyo".to_string(), "JPTYO".to_string());

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: Vec::new(),
        feeds: vec![
            make_test_feed_cfg("jr-east", "JR East", japan.clone(), "Tokyo", "JPTYO"),
            make_test_feed_cfg("odakyu", "Odakyu", japan, "Tokyo", "JPTYO"),
        ],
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
    .expect("compile APAC v1");

    let jr_v1 = read_stop_id_to_canonical_slug(&out_v1, "jr-east");
    let odk_v1 = read_stop_id_to_canonical_slug(&out_v1, "odakyu");
    let all_ids: HashSet<&String> = jr_v1.values().chain(odk_v1.values()).collect();
    assert_eq!(
        all_ids.len(),
        9,
        "all 9 CJK / homophone / multi-operator stations must have distinct canonical UUIDs"
    );
    assert_ne!(jr_v1["JR_SHINJUKU"], odk_v1["ODK_SHINJUKU"]);
    assert_ne!(jr_v1["JR_SHIBUYA"], odk_v1["ODK_SHIBUYA"]);
    assert_ne!(jr_v1["JR_SHINBASHI_A"], jr_v1["JR_SHINBASHI_B"]);

    // Rotating Odakyu's 新宿 stop_id must reconcile strictly to Odakyu's own UUID, never JR East's.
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
    .expect("compile APAC v2");

    let odk_v2 = read_stop_id_to_canonical_slug(&out_v2, "odakyu");
    assert_eq!(odk_v2["ODK_OH01"], odk_v1["ODK_SHINJUKU"]);
    assert_ne!(odk_v2["ODK_OH01"], jr_v1["JR_SHINJUKU"]);

    let _ = fs::remove_dir_all(&tmp);
}
