//! Integration tests for objective frequent-bus qualification, opposite-side
//! bus stop pairing, ADR 0003 Urban grading, and multi-metro scale compilation.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use gtfs_compiler::assemble::{run_compile_with_registry, CompileInput, CompileRegistryOptions};
use gtfs_compiler::bus_qualification::prepare_feed_for_compile;
use gtfs_compiler::config::{
    CoverageSummaryConfig, FeedDataConfig, FrequentBusConfig, LoadedDataConfig, RegionId,
    RegionMetaConfig,
};
use gtfs_compiler::gtfs::{
    build_schedule_shard_with_options, GtfsFeed, RouteFilter, ScheduleShardOptions,
};
use indexmap::IndexMap;
use waitgrade_core::shard_io::read_transfer_graph_capnp;
use waitgrade_core::tiers::grade_for_h_eff;
use waitgrade_core::types::{
    DefaultServiceClass, DistanceTier, GradeLetter, ModeCode, TransferKind,
};

mod fixture_support;

use fixture_support::{build_zip, TempDirGuard};

struct CsvTrips {
    trips: String,
    times: String,
}

impl CsvTrips {
    fn new() -> Self {
        Self {
            trips: String::from("route_id,service_id,trip_id,direction_id\n"),
            times: String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"),
        }
    }
    fn add(&mut self, r: &str, svc: &str, dir: &str, s1: &str, s2: &str, deps: &[i32]) {
        for (i, &d) in deps.iter().enumerate() {
            let tid = format!("{r}_{dir}_{svc}_{i}");
            let t1 = format!("{:02}:{:02}:00", d / 60, d % 60);
            let t2 = format!("{:02}:{:02}:00", (d + 10) / 60, (d + 10) % 60);
            self.trips.push_str(&format!("{r},{svc},{tid},{dir}\n"));
            self.times.push_str(&format!("{tid},{t1},{t1},{s1},1\n"));
            self.times.push_str(&format!("{tid},{t2},{t2},{s2},2\n"));
        }
    }
}

fn make_cfg(id: &str, reg: &str, city: &str, loc: &str) -> FeedDataConfig {
    let fb = FrequentBusConfig {
        enabled: true,
        ..Default::default()
    };
    FeedDataConfig {
        id: id.into(),
        file: format!("{id}.zip"),
        url: None,
        name: format!("{id} Transit"),
        mode: ModeCode::Bus,
        region: RegionId::parse(reg).expect("region"),
        default_city: city.into(),
        default_locode: loc.into(),
        tz_offset_min: -300,
        code_prefix: None,
        rail_only: true,
        exclude_route_types: None,
        include_route_ids: None,
        include_route_short_names: None,
        brt_route_ids: Some(vec!["brt-1".into()]),
        brt_route_id_prefixes: None,
        brt_route_short_names: None,
        frequent_buses: Some(fb),
        auth: None,
        merge_transfers: None,
        merge_directional_stops: Some(true),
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
        agency_name: format!("{id} Transit"),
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
            included_summary: "Frequent service".into(),
            excluded_summary: "Infrequent local bus".into(),
            excludes_local_bus: false,
        },
        route_tiers: None,
        stop_cities: None,
        stop_locodes: None,
    }
}

