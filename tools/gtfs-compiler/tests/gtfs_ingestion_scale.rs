#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Integration tests for 2-pass streaming ingestion, `frequencies.txt` expansion and
//! evaluation, GTFS-Flex/DRT stripping, and stale/catastrophic-drop quarantine.

use std::collections::HashMap;
use std::fs;

use gtfs_compiler::assemble::{compile_single_feed_with_registry, CompileRegistryOptions};
use gtfs_compiler::config::{CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionId};
use gtfs_compiler::gtfs::{
    build_schedule_shard_with_options, GtfsFeed, RouteFilter, ScheduleShardOptions,
};
use gtfs_compiler::gtfs_quarantine::QUARANTINE_ERROR_PREFIX;
use indexmap::IndexMap;
use waitgrade_core::shard_eval::evaluate_pair_from_shard;
use waitgrade_core::shard_io::{read_shard_capnp, write_shard_capnp, LoadedShard};
use waitgrade_core::types::{DefaultServiceClass, ModeCode};

mod fixture_support;
use fixture_support::{build_zip, TempDirGuard};

fn sample_feed_config(id: &str, file: &str) -> FeedDataConfig {
    FeedDataConfig {
        id: id.into(),
        file: file.into(),
        url: None,
        name: format!("Sample {id}"),
        mode: ModeCode::Rail,
        region: RegionId::parse("bay-area").expect("region"),
        default_city: "Metro".into(),
        default_locode: "USMET".into(),
        tz_offset_min: -480,
        code_prefix: None,
        rail_only: false,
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
        agency_name: "Sample Transit".into(),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".into(),
        terms_url: "https://example.org/terms".into(),
        license_name: "Open Data".into(),
        attribution_text: "Test fixture.".into(),
        license: None,
        attribution: None,
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs".into(),
        coverage: CoverageSummaryConfig {
            included_summary: "All rail".into(),
            excluded_summary: "None".into(),
            excludes_local_bus: false,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    }
}

fn loaded_config(feed: FeedDataConfig, target_date: &str) -> LoadedDataConfig {
    LoadedDataConfig {
        target_date: target_date.into(),
        region_meta: IndexMap::new(),
        city_locode_map: IndexMap::new(),
        country_fallback_cities: Vec::new(),
        feeds: vec![feed],
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    }
}

#[test]
fn frequencies_expand_exact_and_overnight_and_produce_real_grades() {
    let zip = build_zip(&[
        (
            "agency.txt",
            "agency_id,agency_name,agency_url,agency_timezone\nA,Metro,https://example.org,America/Los_Angeles\n",
        ),
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\nS1,Origin,37.70,-122.40\nS2,Mid,37.75,-122.40\nS3,Dest,37.80,-122.40\n",
        ),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\nR1,Blue,Blue Line,1\n",
        ),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id\nR1,WD,T_DAY\nR1,WD,T_NIGHT\n",
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
             T_DAY,06:00:00,06:00:00,S1,1\n\
             T_DAY,06:10:00,06:10:00,S2,2\n\
             T_DAY,06:20:00,06:20:00,S3,3\n\
             T_NIGHT,24:00:00,24:00:00,S1,1\n\
             T_NIGHT,24:10:00,24:10:00,S2,2\n\
             T_NIGHT,24:20:00,24:20:00,S3,3\n",
        ),
        (
            "frequencies.txt",
            "trip_id,start_time,end_time,headway_secs,exact_times\n\
             T_DAY,06:00:00,22:00:00,600,1\n\
             T_NIGHT,24:00:00,25:00:00,1800,0\n",
        ),
    ]);

    let filter = RouteFilter::default();
    let feed = GtfsFeed::from_zip_bytes_for_date("Freq", &zip, &filter, false, "2026-12-09")
        .expect("parse freq feed");
    let rep = feed.preselected_rep_dates().expect("preselected").clone();
    // 16h @ 10m = 96 trips + 1h @ 30m = 2 overnight trips = 98
    assert_eq!(rep.weekday.trip_count, 98);

    let shard = build_schedule_shard_with_options(
        "freq",
        "Freq",
        ModeCode::Metro,
        true,
        -480,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Urban,
            ..Default::default()
        },
        &feed,
        &rep,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        &filter,
        &HashMap::new(),
    )
    .expect("build freq shard");
    assert_eq!(shard.weekday.len(), 98);
    assert_eq!(shard.patterns.len(), 1);
    assert_eq!(shard.offsets.len(), 1);

    let bytes = write_shard_capnp(&shard).expect("encode shard");
    let loaded = LoadedShard::from_bytes(&bytes).expect("load shard");
    let pair = evaluate_pair_from_shard(&loaded, &["S1".to_string()], &["S3".to_string()], None)
        .expect("evaluate S1 -> S3");
    assert_eq!(pair.weekday.eval_with_transfers.count_raw, 98);
    assert_ne!(pair.weekday.eval_with_transfers.display_grade.as_str(), "—");
}

