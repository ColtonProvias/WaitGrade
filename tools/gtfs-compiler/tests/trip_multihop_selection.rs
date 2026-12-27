//! Regression test verifying `assemble` evaluates cross-feed multi-hop routing
//! for a featured trip that has more than 4 direct `WD C` departures (issue #167).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::fs;
use std::path::Path;

use indexmap::IndexMap;
use serde_json::{json, Value};
use waitgrade_core::shard_io::write_shard_capnp;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::config::{
    CrosswalkStationConfig, FeaturedTripObject, FeedDataConfig, FeedStopValue, LoadedDataConfig,
    RegionDataConfig, RegionId, RegionMetaConfig,
};

fn make_feed_cfg(id: &str, name: &str) -> FeedDataConfig {
    serde_json::from_value(json!({
        "id": id,
        "file": format!("{id}.zip"),
        "name": name,
        "mode": "RAIL",
        "region": "test-region",
        "defaultCity": "Testville, US",
        "defaultLocode": "USTST",
        "tzOffsetMin": -300,
        "railOnly": true,
        "autoIndexRail": true,
        "defaultAllowTransfers": true,
        "defaultServiceClass": "regional",
        "agencyName": name,
        "agencyUrl": "https://example.org",
        "termsUrl": "https://example.org/terms",
        "licenseName": "CC BY 4.0",
        "attributionText": format!("Data provided by {name}."),
        "feedKind": "gtfs-static-regular",
        "coverage": {"includedSummary": "", "excludedSummary": ""}
    }))
    .unwrap()
}

fn route(id: &str, short: &str, rank: u16) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: short.to_string(),
        long_name: short.to_string(),
        mode: ModeCode::Rail,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(short.to_ascii_lowercase()),
        display_short_name: Some(short.to_string()),
        display_long_name: None,
        color: Some("#0066CC".to_string()),
        text_color: Some("#FFFFFF".to_string()),
        sort_rank: Some(rank),
    }
}

fn stop(id: &str, name: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.to_string(),
        code: None,
        slug: String::new(),
        name: name.to_string(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

fn write_feed_a(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    let mut weekday = Vec::new();
    // Direct ORIG -> DEST: 24 weekday trips every 45m (06:00..23:15), 60m -> WD C.
    for k in 0..24 {
        weekday.push(CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 45.0,
            arr_off_idx: None,
        });
    }
    // Feeder leg 1: ORIG -> HUB every 10m (06:00..23:00), 20m.
    for k in 0..102 {
        weekday.push(CompactTripTuple {
            route_idx: 1,
            pattern_idx: 1,
            dep_off_idx: 1,
            t0: 360.0 + (k as f64) * 10.0,
            arr_off_idx: None,
        });
    }
    let shard = FeedScheduleShard {
        feed_id: "feed-a".to_string(),
        name: "Feed A".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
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
            stop("a_orig", "Origin Station", 40.750, -73.993),
            stop("a_hub", "Hub Station", 40.500, -74.400),
            stop("a_dest", "Dest Station", 39.956, -75.182),
        ],
        routes: vec![route("R_DIR", "DIR", 1), route("R_L1", "L1", 2)],
        patterns: vec![vec![0, 2], vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 60.0], vec![0.0, 20.0]],
        weekday,
        saturday: vec![],
        sunday: vec![],
    };
    let bytes = write_shard_capnp(&shard).unwrap();
    fs::write(dir.join("feed-a.schedule.capnp.bin"), bytes).unwrap();
}

fn write_feed_b(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    // Cross-feed leg 2: HUB -> DEST every 10m (06:00..23:30), 20m.
    let weekday = (0..105)
        .map(|k| CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 360.0 + (k as f64) * 10.0,
            arr_off_idx: None,
        })
        .collect();
    let shard = FeedScheduleShard {
        feed_id: "feed-b".to_string(),
        name: "Feed B".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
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
            stop("b_hub", "Hub Station", 40.500, -74.400),
            stop("b_dest", "Dest Station", 39.956, -75.182),
        ],
        routes: vec![route("R_L2", "L2", 1)],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 20.0]],
        weekday,
        saturday: vec![],
        sunday: vec![],
    };
    let bytes = write_shard_capnp(&shard).unwrap();
    fs::write(dir.join("feed-b.schedule.capnp.bin"), bytes).unwrap();
}

