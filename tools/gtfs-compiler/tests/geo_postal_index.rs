#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeMap;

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

fn synthetic_region_meta() -> IndexMap<RegionId, RegionMetaConfig> {
    IndexMap::from([
        (rid("nyc"), region_meta("US")),
        (rid("bay-area"), region_meta("US")),
        (rid("toronto"), region_meta("CA")),
        (rid("japan"), region_meta("JP")),
        (rid("switzerland"), region_meta("CH")),
        (rid("france"), region_meta("FR")),
        (rid("germany"), region_meta("DE")),
    ])
}

#[test]
fn synthetic_places_index_without_cross_contamination() {
    // Arrange: offline synthetic rows mirroring US, CH, JP, DE, FR postal formats
    let meta = synthetic_region_meta();
    let rows = [
        ("zip", "10001", "nyc"),
        ("zip", "94102", "bay-area"),
        ("postal", "1003", "switzerland"),
        ("postal", "100-0005", "japan"),
        ("postal", "10117", "germany"),
        ("postal", "75001", "france"),
        ("postal", "M5V 3L9", "toronto"),
    ];
    let mut index = GeoPostalIndex::new();

    // Act
    for (kind, key, region_raw) in rows {
        let region = rid(region_raw);
        let is_us = is_us_region(&region, &meta);
        index.record_place(kind, key, &region, is_us);
    }
    let maps = index.finish();

    // Assert
    assert_eq!(maps.zip3_to_region.get("100"), Some(&rid("nyc")));
    assert_eq!(maps.zip3_to_region.get("941"), Some(&rid("bay-area")));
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
    // Arrange
    let mut index = GeoPostalIndex::new();

    // Act
    index.record_place("zip", "1003", &rid("switzerland"), false);
    index.record_place("zip", "10117", &rid("germany"), false);
    index.record_place("zip", "100-0005", &rid("japan"), false);
    index.record_place("zip", "10001", &rid("nyc"), true);
    let maps = index.finish();

    // Assert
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
