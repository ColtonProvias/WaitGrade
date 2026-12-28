//! Integration tests ensuring `compile_single_feed` applies CUE `transferClass`
//! and `minGuaranteedConnMin` consistently with `run_compile_with_registry` and
//! enforces the persisted transfer policy during pair evaluation.

use std::fs;

use gtfs_compiler::assemble::{
    compile_single_feed, run_compile_with_registry, CompileInput, CompileRegistryOptions,
};
use gtfs_compiler::config::{
    CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionDataConfig, RegionId,
    RegionMetaConfig,
};
use indexmap::IndexMap;
use waitgrade_core::shard_eval::evaluate_pair_from_shard;
use waitgrade_core::shard_io::{read_shard_capnp, LoadedShard};
use waitgrade_core::transfer_policy::default_transfer_class;
use waitgrade_core::types::{DefaultServiceClass, ModeCode, TransferClass};

mod fixture_support;

use fixture_support::{build_zip, TempDirGuard};

fn build_transfer_fixture_zip(layover_min: u32) -> Vec<u8> {
    let leg2_dep_min = 9 * 60 + layover_min;
    let leg2_arr_min = leg2_dep_min + 30;
    let fmt = |total: u32| format!("{:02}:{:02}:00", total / 60, total % 60);
    let stop_times = format!(
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
         T1,08:00:00,08:00:00,A,1\n\
         T1,09:00:00,09:00:00,H,2\n\
         T2,{0},{0},H,1\n\
         T2,{1},{1},B,2\n",
        fmt(leg2_dep_min),
        fmt(leg2_arr_min),
    );
    build_zip(&[
        (
            "agency.txt",
            "agency_id,agency_name,agency_url,agency_timezone\nAG,Test Rail,https://example.org,America/New_York\n",
        ),
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\n\
             A,Alpha,40.7000,-74.0000\n\
             H,Hub,40.7500,-73.9900\n\
             B,Beta,40.8000,-73.9800\n",
        ),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\n\
             R1,1,Leg One,2\n\
             R2,2,Leg Two,2\n",
        ),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             WD,1,1,1,1,1,0,0,20261201,20261231\n",
        ),
        (
            "trips.txt",
            "route_id,service_id,trip_id\nR1,WD,T1\nR2,WD,T2\n",
        ),
        ("stop_times.txt", &stop_times),
    ])
}

fn make_feed_config(
    id: &str,
    mode: ModeCode,
    service_class: Option<DefaultServiceClass>,
    transfer_class: Option<TransferClass>,
    min_guaranteed_conn_min: Option<u16>,
) -> LoadedDataConfig {
    let region = RegionId::parse("test-region").unwrap_or_else(|e| panic!("region id: {e}"));
    let feed = FeedDataConfig {
        id: id.to_string(),
        file: format!("{id}.zip"),
        url: None,
        name: format!("Feed {id}"),
        mode,
        region: region.clone(),
        default_city: "Metro".to_string(),
        default_locode: "USMET".to_string(),
        tz_offset_min: -300,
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
        default_service_class: service_class,
        transfer_class,
        min_guaranteed_conn_min,
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: format!("Agency {id}"),
        operator_group: None,
        website_url: None,
        agency_url: "https://example.org".to_string(),
        terms_url: "https://example.org/terms".to_string(),
        license_name: "Open Data".to_string(),
        attribution_text: "Synthetic fixture.".to_string(),
        license: None,
        attribution: None,
        required_disclaimer: None,
        host_provider: None,
        public_comment_url: None,
        public_comment_label: None,
        rider_advocacy_url: None,
        rider_advocacy_label: None,
        feed_kind: "gtfs".to_string(),
        coverage: CoverageSummaryConfig {
            included_summary: "Rail".to_string(),
            excluded_summary: "None".to_string(),
            excludes_local_bus: false,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    };
    let mut region_meta = IndexMap::new();
    region_meta.insert(
        region.clone(),
        RegionMetaConfig {
            label: "Test Region".to_string(),
            country: "US".to_string(),
            order: 1,
        },
    );
    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map: IndexMap::new(),
        country_fallback_cities: Vec::new(),
        feeds: vec![feed],
        regions: vec![RegionDataConfig {
            region,
            crosswalks: Vec::new(),
            featured_trips: Vec::new(),
        }],
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    }
}

fn compile_and_read(
    tmp: &TempDirGuard,
    cfg: &LoadedDataConfig,
    layover_min: u32,
) -> Result<(Vec<u8>, LoadedShard), String> {
    let feed_id = &cfg.feeds[0].id;
    let zip_path = tmp.path().join(format!("{feed_id}.zip"));
    let shard_path = tmp.path().join(format!("{feed_id}.shard.capnp"));
    fs::write(&zip_path, build_transfer_fixture_zip(layover_min)).map_err(|e| e.to_string())?;
    compile_single_feed(cfg, feed_id, &zip_path, &shard_path, "2026-12-09")?;
    let bytes = fs::read(&shard_path).map_err(|e| e.to_string())?;
    let loaded = LoadedShard::from_bytes(&bytes)?;
    Ok((bytes, loaded))
}

