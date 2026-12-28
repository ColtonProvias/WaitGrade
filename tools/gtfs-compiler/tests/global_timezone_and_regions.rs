//! Integration tests for open non-NA regions/countries (GB/FR/DE) in Rust & CUE
//! and global GTFS IANA timezone resolution priority.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use gtfs_compiler::assemble::{
    compile_single_feed, run_compile_with_registry, CompileInput, CompileRegistryOptions,
};
use gtfs_compiler::config::{LoadedDataConfig, RegionId};
use gtfs_compiler::gtfs::{
    build_schedule_shard_with_options, GtfsFeed, RouteFilter, ScheduleShardOptions,
};
use waitgrade_core::shard_eval::evaluate_pair_from_shard;
use waitgrade_core::shard_io::{read_shard_capnp, LoadedShard};
use waitgrade_core::types::{DefaultServiceClass, ModeCode};

mod fixture_support;

use fixture_support::{build_zip as build_synthetic_zip, repo_root, TempDirGuard};

#[test]
fn global_gtfs_timezone_priority_and_open_region_country_validation() {
    for ok in [
        "london",
        "paris",
        "berlin",
        "ile-de-france",
        "a1",
        "bay-area",
    ] {
        assert!(RegionId::parse(ok).is_ok(), "expected valid region {ok}");
    }
    for bad in ["", "London", "-london", "london-", "bad_id", "has space"] {
        assert!(
            RegionId::parse(bad).is_err(),
            "expected invalid region {bad}"
        );
    }

    // Priority (1) stop_timezone, (2) coord-to-IANA under is_multi_timezone, (3) agency_timezone, (4) cfg fallback
    let zip = build_synthetic_zip(&[
        (
            "agency.txt",
            "agency_id,agency_name,agency_url,agency_timezone\n\
             SNCF,SNCF,https://sncf.com,Europe/Paris\n",
        ),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\nR1,TGV,Euro Rail,2\n",
        ),
        (
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,stop_timezone\n\
             STOP_TYO,Tokyo Override,48.8566,2.3522,1,,Asia/Tokyo\n\
             STOP_LON,London Coord,51.5074,-0.1278,1,,\n\
             STOP_NYC,NYC Coord,40.7128,-74.0060,1,,\n",
        ),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             WK,1,1,1,1,1,1,1,20260101,20261231\n",
        ),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WK,T1\n"),
        (
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
             T1,08:00:00,08:00:00,STOP_TYO,1\n\
             T1,09:00:00,09:00:00,STOP_LON,2\n\
             T1,10:00:00,10:00:00,STOP_NYC,3\n",
        ),
    ]);

    let filter = RouteFilter::default();
    let multi = GtfsFeed::from_zip_bytes_with_options("EuroMulti", &zip, &filter, true)
        .expect("parse multi-tz zip");
    assert_eq!(multi.agency_timezone.as_deref(), Some("Europe/Paris"));
    assert_eq!(multi.canonical_meta["STOP_TYO"].tz_offset_min, Some(540));
    assert_eq!(multi.canonical_meta["STOP_LON"].tz_offset_min, Some(0));
    assert_eq!(multi.canonical_meta["STOP_NYC"].tz_offset_min, Some(-300));

    let rep = multi.pick_representative_dates("2026-12-09");
    let empty = HashMap::new();
    let shard = build_schedule_shard_with_options(
        "sncf",
        "SNCF",
        ModeCode::Hsr,
        true,
        -480, // cfg fallback must be overridden by agency_timezone Europe/Paris (+60)
        ScheduleShardOptions {
            is_multi_timezone: true,
            default_service_class: DefaultServiceClass::Intercity,
            ..Default::default()
        },
        &multi,
        &rep,
        &empty,
        &empty,
        &empty,
        &filter,
        &HashMap::new(),
    )
    .expect("build shard");
    assert_eq!(shard.tz_offset_min, 60);

    let cue_bin = std::env::var("HOME")
        .map(|h| PathBuf::from(h).join(".local/bin/cue"))
        .ok()
        .filter(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("cue"));
    if Command::new(&cue_bin).arg("version").output().is_ok() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let cue_tmp =
            std::env::temp_dir().join(format!("waitgrade-cue-eu-{}-{nanos}", std::process::id()));
        let _ = fs::remove_dir_all(&cue_tmp);
        fs::create_dir_all(&cue_tmp).expect("mkdir cue_tmp");
        let root = repo_root();
        assert!(Command::new("cp")
            .args([
                "-r",
                root.join("cue.mod").to_str().unwrap(),
                root.join("config").to_str().unwrap(),
                cue_tmp.to_str().unwrap(),
            ])
            .status()
            .expect("cp config")
            .success());

        fs::write(
            cue_tmp.join("config/eu_probe.cue"),
            "package config\nregionMeta: {\n\
               \"london\": {label: \"London\", country: \"GB\", order: 91}\n\
               \"paris\":  {label: \"Paris\", country: \"FR\", order: 92}\n\
               \"berlin\": {label: \"Berlin\", country: \"DE\", order: 93}\n\
             }\n",
        )
        .expect("write eu_probe.cue");
        fs::write(
            cue_tmp.join("config/registry/eu_probe.cue"),
            "package registry\nmetros: {\n\
               \"london\": {id: \"0123456789abcdefghjkmnpq01\", kind: \"metro\", name: \"London\", region: \"london\", aliases: [{namespace: \"legacy_slug\", value: \"london\"}]}\n\
               \"paris\":  {id: \"0123456789abcdefghjkmnpq02\", kind: \"metro\", name: \"Paris\", region: \"paris\", aliases: [{namespace: \"legacy_slug\", value: \"paris\"}]}\n\
               \"berlin\": {id: \"0123456789abcdefghjkmnpq03\", kind: \"metro\", name: \"Berlin\", region: \"berlin\", aliases: [{namespace: \"legacy_slug\", value: \"berlin\"}]}\n\
             }\n",
        )
        .expect("write registry eu_probe.cue");

        let ok = Command::new(&cue_bin)
            .args(["vet", "-c", "./config/..."])
            .current_dir(&cue_tmp)
            .output()
            .expect("run cue vet");
        assert!(
            ok.status.success(),
            "expected EU regions (GB/FR/DE) to pass cue vet: {}",
            String::from_utf8_lossy(&ok.stderr)
        );

        fs::write(
            cue_tmp.join("config/bad_country.cue"),
            "package config\nregionMeta: \"bad-cc\": {label: \"Bad\", country: \"USA\", order: 99}\n",
        )
        .expect("write bad_country.cue");
        let bad = Command::new(&cue_bin)
            .args(["vet", "-c", "./config/..."])
            .current_dir(&cue_tmp)
            .output()
            .expect("run cue vet bad country");
        let _ = fs::remove_dir_all(&cue_tmp);
        assert!(
            !bad.status.success(),
            "expected country='USA' to fail cue vet"
        );
    }
}

