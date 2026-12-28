//! Integration tests for GTFS `transfers.txt` parsing, `merge_transfers`
//! exclusion of `transfer_type = 3`, Cap'n Proto shard round-trip, and Layer 1.5
//! emission into `TransferGraph`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod fixture_support;

use std::collections::HashMap;
use std::fs;

use indexmap::IndexMap;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph};
use waitgrade_core::types::{DefaultServiceClass, ModeCode, TransferKind};

use gtfs_compiler::assemble::{
    compile_single_feed_with_registry, run_compile_with_registry, CompileInput,
    CompileRegistryOptions,
};
use gtfs_compiler::config::{
    CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionDataConfig, RegionId,
    RegionMetaConfig, TransferOverrideConfig,
};
use gtfs_compiler::gtfs::{
    apply_feed_normalization, build_schedule_shard_with_options, GtfsFeed, RouteFilter,
    ScheduleShardOptions,
};
use gtfs_compiler::gtfs_transfers::parse_transfer_rules_csv;

use fixture_support::{build_zip, TempDirGuard};

fn test_feed_cfg(id: &str, merge_transfers: bool) -> FeedDataConfig {
    FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: "Test Rail".to_string(),
        mode: ModeCode::Rail,
        region: RegionId::parse("test-region").unwrap(),
        default_city: "Test City".to_string(),
        default_locode: "XXTST".to_string(),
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
        merge_transfers: Some(merge_transfers),
        merge_directional_stops: None,
        stop_merges: None,
        auto_index_rail: true,
        default_allow_transfers: true,
        is_multi_timezone: None,
        default_service_class: Some(DefaultServiceClass::Regional),
        transfer_class: None,
        min_guaranteed_conn_min: None,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: "Test Rail".to_string(),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "Open Data".to_string(),
        attribution_text: "Test data.".to_string(),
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
            included_summary: "Test Rail service.".to_string(),
            excluded_summary: "None.".to_string(),
            excludes_local_bus: true,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    }
}

fn test_data_cfg(feed: FeedDataConfig, transfers: Vec<TransferOverrideConfig>) -> LoadedDataConfig {
    let reg = RegionId::parse("test-region").unwrap();
    let mut region_meta = IndexMap::new();
    region_meta.insert(
        reg.clone(),
        RegionMetaConfig {
            label: "Test Region".to_string(),
            country: "US".to_string(),
            order: 1,
        },
    );
    LoadedDataConfig {
        target_date: "2026-10-14".to_string(),
        region_meta,
        city_locode_map: IndexMap::new(),
        country_fallback_cities: Vec::new(),
        feeds: vec![feed],
        regions: vec![RegionDataConfig {
            region: reg,
            crosswalks: Vec::new(),
            featured_trips: Vec::new(),
        }],
        curated: Vec::new(),
        transfers,
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    }
}

fn build_fixture_zip(transfers_csv: &str) -> Vec<u8> {
    build_zip(&[
        (
            "agency.txt",
            "agency_id,agency_name,agency_url,agency_timezone\n\
             A1,Test Rail,https://example.org,America/New_York\n",
        ),
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\n\
             A,Alpha,40.0000,-74.0000\n\
             B1,Beta One,40.1000,-74.0000\n\
             B2,Beta Two,40.1005,-74.0000\n\
             C,Gamma,40.2000,-74.0000\n\
             M1,Merge One,40.3000,-74.0000\n\
             M2,Merge Two,40.3002,-74.0000\n",
        ),
        (
            "routes.txt",
            "route_id,agency_id,route_short_name,route_long_name,route_type\n\
             R1,A1,R1,Line 1,2\n\
             R2,A1,R2,Line 2,2\n\
             R3,A1,R3,Line 3,2\n",
        ),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             S1,1,1,1,1,1,1,1,20260101,20261231\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id\n\
             R1,S1,T1\n\
             R2,S1,T2\n\
             R3,S1,T3\n",
        ),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
             T1,08:00:00,08:00:00,A,1\n\
             T1,08:10:00,08:10:00,B1,2\n\
             T2,08:11:00,08:11:00,B2,1\n\
             T2,08:21:00,08:21:00,C,2\n\
             T3,09:00:00,09:00:00,M1,1\n\
             T3,09:05:00,09:05:00,M2,2\n",
        ),
        ("transfers.txt", transfers_csv),
    ])
}

