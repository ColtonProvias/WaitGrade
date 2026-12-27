//! Integration tests for resilient `name:` stop-selector matching across rotated
//! upstream `stop_id`s (e.g., `de-fernverkehr`) and the `isFeatured` <-> emitted
//! `feeds/<feed_id>.schedule.capnp.bin` shard invariant (no eager `stations/` or
//! `trips/` snapshots).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Write};
use std::path::Path;

use indexmap::IndexMap;
use serde_json::Value;
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::{DefaultServiceClass, ModeCode};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use gtfs_compiler::assemble::{
    compile_single_feed_with_registry, run_compile_with_registry, CompileInput,
    CompileRegistryOptions,
};
use gtfs_compiler::config::{
    CoverageSummaryConfig, CrosswalkStationConfig, FeaturedTripObject, FeedDataConfig,
    FeedStopValue, LoadedDataConfig, RegionDataConfig, RegionId, RegionMetaConfig,
};
use gtfs_compiler::registry::EntityRegistry;

fn make_gtfs_zip(stop_ids: [&str; 4]) -> Vec<u8> {
    let [ber, muc, ham, nue] = stop_ids;
    let stops_csv = format!(
        "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n\
         {ber},S+U Berlin Hauptbahnhof,52.525604,13.369075,1,\n\
         {ber}_p1,Berlin Hbf,52.525604,13.369075,0,{ber}\n\
         {muc},München Hbf,48.14029,11.559602,1,\n\
         {muc}_p1,München Hbf,48.14029,11.559602,0,{muc}\n\
         {ham},Hamburg Hbf Fernbahn,53.55274,10.006905,1,\n\
         {ham}_p1,Hamburg Hbf,53.55274,10.006905,0,{ham}\n\
         {nue},Nürnberg Hbf,49.44559,11.08298,1,\n\
         {nue}_p1,Nürnberg Hbf,49.44559,11.08298,0,{nue}\n"
    );
    let agency_csv = "agency_id,agency_name,agency_url,agency_timezone\n\
                      DB,DB Fernverkehr,https://bahn.de,Europe/Berlin\n";
    let routes_csv = "route_id,agency_id,route_short_name,route_long_name,route_type\n\
                      R1,DB,ICE 1,Berlin - Munich,101\n\
                      R2,DB,ICE 2,Berlin - Hamburg,101\n";
    let calendar_csv =
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
                        SVC_ALL,1,1,1,1,1,1,1,20260101,20261231\n";

    let mut trips_csv = String::from("route_id,service_id,trip_id,direction_id\n");
    let mut stop_times_csv =
        String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
    for hour in 6..20 {
        let tid1 = format!("T_BM_{hour:02}");
        trips_csv.push_str(&format!("R1,SVC_ALL,{tid1},0\n"));
        stop_times_csv.push_str(&format!(
            "{tid1},{hour:02}:00:00,{hour:02}:00:00,{ber}_p1,1\n\
             {tid1},{:02}:30:00,{:02}:30:00,{nue}_p1,2\n\
             {tid1},{:02}:45:00,{:02}:45:00,{muc}_p1,3\n",
            hour + 2,
            hour + 2,
            hour + 3,
            hour + 3
        ));
        let tid2 = format!("T_BH_{hour:02}");
        trips_csv.push_str(&format!("R2,SVC_ALL,{tid2},0\n"));
        stop_times_csv.push_str(&format!(
            "{tid2},{hour:02}:15:00,{hour:02}:15:00,{ber}_p1,1\n\
             {tid2},{:02}:00:00,{:02}:00:00,{ham}_p1,2\n",
            hour + 2,
            hour + 2
        ));
    }

    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, content) in [
            ("agency.txt", agency_csv),
            ("stops.txt", stops_csv.as_str()),
            ("routes.txt", routes_csv),
            ("calendar.txt", calendar_csv),
            ("trips.txt", trips_csv.as_str()),
            ("stop_times.txt", stop_times_csv.as_str()),
        ] {
            z.start_file(name, opts).unwrap();
            z.write_all(content.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

fn make_de_config(crosswalks: Vec<CrosswalkStationConfig>) -> LoadedDataConfig {
    let germany = RegionId::parse("germany").unwrap();
    let mut region_meta = IndexMap::new();
    region_meta.insert(
        germany.clone(),
        RegionMetaConfig {
            label: "Germany".to_string(),
            country: "DE".to_string(),
            order: 1,
        },
    );
    let city_locode_map = IndexMap::from([
        ("Berlin, Germany".to_string(), "DEBER".to_string()),
        ("Munich, Germany".to_string(), "DEMUC".to_string()),
        ("Hamburg, Germany".to_string(), "DEHAM".to_string()),
        ("Nuremberg, Germany".to_string(), "DENUE".to_string()),
    ]);
    let stop_cities = IndexMap::from([
        (
            "name:S+U Berlin Hauptbahnhof".to_string(),
            "Berlin, Germany".to_string(),
        ),
        (
            "name:Nürnberg Hbf".to_string(),
            "Nuremberg, Germany".to_string(),
        ),
    ]);

    let feed = FeedDataConfig {
        id: "de-fernverkehr".to_string(),
        file: "de-fernverkehr.zip".to_string(),
        url: None,
        name: "DB Fernverkehr".to_string(),
        mode: ModeCode::Hsr,
        region: germany.clone(),
        default_city: "Berlin, Germany".to_string(),
        default_locode: "DEBER".to_string(),
        tz_offset_min: 60,
        code_prefix: Some("FV".to_string()),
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
        default_service_class: Some(DefaultServiceClass::Intercity),
        transfer_class: None,
        min_guaranteed_conn_min: Some(30),
        directional_slash_tokens: None,
        strip_name_suffixes: None,
        branding: None,
        agency_name: "DB Fernverkehr AG".to_string(),
        operator_group: None,
        website_url: None,
        agency_url: "https://gtfs.de/".to_string(),
        terms_url: "https://creativecommons.org/licenses/by/4.0/".to_string(),
        license_name: "CC BY 4.0".to_string(),
        attribution_text: "Data provided by DELFI e.V. via gtfs.de.".to_string(),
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
        stop_cities: Some(stop_cities),
        stop_locodes: None,
    };

    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta,
        city_locode_map,
        country_fallback_cities: vec!["Germany".into()],
        feeds: vec![feed],
        regions: vec![RegionDataConfig {
            region: germany,
            crosswalks,
            featured_trips: vec![FeaturedTripObject {
                origin: "DEBER-HBF".to_string(),
                dest: "DEMUC-HBF".to_string(),
                comparisons: None,
            }],
        }],
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    }
}

fn make_cw(code: &str, name: &str, city: &str, feed_id: &str, sel: &str) -> CrosswalkStationConfig {
    let feed_stops = IndexMap::from([(feed_id.into(), FeedStopValue::One(sel.into()))]);
    CrosswalkStationConfig {
        code: code.into(),
        name: name.into(),
        city: city.into(),
        subtitle: None,
        region: Some(RegionId::parse("germany").unwrap()),
        aliases: None,
        is_featured: Some(true),
        feed_stops,
    }
}

fn assert_all_featured_resolve_in_shards(out_dir: &Path) -> Value {
    assert!(
        !out_dir.join("stations").exists(),
        "stations/ must not exist"
    );
    assert!(!out_dir.join("trips").exists(), "trips/ must not exist");
    let raw = fs::read(out_dir.join("index.json")).expect("read index.json");
    let index_val: Value = serde_json::from_slice(&raw).expect("parse index.json");
    let mut shards = HashMap::<String, LoadedShard>::new();
    for st in index_val["stations"].as_array().expect("stations array") {
        if st["isFeatured"].as_bool() != Some(true) {
            continue;
        }
        let (slug, code) = (st["slug"].as_str().unwrap(), st["code"].as_str().unwrap());
        let fs_map: std::collections::BTreeMap<String, FeedStopValue> =
            serde_json::from_value(st["feedStops"].clone()).expect("feedStops map");
        assert!(!fs_map.is_empty(), "{code} ({slug}) empty feedStops");
        for (fid, val) in fs_map {
            let sh = shards.entry(fid.clone()).or_insert_with(|| {
                let p = out_dir
                    .join("feeds")
                    .join(format!("{fid}.schedule.capnp.bin"));
                LoadedShard::from_bytes(&fs::read(&p).expect("read shard")).expect("parse shard")
            });
            for sid in val.as_vec() {
                assert!(
                    sh.derived.stop_idx_by_id.contains_key(&sid),
                    "{code} {fid}:{sid} missing"
                );
            }
        }
    }
    index_val
}

#[test]
fn name_selectors_survive_arbitrary_stop_id_rotation_across_compile_feed_and_assemble() {
    let tmp = std::env::temp_dir().join(format!("wg-cw-rotate-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();

    let cfg = make_de_config(
        [
            (
                "DEBER-HBF",
                "Berlin Hauptbahnhof",
                "Berlin, Germany",
                "name:S+U Berlin Hauptbahnhof",
            ),
            (
                "DEMUC-HBF",
                "München Hbf",
                "Munich, Germany",
                "name:München Hbf",
            ),
            (
                "DEHAM-HBF",
                "Hamburg Hbf",
                "Hamburg, Germany",
                "name:Hamburg Hbf Fernbahn",
            ),
        ]
        .into_iter()
        .map(|(c, n, city, sel)| make_cw(c, n, city, "de-fernverkehr", sel))
        .collect(),
    );

    let reg_bin = tmp.join("registry.capnp.bin");
    let reg_opts = CompileRegistryOptions {
        registry_bin: Some(reg_bin.as_path()),
        update_registry: true,
        ..CompileRegistryOptions::default()
    };

    // Day 1: original base36 stop_ids
    let zip1 = tmp.join("day1.zip");
    fs::write(&zip1, make_gtfs_zip(["4030", "11vv", "d57m", "9x1a"])).unwrap();
    let shards1 = tmp.join("shards1");
    let out1 = tmp.join("out1");
    compile_single_feed_with_registry(
        &cfg,
        "de-fernverkehr",
        &zip1,
        &shards1.join("de-fernverkehr.schedule.capnp.bin"),
        &cfg.target_date,
        reg_opts,
    )
    .expect("day1 compile-feed");
    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards1),
        &out1,
        &cfg.target_date,
        None,
        None,
        reg_opts,
    )
    .expect("day1 assemble");

    let idx1 = assert_all_featured_resolve_in_shards(&out1);
    let stations1: HashMap<&str, &Value> = idx1["stations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["name"].as_str().unwrap(), s))
        .collect();
    assert_eq!(stations1.len(), 4);
    assert_eq!(
        stations1["Berlin Hauptbahnhof"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("4030")
    );
    assert_eq!(
        stations1["München Hbf"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("11vv")
    );
    assert_eq!(
        stations1["Hamburg Hbf"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("d57m")
    );
    assert_eq!(
        stations1["Nürnberg Hbf"]["city"].as_str(),
        Some("Nuremberg, Germany")
    );
    let ent_idx1: Value =
        serde_json::from_slice(&fs::read(out1.join("entity-index.json")).unwrap()).unwrap();
    let denue_id = ent_idx1["locationAliases"]["denue"]
        .as_str()
        .expect("denue location alias");
    assert!(waitgrade_core::entity_id::is_canonical_entity_id(denue_id));
    assert_eq!(
        stations1["Nürnberg Hbf"]["citySlug"].as_str(),
        Some(denue_id)
    );
    assert_eq!(idx1["featuredTrips"].as_array().unwrap().len(), 1);

    let (_, reg_after_day1) = EntityRegistry::load_capnp_file(&reg_bin).unwrap();
    let day1_station_count = reg_after_day1.counts().stations;

    // Day 2: every single base36 stop_id rotated arbitrarily
    let zip2 = tmp.join("day2.zip");
    fs::write(&zip2, make_gtfs_zip(["1yl3", "2ede", "4d1x", "z8k2"])).unwrap();
    let shards2 = tmp.join("shards2");
    let out2 = tmp.join("out2");
    compile_single_feed_with_registry(
        &cfg,
        "de-fernverkehr",
        &zip2,
        &shards2.join("de-fernverkehr.schedule.capnp.bin"),
        &cfg.target_date,
        reg_opts,
    )
    .expect("day2 compile-feed");
    run_compile_with_registry(
        &cfg,
        CompileInput::FromShards(&shards2),
        &out2,
        &cfg.target_date,
        None,
        None,
        reg_opts,
    )
    .expect("day2 assemble");

    let idx2 = assert_all_featured_resolve_in_shards(&out2);
    let stations2: HashMap<&str, &Value> = idx2["stations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["name"].as_str().unwrap(), s))
        .collect();
    assert_eq!(stations2.len(), 4);
    for name in [
        "Berlin Hauptbahnhof",
        "München Hbf",
        "Hamburg Hbf",
        "Nürnberg Hbf",
    ] {
        assert_eq!(
            stations1[name]["slug"], stations2[name]["slug"],
            "canonical slug for {name} must remain stable across stop_id rotation"
        );
    }
    assert_eq!(
        stations2["Berlin Hauptbahnhof"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("1yl3")
    );
    assert_eq!(
        stations2["München Hbf"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("2ede")
    );
    assert_eq!(
        stations2["Hamburg Hbf"]["feedStops"]["de-fernverkehr"].as_str(),
        Some("4d1x")
    );
    assert_eq!(
        stations2["Nürnberg Hbf"]["city"].as_str(),
        Some("Nuremberg, Germany")
    );
    assert_eq!(
        stations2["Nürnberg Hbf"]["citySlug"], stations1["Nürnberg Hbf"]["citySlug"],
        "canonical Location UUIDv4 for Nuremberg must remain stable across stop_id rotation"
    );
    assert_eq!(idx2["featuredTrips"].as_array().unwrap().len(), 1);

    let (_, reg_after_day2) = EntityRegistry::load_capnp_file(&reg_bin).unwrap();
    assert_eq!(
        reg_after_day2.counts().stations,
        day1_station_count,
        "stop_id rotation must mint zero duplicate station entities"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn assemble_rejects_unmatched_featured_crosswalk_in_loaded_feed() {
    let tmp = std::env::temp_dir().join(format!("wg-cw-feat-err-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let feeds_dir = tmp.join("feeds");
    fs::create_dir_all(&feeds_dir).unwrap();
    fs::write(
        feeds_dir.join("de-fernverkehr.zip"),
        make_gtfs_zip(["1yl3", "2ede", "4d1x", "z8k2"]),
    )
    .unwrap();

    let cfg = make_de_config(
        [
            (
                "DEBER-HBF",
                "Berlin Hauptbahnhof",
                "Berlin, Germany",
                "name:S+U Berlin Hauptbahnhof",
            ),
            (
                "DEMUC-HBF",
                "München Hbf",
                "Munich, Germany",
                "name:Nonexistent Station Name",
            ),
        ]
        .into_iter()
        .map(|(c, n, city, sel)| make_cw(c, n, city, "de-fernverkehr", sel))
        .collect(),
    );

    let out_dir = tmp.join("out");
    let err = run_compile_with_registry(
        &cfg,
        CompileInput::FeedsDir(&feeds_dir),
        &out_dir,
        &cfg.target_date,
        None,
        None,
        CompileRegistryOptions::default(),
    )
    .expect_err("unmatched featured crosswalk in loaded feed must fail assembly");
    assert!(
        err.contains("DEMUC-HBF"),
        "expected error mentioning DEMUC-HBF, got: {err}"
    );
    assert!(
        !out_dir.join("index.json").exists(),
        "failed assembly must not publish a broken index.json"
    );

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn partial_feed_compile_omits_unloaded_featured_crosswalk_without_violating_invariant() {
    let tmp = std::env::temp_dir().join(format!("wg-cw-partial-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let feeds_dir = tmp.join("feeds");
    fs::create_dir_all(&feeds_dir).unwrap();
    fs::write(
        feeds_dir.join("de-fernverkehr.zip"),
        make_gtfs_zip(["1yl3", "2ede", "4d1x", "z8k2"]),
    )
    .unwrap();

    let cfg = make_de_config(vec![
        make_cw(
            "DEBER-HBF",
            "Berlin Hauptbahnhof",
            "Berlin, Germany",
            "de-fernverkehr",
            "name:S+U Berlin Hauptbahnhof",
        ),
        make_cw(
            "DEBER-ALX",
            "Alexanderplatz",
            "Berlin, Germany",
            "de-vbb",
            "de:11000:900100003",
        ),
    ]);

    let out_dir = tmp.join("out");
    run_compile_with_registry(
        &cfg,
        CompileInput::FeedsDir(&feeds_dir),
        &out_dir,
        &cfg.target_date,
        None,
        None,
        CompileRegistryOptions::default(),
    )
    .expect("partial-feed compile should omit crosswalks whose feeds are not loaded");

    let idx = assert_all_featured_resolve_in_shards(&out_dir);
    let codes: Vec<&str> = idx["stations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["code"].as_str().unwrap())
        .collect();
    assert!(codes.contains(&"DEBER-HBF") && !codes.contains(&"DEBER-ALX"));

    let _ = fs::remove_dir_all(&tmp);
}