fn make_crosswalk(code: &str, name: &str, pairs: &[(&str, &str)]) -> CrosswalkStationConfig {
    let mut feed_stops = IndexMap::new();
    for (fid, sid) in pairs {
        feed_stops.insert((*fid).to_string(), FeedStopValue::One((*sid).to_string()));
    }
    CrosswalkStationConfig {
        code: code.to_string(),
        name: name.to_string(),
        city: "Testville, US".to_string(),
        subtitle: None,
        region: Some(RegionId::parse("test-region").unwrap()),
        aliases: None,
        is_featured: Some(true),
        feed_stops,
    }
}

struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let path = std::env::temp_dir().join(format!("{prefix}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn assemble_evaluates_cross_feed_multihop_with_more_than_four_direct_c_trips() {
    let tmp = TempDir::new("waitgrade_trip_multihop_selection");
    let shards_dir = tmp.path().join("shards");
    let out_dir = tmp.path().join("out");
    let reg_path = tmp.path().join("registry.capnp.bin");
    write_feed_a(&shards_dir);
    write_feed_b(&shards_dir);

    let region = RegionId::parse("test-region").unwrap();
    let mut region_meta = IndexMap::new();
    region_meta.insert(
        region.clone(),
        RegionMetaConfig {
            label: "Test Region".into(),
            country: "US".into(),
            order: 1,
        },
    );
    let mut city_locode_map = IndexMap::new();
    city_locode_map.insert("Testville, US".into(), "USTST".into());

    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: vec!["United States".into()],
        feeds: vec![
            make_feed_cfg("feed-a", "Feed A"),
            make_feed_cfg("feed-b", "Feed B"),
        ],
        regions: vec![RegionDataConfig {
            region,
            crosswalks: vec![
                make_crosswalk("ORIG", "Origin Station", &[("feed-a", "a_orig")]),
                make_crosswalk(
                    "HUB",
                    "Hub Station",
                    &[("feed-a", "a_hub"), ("feed-b", "b_hub")],
                ),
                make_crosswalk(
                    "DEST",
                    "Dest Station",
                    &[("feed-a", "a_dest"), ("feed-b", "b_dest")],
                ),
            ],
            featured_trips: vec![FeaturedTripObject {
                origin: "ORIG".to_string(),
                dest: "DEST".to_string(),
                comparisons: None,
            }],
        }],
        curated: vec![],
        transfers: vec![],
        registry_metros: vec![],
        registry_agencies: vec![],
    };

    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_dir),
        &out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions {
            registry_bin: Some(&reg_path),
            update_registry: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile corridor fixture");

    let index: Value =
        serde_json::from_str(&fs::read_to_string(out_dir.join("index.json")).unwrap()).unwrap();
    let featured = index["featuredTrips"].as_array().unwrap();
    assert_eq!(featured.len(), 1);
    let ft = &featured[0];
    assert_eq!(ft["originCode"], "ORIG");
    assert_eq!(ft["destCode"], "DEST");
    let wd_grade = ft["wdGrade"].as_str().unwrap();
    assert!(
        wd_grade == "A" || wd_grade == "A★" || wd_grade == "B" || wd_grade == "B★",
        "expected cross-feed multi-hop to improve ORIG->DEST above direct WD C (24 departures); got {wd_grade} ({ft})"
    );
    let ops: Vec<&str> = ft["operators"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        ops.contains(&"Feed A") && ops.contains(&"Feed B"),
        "expected both Feed A and Feed B operators from cross-feed multi-hop; got {ops:?}"
    );
}
