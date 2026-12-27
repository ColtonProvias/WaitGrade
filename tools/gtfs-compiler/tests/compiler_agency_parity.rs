//! Shared-hub agency grade isolation test extracted from `compiler_parity.rs`.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use serde_json::Value;

use gtfs_compiler::assemble::{run_compile, CompileInput};
use gtfs_compiler::config::{
    CoverageSummaryConfig, CrosswalkStationConfig, FeedDataConfig, FeedStopValue, LoadedDataConfig,
    RegionDataConfig, RegionId, RegionMetaConfig,
};
use waitgrade_core::shard_io::write_shard_capnp;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

mod fixture_support;

use fixture_support::repo_root;

fn temp_base_dir(root: &Path) -> PathBuf {
    env::var_os("WAITGRADE_TEST_TMPDIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join(".cache"))
}

#[test]
fn shared_hub_does_not_pollute_commuter_agency_grade_distribution() {
    let root = repo_root();
    let shards_dir = temp_base_dir(&root).join("test-shared-hub-shards");
    let compile_out = temp_base_dir(&root).join("test-shared-hub-out");
    let _ = fs::remove_dir_all(&shards_dir);
    let _ = fs::remove_dir_all(&compile_out);
    fs::create_dir_all(&shards_dir).expect("mkdir shards_dir");

    let make_feed_cfg = |id: &str, name: &str, mode: ModeCode, prefix: &str| FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: name.to_string(),
        mode,
        region: RegionId::parse("bay-area").unwrap(),
        default_city: "San Francisco, CA".to_string(),
        default_locode: "USSFO".to_string(),
        tz_offset_min: -480,
        code_prefix: Some(prefix.to_string()),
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
        default_service_class: None,
        transfer_class: None,
        min_guaranteed_conn_min: None,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: format!("{name} Authority"),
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
        coverage: CoverageSummaryConfig {
            included_summary: format!("{name} line."),
            excluded_summary: "Local bus routes.".to_string(),
            excludes_local_bus: true,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    };

    // Metro: Grade A (every 4m 05:00-24:00 in both directions, Urban < 20km)
    let mut metro_wd = Vec::new();
    for k in 0..285 {
        let t = 300.0 + (k as f64) * 4.0;
        metro_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: t,
            arr_off_idx: None,
        });
        metro_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: t + 1.0,
            arr_off_idx: None,
        });
    }
    let metro_shard = FeedScheduleShard {
        feed_id: "metro".to_string(),
        name: "Fast Metro".to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -480,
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
        stops: vec![
            FeedStopRecord {
                id: "M1".to_string(),
                code: None,
                slug: "m1".to_string(),
                name: "Metro West".to_string(),
                lat: 37.750,
                lon: -122.450,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "HUB_M".to_string(),
                code: None,
                slug: "hub".to_string(),
                name: "Shared Hub".to_string(),
                lat: 37.770,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "M2".to_string(),
                code: None,
                slug: "m2".to_string(),
                name: "Metro East".to_string(),
                lat: 37.790,
                lon: -122.390,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "ML1".to_string(),
            short_name: "M1".to_string(),
            long_name: "Metro Line".to_string(),
            mode: ModeCode::Metro,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("m1".to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 5.0, 10.0]],
        weekday: metro_wd,
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };

    // Commuter: Grade F (every 60m 06:00-22:00 in both directions, Regional ~30km)
    let mut commuter_wd = Vec::new();
    for k in 0..17 {
        let t = 360.0 + (k as f64) * 60.0;
        commuter_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: t,
            arr_off_idx: None,
        });
        commuter_wd.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 1,
            dep_off_idx: 0,
            t0: t + 10.0,
            arr_off_idx: None,
        });
    }
    let commuter_shard = FeedScheduleShard {
        feed_id: "commuter".to_string(),
        name: "Slow Commuter".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: -480,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            FeedStopRecord {
                id: "C1".to_string(),
                code: None,
                slug: "c1".to_string(),
                name: "Commuter North".to_string(),
                lat: 37.920,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "HUB_C".to_string(),
                code: None,
                slug: "hub".to_string(),
                name: "Shared Hub".to_string(),
                lat: 37.770,
                lon: -122.420,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "C2".to_string(),
                code: None,
                slug: "c2".to_string(),
                name: "Commuter South".to_string(),
                lat: 37.620,
                lon: -122.420,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "CR1".to_string(),
            short_name: "CR".to_string(),
            long_name: "Commuter Rail".to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("cr".to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0, 40.0]],
        weekday: commuter_wd,
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };

    fs::write(
        shards_dir.join("metro.schedule.capnp.bin"),
        write_shard_capnp(&metro_shard).expect("encode metro shard"),
    )
    .expect("write metro shard");
    fs::write(
        shards_dir.join("commuter.schedule.capnp.bin"),
        write_shard_capnp(&commuter_shard).expect("encode commuter shard"),
    )
    .expect("write commuter shard");

    let mut region_meta = IndexMap::new();
    region_meta.insert(
        RegionId::parse("bay-area").unwrap(),
        RegionMetaConfig {
            label: "Bay Area".to_string(),
            country: "US".to_string(),
            order: 0,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("San Francisco, CA".to_string(), "USSFO".to_string());

    let mut hub_feed_stops = IndexMap::new();
    hub_feed_stops.insert("metro".to_string(), FeedStopValue::One("HUB_M".to_string()));
    hub_feed_stops.insert(
        "commuter".to_string(),
        FeedStopValue::One("HUB_C".to_string()),
    );

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: Vec::new(),
        feeds: vec![
            make_feed_cfg("metro", "Fast Metro", ModeCode::Metro, "MT"),
            make_feed_cfg("commuter", "Slow Commuter", ModeCode::Rail, "CM"),
        ],
        regions: vec![RegionDataConfig {
            region: RegionId::parse("bay-area").unwrap(),
            crosswalks: vec![CrosswalkStationConfig {
                code: "USHUB-HUB".to_string(),
                name: "Shared Hub".to_string(),
                city: "San Francisco, CA".to_string(),
                subtitle: Some("Metro & Commuter".to_string()),
                region: Some(RegionId::parse("bay-area").unwrap()),
                aliases: None,
                is_featured: Some(true),
                feed_stops: hub_feed_stops,
            }],
            featured_trips: Vec::new(),
        }],
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    };

    run_compile(
        &cfg,
        CompileInput::FromShards(&shards_dir),
        &compile_out,
        "2026-12-09",
    )
    .expect("compile shared hub fixture");

    // Verify shared hub received Grade A globally in index.json (from Fast Metro)
    let index_val: Value =
        serde_json::from_slice(&fs::read(compile_out.join("index.json")).expect("read index.json"))
            .expect("parse index.json");
    let hub_entry = index_val["stations"]
        .as_array()
        .expect("stations array")
        .iter()
        .find(|s| s["code"] == "USHUB-HUB")
        .expect("shared hub in index.json");
    assert_eq!(hub_entry["wdGrade"].as_str(), Some("A"));

    let agencies_val: Value = serde_json::from_slice(
        &fs::read(compile_out.join("agencies.json")).expect("read agencies.json"),
    )
    .expect("parse agencies.json");
    let feeds = agencies_val["feeds"].as_array().expect("feeds array");

    let commuter_dir = feeds
        .iter()
        .find(|f| f["id"] == "commuter")
        .expect("commuter in agencies.json");
    let commuter_eid = commuter_dir["entityId"]
        .as_str()
        .expect("commuter entityId");
    let commuter_rep: Value = serde_json::from_slice(
        &fs::read(compile_out.join(format!("agencies/{commuter_eid}.json")))
            .expect("read commuter agency report"),
    )
    .expect("parse commuter agency report");

    assert_eq!(commuter_dir["stationCount"].as_u64(), Some(3));
    assert_eq!(commuter_rep["stationCount"].as_u64(), Some(3));
    assert_eq!(
        commuter_dir["gradeDistribution"],
        commuter_rep["stationDistribution"]
    );
    assert_eq!(
        commuter_dir["gradeDistribution"]["A"].as_u64(),
        Some(0),
        "Commuter must not inherit Metro Grade A at shared hub: {}",
        commuter_dir["gradeDistribution"]
    );
    assert_eq!(commuter_dir["gradeDistribution"]["B"].as_u64(), Some(0));
    let comm_dist = &commuter_rep["stationDistribution"];
    let comm_sum = comm_dist["A"].as_u64().unwrap()
        + comm_dist["B"].as_u64().unwrap()
        + comm_dist["C"].as_u64().unwrap()
        + comm_dist["D"].as_u64().unwrap()
        + comm_dist["F"].as_u64().unwrap()
        + comm_dist["dash"].as_u64().unwrap();
    assert_eq!(comm_sum, 3);

    let metro_dir = feeds
        .iter()
        .find(|f| f["id"] == "metro")
        .expect("metro in agencies.json");
    let metro_eid = metro_dir["entityId"].as_str().expect("metro entityId");
    let metro_rep: Value = serde_json::from_slice(
        &fs::read(compile_out.join(format!("agencies/{metro_eid}.json")))
            .expect("read metro agency report"),
    )
    .expect("parse metro agency report");
    assert_eq!(
        metro_dir["gradeDistribution"],
        metro_rep["stationDistribution"]
    );
    assert_eq!(metro_dir["gradeDistribution"]["A"].as_u64(), Some(3));

    let _ = fs::remove_dir_all(&shards_dir);
    let _ = fs::remove_dir_all(&compile_out);
}