#[test]
fn compile_single_feed_persists_explicit_transfer_policy_and_defaults() -> Result<(), String> {
    let tmp = TempDirGuard::new("compile-feed-transfer-policy");
    let cases = [
        (
            "amtrak-like",
            ModeCode::Rail,
            Some(DefaultServiceClass::Intercity),
            Some(TransferClass::ReservedIntercity),
            Some(60),
            TransferClass::ReservedIntercity,
            60,
        ),
        (
            "intercity-30",
            ModeCode::Hsr,
            Some(DefaultServiceClass::Intercity),
            Some(TransferClass::ReservedIntercity),
            Some(30),
            TransferClass::ReservedIntercity,
            30,
        ),
        (
            "override-open",
            ModeCode::Rail,
            Some(DefaultServiceClass::Regional),
            Some(TransferClass::OpenTurnUpAndGo),
            Some(0),
            TransferClass::OpenTurnUpAndGo,
            0,
        ),
        (
            "omitted-defaults",
            ModeCode::Rail,
            Some(DefaultServiceClass::Regional),
            None,
            None,
            default_transfer_class(ModeCode::Rail, DefaultServiceClass::Regional),
            0,
        ),
    ];

    for (id, mode, svc_class, tc_in, min_in, expected_tc, expected_min) in cases {
        let cfg = make_feed_config(id, mode, svc_class, tc_in, min_in);
        let (bytes, loaded) = compile_and_read(&tmp, &cfg, 65)?;
        let decoded = read_shard_capnp(&bytes)?;
        assert_eq!(decoded.transfer_class, expected_tc, "{id} decoded");
        assert_eq!(
            decoded.min_guaranteed_conn_min, expected_min,
            "{id} decoded"
        );
        assert_eq!(loaded.transfer_class, expected_tc, "{id} loaded");
        assert_eq!(loaded.min_guaranteed_conn_min, expected_min, "{id} loaded");
    }
    Ok(())
}

#[test]
fn compile_single_feed_matches_raw_zip_assemble_transfer_policy() -> Result<(), String> {
    let tmp = TempDirGuard::new("compile-feed-policy-parity");
    let cfg = make_feed_config(
        "parity-rail",
        ModeCode::Rail,
        Some(DefaultServiceClass::Intercity),
        Some(TransferClass::ReservedIntercity),
        Some(45),
    );
    let (single_bytes, single_loaded) = compile_and_read(&tmp, &cfg, 65)?;
    let single_decoded = read_shard_capnp(&single_bytes)?;

    let raw_dir = tmp.path().join("raw");
    let out_dir = tmp.path().join("out");
    fs::create_dir_all(&raw_dir).map_err(|e| e.to_string())?;
    fs::write(
        raw_dir.join("parity-rail.zip"),
        build_transfer_fixture_zip(65),
    )
    .map_err(|e| e.to_string())?;
    run_compile_with_registry(
        &cfg,
        CompileInput::FeedsDir(&raw_dir),
        &out_dir,
        "2026-12-09",
        None,
        None,
        CompileRegistryOptions::default(),
    )?;
    let raw_bytes = fs::read(out_dir.join("feeds/parity-rail.schedule.capnp.bin"))
        .map_err(|e| e.to_string())?;
    let raw_decoded = read_shard_capnp(&raw_bytes)?;
    let raw_loaded = LoadedShard::from_bytes(&raw_bytes)?;

    assert_eq!(single_decoded.transfer_class, raw_decoded.transfer_class);
    assert_eq!(
        single_decoded.min_guaranteed_conn_min,
        raw_decoded.min_guaranteed_conn_min
    );
    assert_eq!(single_loaded.transfer_class, raw_loaded.transfer_class);
    assert_eq!(
        single_loaded.min_guaranteed_conn_min,
        raw_loaded.min_guaranteed_conn_min
    );
    Ok(())
}

#[test]
fn compile_single_feed_enforces_min_guaranteed_conn_min_in_pair_eval() -> Result<(), String> {
    let tmp = TempDirGuard::new("compile-feed-enforce-conn");
    let cfg = make_feed_config(
        "amtrak-conn",
        ModeCode::Rail,
        Some(DefaultServiceClass::Intercity),
        Some(TransferClass::ReservedIntercity),
        Some(60),
    );
    let (_, short_shard) = compile_and_read(&tmp, &cfg, 20)?;
    let (_, valid_shard) = compile_and_read(&tmp, &cfg, 65)?;

    let short_eval =
        evaluate_pair_from_shard(&short_shard, &["A".to_string()], &["B".to_string()], None)
            .ok_or_else(|| "short layover evaluation returned None".to_string())?;
    let valid_eval =
        evaluate_pair_from_shard(&valid_shard, &["A".to_string()], &["B".to_string()], None)
            .ok_or_else(|| "valid layover evaluation returned None".to_string())?;

    assert_eq!(
        short_eval.weekday.eval_with_transfers.count_raw, 0,
        "20m layover must be rejected when min_guaranteed_conn_min = 60"
    );
    assert_eq!(
        valid_eval.weekday.eval_with_transfers.count_raw, 1,
        "65m layover must be accepted when min_guaranteed_conn_min = 60"
    );
    Ok(())
}