#[test]
fn parse_transfer_rules_csv_parses_types_and_skips_scoped_rows() {
    let csv = "from_stop_id,to_stop_id,transfer_type,min_transfer_time,from_route_id,to_trip_id\n\
               A,B,,120,,\n\
               A,C,1,,,\n\
               B,C,2,250,,\n\
               C,D,3,99,,\n\
               X,Y,3,,R1,\n\
               Y,Z,1,,,T9\n";
    let rows = parse_transfer_rules_csv(Some(csv.as_bytes())).unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(
        (
            rows[0].from_stop_id.as_str(),
            rows[0].transfer_type,
            rows[0].min_transfer_time_sec
        ),
        ("A", 0, Some(120))
    );
    assert_eq!(
        (
            rows[1].from_stop_id.as_str(),
            rows[1].transfer_type,
            rows[1].min_transfer_time_sec
        ),
        ("A", 1, None)
    );
    assert_eq!(
        (
            rows[2].from_stop_id.as_str(),
            rows[2].transfer_type,
            rows[2].min_transfer_time_sec
        ),
        ("B", 2, Some(250))
    );
    assert_eq!(
        (
            rows[3].from_stop_id.as_str(),
            rows[3].transfer_type,
            rows[3].min_transfer_time_sec
        ),
        ("C", 3, Some(99))
    );
}