#[test]
fn strips_gtfs_flex_and_drt_while_preserving_fixed_route_grades() {
    let zip = build_zip(&[
        (
            "agency.txt",
            "agency_id,agency_name,agency_url,agency_timezone\nA,Mixed,https://example.org,America/Los_Angeles\n",
        ),
        (
            "location_groups.txt",
            "location_group_id,location_group_name\nZONE_NORTH,North Flex Zone\n",
        ),
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\n\
             S1,Fixed A,37.70,-122.40\n\
             S2,Fixed B,37.75,-122.40\n\
             SD,DRT Stop,37.72,-122.41\n",
        ),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\nR1,1,Fixed,1\nRF,F1,Flex,3\n",
        ),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id\nR1,WD,T_FIX\nRF,WD,T_ZONE\nRF,WD,T_DRT\n",
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,location_group_id,start_pickup_drop_off_window,end_pickup_drop_off_window\n\
             T_FIX,08:00:00,08:00:00,S1,1,0,0,,,\n\
             T_FIX,08:10:00,08:10:00,S2,2,0,0,,,\n\
             T_ZONE,08:00:00,08:00:00,ZONE_NORTH,1,0,0,ZONE_NORTH,08:00:00,12:00:00\n\
             T_ZONE,08:15:00,08:15:00,S2,2,0,0,,,\n\
             T_DRT,09:00:00,09:00:00,S1,1,2,0,,,\n\
             T_DRT,09:15:00,09:15:00,SD,2,0,3,,,\n",
        ),
        (
            "frequencies.txt",
            "trip_id,start_time,end_time,headway_secs,exact_times\n\
             T_FIX,08:00:00,12:00:00,600,1\n\
             T_ZONE,08:00:00,12:00:00,600,0\n",
        ),
    ]);

    let filter = RouteFilter::default();
    let feed = GtfsFeed::from_zip_bytes_for_date("Mixed", &zip, &filter, false, "2026-12-09")
        .expect("parse mixed feed");
    assert!(feed.trip_stops.contains_key("T_FIX"));
    assert!(!feed.trip_stops.contains_key("T_ZONE"));
    assert!(!feed.trips.contains_key("T_ZONE"));
    assert!(!feed.frequencies.contains_key("T_ZONE"));
    assert!(!feed.trip_stops.contains_key("T_DRT"));

    let rep = feed.preselected_rep_dates().expect("preselected").clone();
    let shard = build_schedule_shard_with_options(
        "mixed",
        "Mixed",
        ModeCode::Metro,
        true,
        -480,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Urban,
            ..Default::default()
        },
        &feed,
        &rep,
        &HashMap::new(),
        &HashMap::new(),
        &HashMap::new(),
        &filter,
        &HashMap::new(),
    )
    .expect("build mixed shard");
    assert_eq!(shard.weekday.len(), 24);
    assert_eq!(shard.stops.len(), 2);

    let bytes = write_shard_capnp(&shard).expect("encode mixed shard");
    let loaded = LoadedShard::from_bytes(&bytes).expect("load mixed shard");
    let pair = evaluate_pair_from_shard(&loaded, &["S1".to_string()], &["S2".to_string()], None)
        .expect("evaluate fixed route");
    assert_eq!(pair.weekday.eval_with_transfers.count_raw, 24);
    assert_ne!(pair.weekday.eval_with_transfers.display_grade.as_str(), "—");
}