const TEST_TARGET_DATE: &str = "2026-12-09";

fn build_tz_test_config(
    feed_id: &str,
    tz_offset_min: i16,
    is_multi_timezone: Option<bool>,
) -> Result<LoadedDataConfig, String> {
    let mut feed = serde_json::json!({
        "id": feed_id,
        "file": format!("{feed_id}.zip"),
        "name": format!("Feed {feed_id}"),
        "mode": "RAIL",
        "region": "test-region",
        "defaultCity": "Paris, France",
        "defaultLocode": "FRPAR",
        "tzOffsetMin": tz_offset_min,
        "railOnly": false,
        "autoIndexRail": true,
        "defaultAllowTransfers": true,
        "agencyName": format!("Agency {feed_id}"),
        "agencyUrl": "https://example.org",
        "termsUrl": "https://example.org/terms",
        "licenseName": "Open Data",
        "attributionText": "Synthetic fixture.",
        "feedKind": "gtfs",
        "coverage": {
            "includedSummary": "Rail",
            "excludedSummary": "None",
            "excludesLocalBus": false
        }
    });
    if let Some(multi) = is_multi_timezone {
        feed["isMultiTimezone"] = serde_json::Value::Bool(multi);
    }
    serde_json::from_value(serde_json::json!({
        "targetDate": TEST_TARGET_DATE,
        "regionMeta": {
            "test-region": {"label": "Test Region", "country": "FR", "order": 1}
        },
        "cityLocodeMap": {},
        "feeds": [feed],
        "regions": [{
            "region": "test-region",
            "crosswalks": [],
            "featuredTrips": []
        }],
        "curated": []
    }))
    .map_err(|e| format!("deserialize test config: {e}"))
}

fn build_tz_fixture_zip(agency_tz: &str, stops_csv: &str, stop_times_csv: &str) -> Vec<u8> {
    let agency = format!(
        "agency_id,agency_name,agency_url,agency_timezone\n\
         AG,Test Rail,https://example.org,{agency_tz}\n"
    );
    build_synthetic_zip(&[
        ("agency.txt", &agency),
        (
            "routes.txt",
            "route_id,route_short_name,route_long_name,route_type\nR1,R1,Line One,2\n",
        ),
        ("stops.txt", stops_csv),
        (
            "calendar.txt",
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n\
             WD,1,1,1,1,1,1,1,20261201,20261231\n",
        ),
        ("trips.txt", "route_id,service_id,trip_id\nR1,WD,T1\n"),
        ("stop_times.txt", stop_times_csv),
    ])
}