#[test]
fn merge_transfers_excludes_type_3_even_with_type_0_row() {
    let transfers = "from_stop_id,to_stop_id,transfer_type,min_transfer_time\n\
                     B1,B2,0,\n\
                     B1,B2,3,\n\
                     M1,M2,0,\n";
    let zip = build_fixture_zip(transfers);
    let mut feed = GtfsFeed::from_zip_bytes("f1", &zip, true, None).unwrap();
    let cfg = test_feed_cfg("f1", true);
    let filter = RouteFilter::default();
    apply_feed_normalization(&mut feed, &cfg);
    let rep = feed.pick_representative_dates("2026-10-14");
    let shard = build_schedule_shard_with_options(
        "f1",
        "Test Rail",
        ModeCode::Rail,
        true,
        -300,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Regional,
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
    .unwrap();
    assert_ne!(
        feed.stop_to_canon.get("B1"),
        feed.stop_to_canon.get("B2"),
        "type 3 must prevent canonical merge"
    );
    assert_eq!(
        feed.stop_to_canon.get("M1"),
        feed.stop_to_canon.get("M2"),
        "type 0 pair must merge into one canonical stop"
    );
    let ids: Vec<&str> = shard.stops.iter().map(|s| s.id.as_str()).collect();
    assert!(
        ids.contains(&"B1") && ids.contains(&"B2"),
        "type 3 must prevent merging: {ids:?}"
    );
    let rule = shard
        .transfers
        .iter()
        .find(|t| t.from_stop_id == "B1" && t.to_stop_id == "B2")
        .unwrap();
    assert_eq!((rule.transfer_type, rule.walk_min), (3, 0));
}

#[test]
fn compile_and_assemble_emit_gtfs_transfers_and_respect_cue_overrides() {
    let transfers = "from_stop_id,to_stop_id,transfer_type,min_transfer_time\n\
                     B1,B2,3,\n\
                     A,B1,1,\n\
                     B2,C,2,250\n";
    let zip = build_fixture_zip(transfers);
    let tmp = TempDirGuard::new("gtfs-transfers-wiring");
    let feeds_dir = tmp.path().join("feeds");
    let shards_dir = tmp.path().join("shards");
    let out_direct = tmp.path().join("out-direct");
    let out_assembled = tmp.path().join("out-assembled");
    fs::create_dir_all(&feeds_dir).unwrap();
    fs::create_dir_all(&shards_dir).unwrap();
    let zip_path = feeds_dir.join("f1.zip");
    fs::write(&zip_path, &zip).unwrap();

    // CUE Layer 1 override on A->B1 must win over GTFS transfer_type=1.
    let cue_override = TransferOverrideConfig {
        from_feed: "f1".to_string(),
        from_stop_id: "A".to_string(),
        to_feed: "f1".to_string(),
        to_stop_id: "B1".to_string(),
        walk_min: 7,
        kind: TransferKind::StreetWalk,
        label: Some("CUE override".to_string()),
        bidirectional: Some(false),
        blocked: None,
        transfer_type: Some(2),
        guaranteed: Some(false),
    };
    let cfg = test_data_cfg(test_feed_cfg("f1", false), vec![cue_override]);
    let reg_opts = CompileRegistryOptions {
        registry_bin: None,
        update_registry: false,
        prior_shard: None,
        strict_quarantine: false,
    };
    run_compile_with_registry(
        &cfg,
        CompileInput::FeedsDir(&feeds_dir),
        &out_direct,
        &cfg.target_date,
        None,
        None,
        reg_opts,
    )
    .expect("direct compile");

    let reg_opts_s = CompileRegistryOptions {
        registry_bin: None,
        update_registry: false,
        prior_shard: None,
        strict_quarantine: false,
    };
    compile_single_feed_with_registry(
        &cfg,
        "f1",
        &zip_path,
        &shards_dir.join("f1.schedule.capnp.bin"),
        &cfg.target_date,
        reg_opts_s,
    )
    .expect("compile-feed");

    let reg_opts_a = CompileRegistryOptions {
        registry_bin: None,
        update_registry: false,
        prior_shard: None,
        strict_quarantine: false,
    };
    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards_dir),
        &out_assembled,
        &cfg.target_date,
        None,
        None,
        reg_opts_a,
    )
    .expect("assemble from shards");

    for out_dir in [&out_direct, &out_assembled] {
        let shard_bytes = fs::read(out_dir.join("feeds/f1.schedule.capnp.bin")).unwrap();
        let tg_bytes = fs::read(out_dir.join("transfers/test-region.capnp.bin")).unwrap();
        let loaded = LoadedShard::from_bytes(&shard_bytes).unwrap();
        let tg = LoadedTransferGraph::from_bytes(&tg_bytes).unwrap();

        let e_b1_b2 = tg
            .edges_from("f1", "B1")
            .iter()
            .find(|e| e.to_stop_id == "B2")
            .unwrap();
        assert_eq!(
            (e_b1_b2.transfer_type, e_b1_b2.walk_min, e_b1_b2.guaranteed),
            (3, 0, false)
        );
        let e_b2_c = tg
            .edges_from("f1", "B2")
            .iter()
            .find(|e| e.to_stop_id == "C")
            .unwrap();
        assert_eq!(
            (e_b2_c.transfer_type, e_b2_c.walk_min, e_b2_c.guaranteed),
            (2, 5, false)
        );
        let e_a_b1 = tg
            .edges_from("f1", "A")
            .iter()
            .find(|e| e.to_stop_id == "B1")
            .unwrap();
        assert_eq!(
            (
                e_a_b1.transfer_type,
                e_a_b1.walk_min,
                e_a_b1.label.as_deref()
            ),
            (2, 7, Some("CUE override"))
        );

        let mut map = HashMap::new();
        map.insert("f1".to_string(), &loaded);
        let orig_fs = vec![("f1".to_string(), vec!["A".to_string()])];
        let dest_fs = vec![("f1".to_string(), vec!["C".to_string()])];
        let orig = MultihopEndpoint {
            code: None,
            slug: "a",
            name: "Alpha",
            feed_stops: &orig_fs,
        };
        let dest = MultihopEndpoint {
            code: None,
            slug: "c",
            name: "Gamma",
            feed_stops: &dest_fs,
        };
        assert!(evaluate_multihop_trip(&orig, &dest, &map, &tg, false).is_none());
    }
}