#[test]
fn objective_qualification_and_brt_mode_resolution() {
    let routes = concat!(
        "route_id,route_short_name,route_long_name,route_type\n",
        "rail-1,R1,Metro Rail,1\nbrt-1,B1,Bus Rapid,3\nbus-12,12,Route 12,3\n",
        "bus-14,14,Route 14,3\nbus-999,999,Rapid Express 999,3\nbus-77,77,Peak Shuttle 77,3\n",
    );
    let stops = concat!(
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n",
        "S1,Alpha Station,40.0000,-75.0000,0,\nS2,Beta Station,40.0100,-75.0000,0,\n",
    );
    let cal = concat!(
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
        "WD,1,1,1,1,1,0,0,20261101,20270201\nWD_BUS_ALT,1,0,0,0,0,0,0,20261101,20270201\n",
    );
    let mut csv = CsvTrips::new();
    let rail: Vec<i32> = (0..10).map(|i| 480 + i * 30).collect();
    let d45: Vec<i32> = (0..45).map(|i| 360 + i * 20).collect();
    let mut dhw: Vec<i32> = (0..26).map(|i| 420 + i * 15).collect();
    dhw.extend([1080, 1095]);
    let d999: Vec<i32> = (0..20).map(|i| 420 + i * 30).collect();
    let dmon: Vec<i32> = (0..100).map(|i| 360 + i * 5).collect();
    let dpk: Vec<i32> = (0..12).map(|i| 480 + i * 5).collect();

    for (r, svc, dir, s1, s2, deps) in [
        ("rail-1", "WD", "0", "S1", "S2", rail.as_slice()),
        ("rail-1", "WD", "1", "S2", "S1", &rail),
        ("brt-1", "WD", "0", "S1", "S2", &rail),
        ("bus-12", "WD", "0", "S1", "S2", &d45),
        ("bus-12", "WD", "1", "S2", "S1", &d45),
        ("bus-14", "WD", "0", "S1", "S2", &dhw),
        ("bus-14", "WD", "1", "S2", "S1", &dhw),
        ("bus-999", "WD", "0", "S1", "S2", &d999),
        ("bus-999", "WD", "1", "S2", "S1", &d999),
        ("bus-999", "WD_BUS_ALT", "0", "S1", "S2", &dmon),
        ("bus-77", "WD", "0", "S1", "S2", &dpk),
        ("bus-77", "WD", "1", "S2", "S1", &dpk),
    ] {
        csv.add(r, svc, dir, s1, s2, deps);
    }

    let zip = build_zip(&[
        ("routes.txt", routes),
        ("stops.txt", stops),
        ("calendar.txt", cal),
        ("trips.txt", &csv.trips),
        ("stop_times.txt", &csv.times),
    ]);
    let cfg = make_cfg("test-bus", "northeast", "Metro", "USMET");
    let parse_filter = RouteFilter::from_feed_config(&cfg);
    let mut feed =
        GtfsFeed::from_zip_bytes_with_options("Test", &zip, &parse_filter, false).expect("parse");
    let (rep, post_filter, tel) = prepare_feed_for_compile(&mut feed, &cfg, "2026-12-09");

    assert_eq!(rep.weekday.date, "2026-12-09");
    assert_eq!(
        (
            tel.candidate_routes,
            tel.qualified_routes,
            tel.pruned_routes
        ),
        (4, 2, 2)
    );
    assert!(feed.routes.contains_key("rail-1") && feed.routes.contains_key("brt-1"));
    assert!(feed.routes.contains_key("bus-12") && feed.routes.contains_key("bus-14"));
    assert!(!feed.routes.contains_key("bus-999") && !feed.routes.contains_key("bus-77"));

    let (empty_m, empty_t) = (HashMap::new(), HashMap::new());
    let shard = build_schedule_shard_with_options(
        &cfg.id,
        &cfg.name,
        cfg.mode,
        true,
        cfg.tz_offset_min,
        ScheduleShardOptions {
            default_service_class: DefaultServiceClass::Urban,
            ..Default::default()
        },
        &feed,
        &rep,
        &empty_m,
        &empty_m,
        &empty_m,
        &post_filter,
        &empty_t,
    )
    .expect("shard");
    let mode_of = |id: &str| shard.routes.iter().find(|r| r.id == id).map(|r| r.mode);
    assert_eq!(mode_of("brt-1"), Some(ModeCode::Brt));
    assert_eq!(mode_of("bus-12"), Some(ModeCode::Bus));
    assert_eq!(mode_of("bus-14"), Some(ModeCode::Bus));

    // ADR 0003 Urban cutoffs (4 / 7 / 10 / 15 min).
    for (w, g) in [
        (3.9, GradeLetter::A),
        (6.9, GradeLetter::B),
        (9.9, GradeLetter::C),
        (14.9, GradeLetter::D),
        (15.1, GradeLetter::F),
    ] {
        assert_eq!(grade_for_h_eff(Some(w), DistanceTier::Urban), g);
    }
}