fn compile_feeds_dir_and_from_shards(
    tmp: &TempDirGuard,
    cfg: &LoadedDataConfig,
    zip_bytes: &[u8],
) -> Result<(Vec<u8>, Vec<u8>), String> {
    let feed_id = &cfg.feeds[0].id;
    let feeds_dir = tmp.path().join("feeds_in");
    let out_raw = tmp.path().join("out_raw");
    let shards_dir = tmp.path().join("shards_in");
    let out_shards = tmp.path().join("out_shards");
    for dir in [&feeds_dir, &shards_dir] {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }

    let zip_path = feeds_dir.join(format!("{feed_id}.zip"));
    fs::write(&zip_path, zip_bytes).map_err(|e| e.to_string())?;

    run_compile_with_registry(
        cfg,
        CompileInput::FeedsDir(&feeds_dir),
        &out_raw,
        TEST_TARGET_DATE,
        None,
        None,
        CompileRegistryOptions::default(),
    )?;
    let raw_bytes = fs::read(out_raw.join(format!("feeds/{feed_id}.schedule.capnp.bin")))
        .map_err(|e| e.to_string())?;

    let precompiled = shards_dir.join(format!("{feed_id}.schedule.capnp.bin"));
    compile_single_feed(cfg, feed_id, &zip_path, &precompiled, TEST_TARGET_DATE)?;
    run_compile_with_registry(
        cfg,
        CompileInput::FromShards(&shards_dir),
        &out_shards,
        TEST_TARGET_DATE,
        None,
        None,
        CompileRegistryOptions::default(),
    )?;
    let from_shards_bytes =
        fs::read(out_shards.join(format!("feeds/{feed_id}.schedule.capnp.bin")))
            .map_err(|e| e.to_string())?;

    Ok((raw_bytes, from_shards_bytes))
}

const SIMPLE_STOPS: &str = "stop_id,stop_name,stop_lat,stop_lon\n\
A,Alpha,48.8566,2.3522\n\
B,Beta,48.8666,2.3622\n";
const SIMPLE_STOP_TIMES: &str = "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
T1,08:00:00,08:00:00,A,1\n\
T1,08:30:00,08:30:00,B,2\n";

#[test]
fn from_shards_preserves_agency_timezone_matching_feeds_dir() -> Result<(), String> {
    let tmp = TempDirGuard::new("tz-parity-paris");
    let cfg = build_tz_test_config("paris-rail", -480, None)?;
    let zip = build_tz_fixture_zip("Europe/Paris", SIMPLE_STOPS, SIMPLE_STOP_TIMES);
    let (raw_bytes, from_shards_bytes) = compile_feeds_dir_and_from_shards(&tmp, &cfg, &zip)?;

    let raw_decoded = read_shard_capnp(&raw_bytes)?;
    let shards_decoded = read_shard_capnp(&from_shards_bytes)?;
    let raw_loaded = LoadedShard::from_bytes(&raw_bytes)?;
    let shards_loaded = LoadedShard::from_bytes(&from_shards_bytes)?;

    assert_eq!(raw_decoded.tz_offset_min, 60);
    assert_eq!(shards_decoded.tz_offset_min, 60);
    assert_eq!(raw_loaded.effective_tz_offset_min(), 60);
    assert_eq!(shards_loaded.effective_tz_offset_min(), 60);
    Ok(())
}

#[test]
fn from_shards_preserves_zero_utc_agency_timezone() -> Result<(), String> {
    let tmp = TempDirGuard::new("tz-parity-london");
    let cfg = build_tz_test_config("london-rail", -480, None)?;
    let zip = build_tz_fixture_zip("Europe/London", SIMPLE_STOPS, SIMPLE_STOP_TIMES);
    let (raw_bytes, from_shards_bytes) = compile_feeds_dir_and_from_shards(&tmp, &cfg, &zip)?;

    assert_eq!(read_shard_capnp(&raw_bytes)?.tz_offset_min, 0);
    assert_eq!(read_shard_capnp(&from_shards_bytes)?.tz_offset_min, 0);
    assert_eq!(
        LoadedShard::from_bytes(&raw_bytes)?.effective_tz_offset_min(),
        0
    );
    assert_eq!(
        LoadedShard::from_bytes(&from_shards_bytes)?.effective_tz_offset_min(),
        0
    );
    Ok(())
}

