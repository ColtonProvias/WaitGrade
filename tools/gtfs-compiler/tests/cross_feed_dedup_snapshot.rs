//! Compiled-snapshot regression test verifying European cross-border rail deduplication.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde_json::Value;

use gtfs_compiler::cross_feed_dedup::normalize_station_name_for_cross_feed;

#[test]
fn compiled_snapshot_deduplicates_european_cross_border_stations() {
    if std::env::var("WAITGRADE_SNAPSHOT_MODE").as_deref() == Ok("synthetic") {
        eprintln!("Skipping compiled_snapshot_deduplicates_european_cross_border_stations: WAITGRADE_SNAPSHOT_MODE=synthetic");
        return;
    }
    let repo_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let index_path = repo_root.join("public/data/v1/index.json");
    let require_snaps = std::env::var("WAITGRADE_REQUIRE_SNAPSHOTS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || std::env::var("CI").is_ok();
    if !index_path.is_file() {
        assert!(!require_snaps, "Missing {}", index_path.display());
        return;
    }

    let idx: Value = serde_json::from_str(&fs::read_to_string(&index_path).unwrap()).unwrap();
    let stations = idx["stations"].as_array().unwrap();
    let zrh: Vec<&Value> = stations
        .iter()
        .filter(|s| {
            normalize_station_name_for_cross_feed(s["name"].as_str().unwrap_or("")) == "zurich hb"
        })
        .collect();
    assert_eq!(zrh.len(), 1);
    assert_eq!(zrh[0]["code"], "CHZRH-HB");
    assert_eq!(zrh[0]["city"], "Zurich, Switzerland");
    assert_eq!(zrh[0]["region"], "switzerland");
    let zrh_feeds: HashSet<&str> = zrh[0]["feeds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        zrh_feeds.contains("ch-sbb")
            && zrh_feeds.contains("fr-sncf")
            && zrh_feeds.contains("de-fernverkehr")
    );

    for target in [
        "Lausanne",
        "Basel SBB",
        "Bern",
        "Genève",
        "Stuttgart Hbf",
        "Lyon Part-Dieu",
        "Strasbourg",
    ] {
        let norm = normalize_station_name_for_cross_feed(target);
        let hits = stations
            .iter()
            .filter(|s| {
                normalize_station_name_for_cross_feed(s["name"].as_str().unwrap_or("")) == norm
            })
            .count();
        assert_eq!(hits, 1, "expected single {target}, found {hits}");
    }

    let v1_dir = repo_root.join("public/data/v1");
    let meta: Value =
        serde_json::from_str(&fs::read_to_string(v1_dir.join("meta.json")).unwrap()).unwrap();
    let bucket_count = meta["idBucketCount"].as_u64().unwrap() as usize;
    let hex_width = gtfs_compiler::id_buckets::id_bucket_hex_width(bucket_count).unwrap();
    let zrh_slug = zrh[0]["slug"].as_str().unwrap();
    let mut bucket_redirects = 0usize;
    for b in 0..bucket_count {
        let doc: Value = serde_json::from_str(
            &fs::read_to_string(v1_dir.join(format!("ids/{b:0hex_width$x}.json"))).unwrap(),
        )
        .unwrap();
        if let Some(map) = doc["stationAliases"].as_object() {
            bucket_redirects += map
                .iter()
                .filter(|(k, v)| v.as_str() == Some(zrh_slug) && k.len() == 26 && *k != zrh_slug)
                .count();
        }
    }
    assert!(
        bucket_redirects >= 1,
        "expected retired duplicate UUID redirect for Zürich HB in v1/ids/*.json"
    );
}