#[test]
fn opposite_side_bus_stop_pairing_guardrails() {
    let routes = concat!(
        "route_id,route_short_name,route_long_name,route_type\n",
        "r-pair,10,Main,3\nr-utf,16,Saint-Andre,3\nr-perp,11,Perp,3\nr-far,12,Far,3\n",
        "r-same,13,Same,3\nr-dist,14,Dist,3\nr-rail,R1,Rail,1\nr-rb,15,Mix,3\n",
    );
    let stops = concat!(
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n",
        "P_NB,Main & 5th NB,40.0000,-75.0000,0,\nP_SB,Main & 5th SB,40.00036,-75.0000,0,\n",
        "P_N_FAR,N,40.0100,-75.0000,0,\nP_S_FAR,S,39.9900,-75.0000,0,\n",
        "U_NB,Saint-André NB,40.1200,-75.0000,0,\nU_SB,Saint-André SB,40.12036,-75.0000,0,\n",
        "U_N_FAR,René-Lévesque / André,40.1300,-75.0000,0,\nU_S_FAR,US,40.1100,-75.0000,0,\n",
        "X_N,Broadway & 2nd NB,40.0200,-75.0000,0,\nX_E,Broadway & 2nd EB,40.02027,-75.0000,0,\n",
        "X_N_FAR,XN,40.0300,-75.0000,0,\nX_E_FAR,XE,40.02027,-74.9900,0,\n",
        "F_NB,Oak & 1st NB,40.0400,-75.0000,0,\nF_SB,Oak & 1st SB,40.04081,-75.0000,0,\n",
        "F_N_FAR,FN,40.0500,-75.0000,0,\nF_S_FAR,FS,40.0300,-75.0000,0,\n",
        "S_A,Elm & 3rd,40.0600,-75.0000,0,\nS_B,Elm & 3rd,40.06045,-75.0000,0,\n",
        "S_END,SE,40.0700,-75.0000,0,\n",
        "D_5,Main & 5th St NB,40.0800,-75.0000,0,\nD_6,Main & 6th St SB,40.08054,-75.0000,0,\n",
        "D_N_FAR,DN,40.0900,-75.0000,0,\nD_S_FAR,DS,40.0700,-75.0000,0,\n",
        "R_STOP,Central Station,40.1000,-75.0000,0,\nB_STOP,Central Station NB,40.10027,-75.0000,0,\n",
        "R_END,RE,40.1100,-75.0000,0,\nB_END,BE,40.0900,-75.0000,0,\n",
    );
    let cal = concat!(
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
        "WD,1,1,1,1,1,0,0,20261101,20270201\n",
    );
    let mut csv = CsvTrips::new();
    let d45: Vec<i32> = (0..45).map(|i| 360 + i * 20).collect();
    for (r, dir, s1, s2) in [
        ("r-pair", "0", "P_NB", "P_N_FAR"),
        ("r-pair", "1", "P_SB", "P_S_FAR"),
        ("r-utf", "0", "U_NB", "U_N_FAR"),
        ("r-utf", "1", "U_SB", "U_S_FAR"),
        ("r-perp", "0", "X_N", "X_N_FAR"),
        ("r-perp", "1", "X_E", "X_E_FAR"),
        ("r-far", "0", "F_NB", "F_N_FAR"),
        ("r-far", "1", "F_SB", "F_S_FAR"),
        ("r-same", "0", "S_A", "S_END"),
        ("r-same", "0", "S_B", "S_END"),
        ("r-dist", "0", "D_5", "D_N_FAR"),
        ("r-dist", "1", "D_6", "D_S_FAR"),
        ("r-rail", "0", "R_STOP", "R_END"),
        ("r-rb", "1", "B_STOP", "B_END"),
    ] {
        csv.add(r, "WD", dir, s1, s2, &d45);
    }

    let zip = build_zip(&[
        ("routes.txt", routes),
        ("stops.txt", stops),
        ("calendar.txt", cal),
        ("trips.txt", &csv.trips),
        ("stop_times.txt", &csv.times),
    ]);
    let cfg = make_cfg("pair-test", "northeast", "Metro", "USMET");
    let parse_filter = RouteFilter::from_feed_config(&cfg);
    let mut feed =
        GtfsFeed::from_zip_bytes_with_options("Pair", &zip, &parse_filter, false).expect("parse");
    let (_, _, tel) = prepare_feed_for_compile(&mut feed, &cfg, "2026-12-09");

    assert_eq!(
        tel.paired_stops, 2,
        "only P_NB/P_SB and U_NB/U_SB should merge"
    );
    let rep = feed.stop_to_canon.get("P_NB").expect("P_NB");
    assert_eq!(Some(rep), feed.stop_to_canon.get("P_SB"));
    assert_eq!(
        feed.canonical_meta.get(rep).expect("meta").name,
        "Main & 5th"
    );
    let urep = feed.stop_to_canon.get("U_NB").expect("U_NB");
    assert_eq!(Some(urep), feed.stop_to_canon.get("U_SB"));
    assert_eq!(
        feed.canonical_meta.get(urep).expect("meta").name,
        "Saint-André"
    );
    for (a, b) in [
        ("X_N", "X_E"),
        ("F_NB", "F_SB"),
        ("S_A", "S_B"),
        ("D_5", "D_6"),
        ("R_STOP", "B_STOP"),
    ] {
        assert_ne!(
            feed.stop_to_canon.get(a),
            feed.stop_to_canon.get(b),
            "{a}/{b} must not merge"
        );
    }
}