#[test]
fn from_shards_uses_cfg_tz_fallback_when_agency_timezone_missing() -> Result<(), String> {
    let tmp = TempDirGuard::new("tz-parity-fallback");
    let cfg = build_tz_test_config("fallback-rail", -360, None)?;
    let zip = build_tz_fixture_zip("", SIMPLE_STOPS, SIMPLE_STOP_TIMES);
    let (raw_bytes, from_shards_bytes) = compile_feeds_dir_and_from_shards(&tmp, &cfg, &zip)?;

    assert_eq!(read_shard_capnp(&raw_bytes)?.tz_offset_min, -360);
    assert_eq!(read_shard_capnp(&from_shards_bytes)?.tz_offset_min, -360);
    assert_eq!(
        LoadedShard::from_bytes(&raw_bytes)?.effective_tz_offset_min(),
        -360
    );
    assert_eq!(
        LoadedShard::from_bytes(&from_shards_bytes)?.effective_tz_offset_min(),
        -360
    );
    Ok(())
}

#[test]
fn from_shards_matches_feeds_dir_multi_timezone_eval_parity() -> Result<(), String> {
    let tmp = TempDirGuard::new("tz-parity-multi");
    let cfg = build_tz_test_config("multi-tz-rail", -480, Some(true))?;
    let stops = "stop_id,stop_name,stop_lat,stop_lon,stop_timezone\n\
        PAR,Paris Stop,48.8566,2.3522,\n\
        TYO,Tokyo Override,48.8666,2.3622,Asia/Tokyo\n";
    let stop_times = "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n\
        T1,08:00:00,08:00:00,PAR,1\n\
        T1,09:00:00,09:00:00,TYO,2\n";
    let zip = build_tz_fixture_zip("Europe/Paris", stops, stop_times);
    let (raw_bytes, from_shards_bytes) = compile_feeds_dir_and_from_shards(&tmp, &cfg, &zip)?;

    let raw_decoded = read_shard_capnp(&raw_bytes)?;
    let shards_decoded = read_shard_capnp(&from_shards_bytes)?;
    let raw_loaded = LoadedShard::from_bytes(&raw_bytes)?;
    let shards_loaded = LoadedShard::from_bytes(&from_shards_bytes)?;

    assert_eq!(raw_loaded.effective_tz_offset_min(), 60);
    assert_eq!(shards_loaded.effective_tz_offset_min(), 60);
    assert_eq!(raw_decoded.stops.len(), shards_decoded.stops.len());
    for (idx, stop) in raw_decoded.stops.iter().enumerate() {
        assert_eq!(stop.id, shards_decoded.stops[idx].id);
        assert_eq!(
            raw_loaded.effective_stop_tz_offset_min(idx),
            shards_loaded.effective_stop_tz_offset_min(idx),
            "stop {} effective_stop_tz_offset_min mismatch",
            stop.id
        );
    }

    let raw_eval = evaluate_pair_from_shard(
        &raw_loaded,
        &["PAR".to_string()],
        &["TYO".to_string()],
        None,
    )
    .ok_or_else(|| "feeds-dir pair evaluation returned None".to_string())?;
    let shards_eval = evaluate_pair_from_shard(
        &shards_loaded,
        &["PAR".to_string()],
        &["TYO".to_string()],
        None,
    )
    .ok_or_else(|| "from-shards pair evaluation returned None".to_string())?;

    assert_eq!(raw_eval.distance_km, shards_eval.distance_km);
    assert_eq!(raw_eval.distance_source, shards_eval.distance_source);
    assert_eq!(raw_eval.tier, shards_eval.tier);
    assert_eq!(
        serde_json::to_value(&raw_eval.summary).map_err(|e| e.to_string())?,
        serde_json::to_value(&shards_eval.summary).map_err(|e| e.to_string())?,
    );
    assert_eq!(
        serde_json::to_value(&raw_eval.weekday.eval_with_transfers).map_err(|e| e.to_string())?,
        serde_json::to_value(&shards_eval.weekday.eval_with_transfers).map_err(|e| e.to_string())?,
    );
    assert_eq!(
        serde_json::to_value(&raw_eval.saturday.eval_with_transfers).map_err(|e| e.to_string())?,
        serde_json::to_value(&shards_eval.saturday.eval_with_transfers)
            .map_err(|e| e.to_string())?,
    );
    assert_eq!(
        serde_json::to_value(&raw_eval.sunday.eval_with_transfers).map_err(|e| e.to_string())?,
        serde_json::to_value(&shards_eval.sunday.eval_with_transfers).map_err(|e| e.to_string())?,
    );
    Ok(())
}