#[test]
fn compile_single_feed_quarantines_expired_and_catastrophic_drop() {
    let tmp = TempDirGuard::new("quarantine-int");
    let stops_10 = (0..10)
        .map(|i| format!("S{i},Stop {i},{:.4},-122.40", 37.70 + i as f64 * 0.01))
        .collect::<Vec<_>>()
        .join("\n");
    let st_10 = (0..10)
        .map(|i| format!("T1,08:{i:02}:00,08:{i:02}:00,S{i},{}", i + 1))
        .collect::<Vec<_>>()
        .join("\n");

    let good_zip = build_zip(&[
        ("stops.txt", &format!("stop_id,stop_name,stop_lat,stop_lon\n{stops_10}\n")),
        ("routes.txt", "route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n"),
        ("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n"),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
        ("stop_times.txt", &format!("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n{st_10}\n")),
    ]);

    let expired_zip = build_zip(&[
        ("stops.txt", &format!("stop_id,stop_name,stop_lat,stop_lon\n{stops_10}\n")),
        ("routes.txt", "route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n"),
        ("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20200101,20200229\n"),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
        ("stop_times.txt", &format!("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n{st_10}\n")),
    ]);

    let dropped_zip = build_zip(&[
        ("stops.txt", "stop_id,stop_name,stop_lat,stop_lon\nS0,Stop 0,37.70,-122.40\nS1,Stop 1,37.71,-122.40\nS2,Stop 2,37.72,-122.40\n"),
        ("routes.txt", "route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n"),
        ("calendar.txt", "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n"),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
        ("stop_times.txt", "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S0,1\nT1,08:05:00,08:05:00,S1,2\nT1,08:10:00,08:10:00,S2,3\n"),
    ]);

    let good_path = tmp.path().join("good.zip");
    let expired_path = tmp.path().join("expired.zip");
    let dropped_path = tmp.path().join("dropped.zip");
    let live_shard = tmp.path().join("demo.schedule.capnp.bin");
    fs::write(&good_path, good_zip).expect("write good zip");
    fs::write(&expired_path, expired_zip).expect("write expired zip");
    fs::write(&dropped_path, dropped_zip).expect("write dropped zip");

    let cfg = loaded_config(sample_feed_config("demo", "good.zip"), "2026-12-09");
    compile_single_feed_with_registry(
        &cfg,
        "demo",
        &good_path,
        &live_shard,
        "2026-12-09",
        CompileRegistryOptions {
            strict_quarantine: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect("compile initial good shard");
    let prior_bytes = fs::read(&live_shard).expect("read prior shard");
    let prior_decoded = read_shard_capnp(&prior_bytes).expect("decode prior");
    assert_eq!(prior_decoded.stops.len(), 10);

    let expired_err = compile_single_feed_with_registry(
        &cfg,
        "demo",
        &expired_path,
        &live_shard,
        "2026-12-09",
        CompileRegistryOptions {
            prior_shard: Some(&live_shard),
            strict_quarantine: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect_err("expired feed must quarantine");
    assert!(expired_err.starts_with(QUARANTINE_ERROR_PREFIX));
    assert_eq!(fs::read(&live_shard).expect("read untouched"), prior_bytes);

    let drop_err = compile_single_feed_with_registry(
        &cfg,
        "demo",
        &dropped_path,
        &live_shard,
        "2026-12-09",
        CompileRegistryOptions {
            prior_shard: Some(&live_shard),
            strict_quarantine: true,
            ..CompileRegistryOptions::default()
        },
    )
    .expect_err("catastrophic drop must quarantine");
    assert!(drop_err.starts_with(QUARANTINE_ERROR_PREFIX));
    assert_eq!(fs::read(&live_shard).expect("read untouched"), prior_bytes);
}

#[test]
fn two_pass_streaming_prunes_off_date_services_while_keeping_calendar_end() {
    let mut cal_rows = vec![
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date"
            .to_string(),
        "REP,1,1,1,1,1,0,0,20261201,20261231".to_string(),
    ];
    let mut trip_rows = vec!["route_id,service_id,trip_id".to_string()];
    let mut st_rows = vec!["trip_id,arrival_time,departure_time,stop_id,stop_sequence".to_string()];

    for i in 0..5 {
        let tid = format!("REP_{i}");
        trip_rows.push(format!("R1,REP,{tid}"));
        st_rows.push(format!("{tid},08:{i:02}:00,08:{i:02}:00,S1,1"));
        st_rows.push(format!(
            "{tid},08:{:02}:00,08:{:02}:00,S2,2",
            i + 10,
            i + 10
        ));
    }

    for svc_idx in 0..50 {
        let svc = format!("FUT_{svc_idx}");
        let end = if svc_idx == 49 {
            "20271231"
        } else {
            "20270801"
        };
        cal_rows.push(format!("{svc},1,1,1,1,1,0,0,20270601,{end}"));
        for t in 0..100 {
            let tid = format!("FUT_{svc_idx}_{t}");
            trip_rows.push(format!("R1,{svc},{tid}"));
            st_rows.push(format!("{tid},09:00:00,09:00:00,S1,1"));
            st_rows.push(format!("{tid},09:10:00,09:10:00,S2,2"));
        }
    }

    let cal_csv = cal_rows.join("\n");
    let trip_csv = trip_rows.join("\n");
    let st_csv = st_rows.join("\n");
    let zip = build_zip(&[
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\nS1,Start,37.7,-122.4\nS2,End,37.8,-122.4\n",
        ),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n",
        ),
        ("calendar.txt", &cal_csv),
        ("trips.txt", &trip_csv),
        ("stop_times.txt", &st_csv),
    ]);

    let feed = GtfsFeed::from_zip_bytes_for_date(
        "MultiCal",
        &zip,
        &RouteFilter::default(),
        false,
        "2026-12-09",
    )
    .expect("parse 2-pass feed");
    assert_eq!(feed.trip_stops.len(), 5);
    assert_eq!(feed.calendar_end_date().as_deref(), Some("2027-12-31"));
}