fn write_metro_bus_zip(path: &Path, p: &str, lat: f64, lon: f64) {
    let routes =
        format!("route_id,route_short_name,route_long_name,route_type\n{p}-1,1,Line 1,3\n");
    let stops = format!(
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n\
         {p}_A,A,{:.6},{:.6},0,\n{p}_B,B,{:.6},{:.6},0,\n{p}_C,C,{:.6},{:.6},0,\n",
        lat,
        lon,
        lat + 0.0027,
        lon,
        lat + 0.0063,
        lon
    );
    let cal = concat!(
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
        "WD,1,1,1,1,1,0,0,20261101,20270201\n",
    );
    let mut csv = CsvTrips::new();
    let d: Vec<i32> = (0..45).map(|i| 360 + i * 20).collect();
    csv.add(
        &format!("{p}-1"),
        "WD",
        "0",
        &format!("{p}_A"),
        &format!("{p}_B"),
        &d,
    );
    csv.add(
        &format!("{p}-1"),
        "WD",
        "1",
        &format!("{p}_C"),
        &format!("{p}_A"),
        &d,
    );
    let zip = build_zip(&[
        ("routes.txt", &routes),
        ("stops.txt", &stops),
        ("calendar.txt", cal),
        ("trips.txt", &csv.trips),
        ("stop_times.txt", &csv.times),
    ]);
    fs::write(path, zip).expect("write zip");
}

#[test]
fn multi_metro_scale_determinism_walk_cap_and_meta_budget() {
    let dir = TempDirGuard::new("frequent-bus-scale");
    let (feeds_dir, out1, out2) = (
        dir.path().join("feeds"),
        dir.path().join("out1"),
        dir.path().join("out2"),
    );
    fs::create_dir_all(&feeds_dir).expect("mkdir feeds");
    write_metro_bus_zip(&feeds_dir.join("m1.zip"), "m1", 40.0, -75.0);
    write_metro_bus_zip(&feeds_dir.join("m1b.zip"), "m1b", 40.0027, -75.0);
    write_metro_bus_zip(&feeds_dir.join("m2.zip"), "m2", 42.0, -87.0);

    let mut region_meta = IndexMap::new();
    for (id, label, order) in [("northeast", "Northeast", 1), ("midwest", "Midwest", 2)] {
        region_meta.insert(
            RegionId::parse(id).expect("reg"),
            RegionMetaConfig {
                label: label.into(),
                country: "US".into(),
                order,
            },
        );
    }
    let cfg = LoadedDataConfig {
        target_date: "2026-12-09".into(),
        region_meta,
        city_locode_map: IndexMap::new(),
        country_fallback_cities: Vec::new(),
        feeds: vec![
            make_cfg("m1", "northeast", "Metro One", "USM01"),
            make_cfg("m1b", "northeast", "Metro One B", "USM01"),
            make_cfg("m2", "midwest", "Metro Two", "USM02"),
        ],
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    };
    let opts = CompileRegistryOptions {
        registry_bin: None,
        update_registry: true,
        ..CompileRegistryOptions::default()
    };
    for out in [&out1, &out2] {
        run_compile_with_registry(
            &cfg,
            CompileInput::FeedsDir(&feeds_dir),
            out,
            "2026-12-09",
            None,
            None,
            opts,
        )
        .expect("compile");
    }

    let meta1 = fs::read(out1.join("meta.json")).expect("meta1");
    let meta2 = fs::read(out2.join("meta.json")).expect("meta2");
    assert_eq!(meta1, meta2, "meta.json must be deterministic");
    assert!(meta1.len() < 50_000, "meta.json {} >= 50KB", meta1.len());

    let tg = read_transfer_graph_capnp(
        &fs::read(out1.join("transfers/northeast.capnp.bin")).expect("read tg"),
    )
    .expect("decode tg");
    let mut saw_within = false;
    for e in tg
        .edges
        .iter()
        .filter(|e| e.kind == TransferKind::StreetWalk)
    {
        let pair = (e.from_stop_id.as_str(), e.to_stop_id.as_str());
        if pair == ("m1_A", "m1b_A") || pair == ("m1b_A", "m1_A") {
            saw_within = true;
        }
        assert!(
            pair != ("m1_A", "m1b_C") && pair != ("m1b_C", "m1_A"),
            "bus-to-bus walk > 500m must be pruned"
        );
    }
    assert!(saw_within, "expected bus-to-bus StreetWalk within 500m");
}

