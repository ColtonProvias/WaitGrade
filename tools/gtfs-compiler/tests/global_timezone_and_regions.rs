//! Integration tests for open non-NA regions/countries (GB/FR/DE) in Rust & CUE
//! and global GTFS IANA timezone resolution priority.

use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use gtfs_compiler::config::RegionId;
use gtfs_compiler::gtfs::{build_schedule_shard_with_options, GtfsFeed, RouteFilter};
use waitgrade_core::types::{DefaultServiceClass, ModeCode};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("repo root")
        .to_path_buf()
}

fn build_synthetic_zip(files: &[(&str, &str)]) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default();
        for (name, content) in files {
            zip.start_file(*name, opts).expect("start zip entry");
            zip.write_all(content.as_bytes()).expect("write zip entry");
        }
        zip.finish().expect("finish zip");
    }
    buf.into_inner()
}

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
        true,
        DefaultServiceClass::Intercity,
        None,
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
