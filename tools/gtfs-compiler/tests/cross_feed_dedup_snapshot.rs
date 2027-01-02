//! Compiled-snapshot regression test verifying European cross-border rail deduplication.

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde_json::Value;

use gtfs_compiler::cross_feed_dedup::normalize_station_name_for_cross_feed;

const EUROPEAN_CROSS_BORDER_REGIONS: &[&str] = &["switzerland", "france", "germany"];
const RAIL_ELIGIBLE_MODES: &[&str] = &["RAIL", "HSR", "METRO", "LRT"];

fn is_european_rail_station(station: &Value) -> bool {
    let in_region = station["region"]
        .as_str()
        .is_some_and(|region| EUROPEAN_CROSS_BORDER_REGIONS.contains(&region));
    let has_rail_mode = station["modes"].as_array().is_some_and(|modes| {
        modes
            .iter()
            .filter_map(Value::as_str)
            .any(|mode| RAIL_ELIGIBLE_MODES.contains(&mode))
    });
    in_region && has_rail_mode
}

fn find_european_rail_hub_matches<'a>(stations: &'a [Value], target: &str) -> Vec<&'a Value> {
    let norm = normalize_station_name_for_cross_feed(target);
    stations
        .iter()
        .filter(|station| {
            is_european_rail_station(station)
                && normalize_station_name_for_cross_feed(station["name"].as_str().unwrap_or(""))
                    == norm
        })
        .collect()
}

fn format_station_matches(matches: &[&Value]) -> String {
    matches
        .iter()
        .map(|station| {
            let name = station["name"].as_str().unwrap_or("");
            let slug = station["slug"].as_str().unwrap_or("");
            let region = station["region"].as_str().unwrap_or("");
            let city = station["city"].as_str().unwrap_or("");
            let modes = station["modes"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(",")
                })
                .unwrap_or_default();
            let feeds = station["feeds"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(",")
                })
                .unwrap_or_default();
            format!(
                "{name} (slug={slug}, region={region}, city={city}, modes=[{modes}], feeds=[{feeds}])"
            )
        })
        .collect::<Vec<_>>()
        .join("; ")
}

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
    let zrh = find_european_rail_hub_matches(stations, "Zürich HB");
    assert_eq!(
        zrh.len(),
        1,
        "expected single Zürich HB, found {}: {}",
        zrh.len(),
        format_station_matches(&zrh)
    );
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
        let hits = find_european_rail_hub_matches(stations, target);
        assert_eq!(
            hits.len(),
            1,
            "expected single {target}, found {}: {}",
            hits.len(),
            format_station_matches(&hits)
        );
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

#[test]
fn ignores_non_rail_bus_stop_sharing_european_hub_name() {
    let stations = vec![
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-rail",
            "region": "switzerland",
            "city": "Geneva, Switzerland",
            "modes": ["RAIL"],
            "feeds": ["ch-sbb"],
        }),
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-bus",
            "region": "france",
            "city": "Paris, France",
            "modes": ["BUS"],
            "feeds": ["fr-idfm"],
        }),
    ];

    let hits = find_european_rail_hub_matches(&stations, "Genève");

    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0]["slug"], "geneve-rail");
    assert_eq!(hits[0]["feeds"], serde_json::json!(["ch-sbb"]));
}

#[test]
fn ignores_out_of_region_station_sharing_european_hub_name() {
    let stations = vec![
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-rail",
            "region": "switzerland",
            "city": "Geneva, Switzerland",
            "modes": ["RAIL"],
            "feeds": ["ch-sbb"],
        }),
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-mtl",
            "region": "montreal",
            "city": "Montreal, Canada",
            "modes": ["METRO", "BUS"],
            "feeds": ["stm"],
        }),
    ];

    let hits = find_european_rail_hub_matches(&stations, "Genève");

    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0]["slug"], "geneve-rail");
    assert_eq!(hits[0]["region"], "switzerland");
}

#[test]
fn detects_unmerged_cross_border_rail_duplicate() {
    let stations = vec![
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-ch",
            "region": "switzerland",
            "city": "Geneva, Switzerland",
            "modes": ["RAIL"],
            "feeds": ["ch-sbb"],
        }),
        serde_json::json!({
            "name": "Genève",
            "slug": "geneve-fr",
            "region": "france",
            "city": "Geneva, France",
            "modes": ["HSR"],
            "feeds": ["fr-sncf"],
        }),
    ];

    let hits = find_european_rail_hub_matches(&stations, "Genève");

    assert_eq!(hits.len(), 2);
}

#[test]
fn format_station_matches_includes_station_diagnostics() {
    let stations = [serde_json::json!({
        "name": "Genève",
        "slug": "geneve-ch",
        "region": "switzerland",
        "city": "Geneva, Switzerland",
        "modes": ["RAIL", "HSR"],
        "feeds": ["ch-sbb", "fr-sncf"],
    })];
    let refs: Vec<&Value> = stations.iter().collect();

    let formatted = format_station_matches(&refs);

    assert!(formatted.contains("Genève"));
    assert!(formatted.contains("switzerland"));
    assert!(formatted.contains("RAIL,HSR"));
    assert!(formatted.contains("ch-sbb,fr-sncf"));
}