#[test]
fn opposite_side_bus_stop_pairing_rtree_geometry() {
    let routes = "route_id,route_short_name,route_long_name,route_type\n\
r-sea,1,Sea,3\nr-osl,2,Osl,3\nr-idl,3,Idl,3\nr-far,4,Far,3\nr-nil,5,Nil,3\n";
    let stops = concat!(
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n",
        // SEA: ~61.7m <= 75m (issue #173 latitude shear reproduction)
        "SEA_A,Pine & 4th NB,47.60000,-122.33000,0,\nSEA_B,Pine & 4th SB,47.60040,-122.32943,0,\n",
        "SEA_N,SN,47.61000,-122.33000,0,\nSEA_S,SS,47.59000,-122.33000,0,\n",
        // OSL: ~61.0m <= 75m (high-latitude diagonal)
        "OSL_A,Storgata NB,59.91000,10.75000,0,\nOSL_B,Storgata SB,59.91040,10.75075,0,\n",
        "OSL_N,ON,59.92000,10.75000,0,\nOSL_S,OS,59.90000,10.75000,0,\n",
        // IDL: ~44.0m <= 75m (antimeridian straddle)
        "IDL_A,Meridian NB,16.80000,179.99980,0,\nIDL_B,Meridian SB,16.80010,-179.99980,0,\n",
        "IDL_N,IN,16.81000,179.99980,0,\nIDL_S,IS,16.79000,-179.99980,0,\n",
        // FAR: ~89.7m > 75m (negative control at Seattle latitude)
        "FAR_A,Pike & 9th NB,47.61000,-122.33000,0,\nFAR_B,Pike & 9th SB,47.61060,-122.32920,0,\n",
        "FAR_N,FN,47.62000,-122.33000,0,\nFAR_S,FS,47.60000,-122.33000,0,\n",
        // NIL: (0.0, 0.0) invalid coord (must not pair or panic)
        "NIL_A,Zero NB,0.0,0.0,0,\nNIL_B,Zero SB,0.0,0.0,0,\n",
        "NIL_N,NN,0.01,0.0,0,\nNIL_S,NS,-0.01,0.0,0,\n",
    );
    let cal = concat!(
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
        "WD,1,1,1,1,1,0,0,20261101,20270201\n",
    );
    let mut csv = CsvTrips::new();
    let d45: Vec<i32> = (0..45).map(|i| 360 + i * 20).collect();
    for (r, p) in [
        ("r-sea", "SEA"),
        ("r-osl", "OSL"),
        ("r-idl", "IDL"),
        ("r-far", "FAR"),
        ("r-nil", "NIL"),
    ] {
        csv.add(r, "WD", "0", &format!("{p}_A"), &format!("{p}_N"), &d45);
        csv.add(r, "WD", "1", &format!("{p}_B"), &format!("{p}_S"), &d45);
    }
    let zip = build_zip(&[
        ("routes.txt", routes),
        ("stops.txt", stops),
        ("calendar.txt", cal),
        ("trips.txt", &csv.trips),
        ("stop_times.txt", &csv.times),
    ]);
    let cfg = make_cfg("pair-rtree", "northeast", "Metro", "USMET");
    let mut feed = GtfsFeed::from_zip_bytes_with_options(
        "PairRTree",
        &zip,
        &RouteFilter::from_feed_config(&cfg),
        false,
    )
    .expect("parse");
    let (_, _, tel) = prepare_feed_for_compile(&mut feed, &cfg, "2026-12-09");
    assert_eq!(
        tel.paired_stops, 3,
        "SEA, OSL, and IDL must pair; FAR and NIL must not"
    );
    for p in ["SEA", "OSL", "IDL"] {
        assert_eq!(
            feed.stop_to_canon.get(&format!("{p}_A")),
            feed.stop_to_canon.get(&format!("{p}_B")),
            "{p} must pair"
        );
    }
    for p in ["FAR", "NIL"] {
        assert_ne!(
            feed.stop_to_canon.get(&format!("{p}_A")),
            feed.stop_to_canon.get(&format!("{p}_B")),
            "{p} must not pair"
        );
    }
}
