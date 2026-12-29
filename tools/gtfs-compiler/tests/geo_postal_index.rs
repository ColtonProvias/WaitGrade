#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

use gtfs_compiler::config::{RegionId, RegionMetaConfig};
use gtfs_compiler::geo_postal::{is_us_region, GeoPostalIndex};
use indexmap::IndexMap;

fn rid(s: &str) -> RegionId {
    RegionId::parse(s).unwrap()
}

fn region_meta(country: &str) -> RegionMetaConfig {
    RegionMetaConfig {
        label: country.to_string(),
        country: country.to_string(),
        order: 1,
    }
}

#[test]
fn places_tsv_has_no_non_us_zip_rows() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let tsv_path = manifest_dir.join("../../config/geo/places.tsv");
    let raw = fs::read_to_string(&tsv_path).expect("read config/geo/places.tsv");

    let non_us_regions: HashSet<&str> = [
        "toronto",
        "montreal",
        "japan",
        "switzerland",
        "france",
        "germany",
    ]
    .into_iter()
    .collect();

    let mut offenders = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if idx == 0 && cols.first() == Some(&"kind") {
            continue;
        }
        if cols.len() >= 4 && cols[0] == "zip" && non_us_regions.contains(cols[3]) {
            offenders.push(format!("{}: {} {} {}", idx + 1, cols[0], cols[1], cols[3]));
        }
    }

    assert!(
        offenders.is_empty(),
        "found non-US rows tagged as zip in places.tsv:\n{}",
        offenders.join("\n")
    );
}

#[test]
fn real_places_tsv_indexes_without_cross_contamination() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let tsv_path = manifest_dir.join("../../config/geo/places.tsv");
    let raw = fs::read_to_string(&tsv_path).expect("read config/geo/places.tsv");

    let mut meta = IndexMap::new();
    meta.insert(rid("nyc"), region_meta("US"));
    meta.insert(rid("bay-area"), region_meta("US"));
    meta.insert(rid("chicago"), region_meta("US"));
    meta.insert(rid("boston"), region_meta("US"));
    meta.insert(rid("dc-baltimore"), region_meta("US"));
    meta.insert(rid("philadelphia"), region_meta("US"));
    meta.insert(rid("los-angeles"), region_meta("US"));
    meta.insert(rid("seattle"), region_meta("US"));
    meta.insert(rid("national"), region_meta("US"));
    meta.insert(rid("toronto"), region_meta("CA"));
    meta.insert(rid("montreal"), region_meta("CA"));
    meta.insert(rid("japan"), region_meta("JP"));
    meta.insert(rid("switzerland"), region_meta("CH"));
    meta.insert(rid("france"), region_meta("FR"));
    meta.insert(rid("germany"), region_meta("DE"));

    let mut index = GeoPostalIndex::new();
    for (idx, line) in raw.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if idx == 0 && cols.first() == Some(&"kind") {
            continue;
        }
        if cols.len() >= 4 {
            let region = rid(cols[3]);
            let is_us = is_us_region(&region, &meta);
            index.record_place(cols[0], cols[1], &region, is_us);
        }
    }

    let maps = index.finish();
    assert_eq!(maps.zip3_to_region.get("100"), Some(&rid("nyc")));
    assert_eq!(
        maps.postal_prefix_to_regions.get("1003"),
        Some(&vec![rid("switzerland")])
    );
    assert_eq!(
        maps.postal_prefix_to_regions.get("100-"),
        Some(&vec![rid("japan")])
    );
    assert_eq!(
        maps.postal_prefix_to_regions.get("10117"),
        Some(&vec![rid("germany")])
    );
    assert_eq!(
        maps.postal_prefix_to_regions.get("75001"),
        Some(&vec![rid("france")])
    );
    assert!(
        !maps.postal_prefix_to_regions.contains_key("100"),
        "international entries must not emit bare 3-digit prefix 100"
    );

    let non_us_zip3: BTreeMap<_, _> = maps
        .zip3_to_region
        .iter()
        .filter(|(_, r)| !is_us_region(r, &meta))
        .collect();
    assert!(
        non_us_zip3.is_empty(),
        "zip3_to_region must only contain US regions: {non_us_zip3:?}"
    );
}

#[test]
fn non_us_zip_tag_is_still_excluded_from_zip3_counts() {
    let mut index = GeoPostalIndex::new();
    index.record_place("zip", "1003", &rid("switzerland"), false);
    index.record_place("zip", "10117", &rid("germany"), false);
    index.record_place("zip", "100-0005", &rid("japan"), false);
    index.record_place("zip", "10001", &rid("nyc"), true);

    let maps = index.finish();
    assert_eq!(maps.zip3_to_region.get("100"), Some(&rid("nyc")));
    assert_eq!(maps.zip3_to_region.get("101"), None);
    assert_eq!(
        maps.postal_prefix_to_regions.get("1003"),
        Some(&vec![rid("switzerland")])
    );
    assert_eq!(
        maps.postal_prefix_to_regions.get("10117"),
        Some(&vec![rid("germany")])
    );
    assert_eq!(
        maps.postal_prefix_to_regions.get("100-"),
        Some(&vec![rid("japan")])
    );
}
