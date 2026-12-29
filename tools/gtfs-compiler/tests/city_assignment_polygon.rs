#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, HashMap};

use gtfs_compiler::city_assignment::CitySpatialIndex;
use gtfs_compiler::config::{FeedDataConfig, RegionId, RegionMetaConfig};
use gtfs_compiler::geo_polygon::{AdminBoundary, AdminBoundaryIndex};
use gtfs_compiler::location_registry::seed_locode_for_city;
use gtfs_compiler::registry::{AliasNamespace, EntityKind, EntityRegistry};
use indexmap::IndexMap;

fn make_feed(id: &str, region: &str, default_city: &str) -> FeedDataConfig {
    serde_json::from_value(serde_json::json!({
        "id": id,
        "agency": id,
        "file": format!("{id}.zip"),
        "name": id,
        "mode": "RAIL",
        "region": region,
        "defaultCity": default_city,
        "defaultLocode": "XXYYY",
        "tzOffsetMin": 0,
        "defaultAllowTransfers": true,
        "termsUrl": "https://example.com",
        "licenseName": "Test",
        "attributionText": "Test",
        "feedKind": "gtfs-static-regular",
        "coverage": { "includedSummary": "", "excludedSummary": "" }
    }))
    .unwrap()
}

fn make_region_meta(pairs: &[(&str, &str)]) -> IndexMap<RegionId, RegionMetaConfig> {
    let mut map = IndexMap::new();
    for (id, country) in pairs {
        map.insert(
            RegionId::parse(id).unwrap(),
            RegionMetaConfig {
                label: (*id).to_string(),
                country: (*country).to_string(),
                order: 1,
            },
        );
    }
    map
}

fn rect_ring(min_lon: f64, min_lat: f64, max_lon: f64, max_lat: f64) -> Vec<[f64; 2]> {
    vec![
        [min_lon, min_lat],
        [max_lon, min_lat],
        [max_lon, max_lat],
        [min_lon, max_lat],
        [min_lon, min_lat],
    ]
}

fn us_rollup_rules() -> BTreeMap<String, BTreeMap<String, String>> {
    BTreeMap::from([(
        "US".to_string(),
        BTreeMap::from([
            ("Brooklyn, NY".to_string(), "New York, NY".to_string()),
            ("Queens, NY".to_string(), "New York, NY".to_string()),
            ("The Bronx, NY".to_string(), "New York, NY".to_string()),
            ("Staten Island, NY".to_string(), "New York, NY".to_string()),
        ]),
    )])
}

#[test]
fn polygon_containment_beats_closer_neighbor_centroid() {
    // Arrange: City A spans lon [-74.02, -73.98], lat [40.70, 40.74].
    // City B's centroid sits closer to the query point (40.72, -73.985) than A's centroid,
    // yet the query point is strictly inside A's polygon (and outside B's).
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![
        AdminBoundary {
            wof_id: 1001,
            label: "Alpha City, NY".to_string(),
            country: "US".to_string(),
            parent_label: None,
            bbox: [40.70, -74.02, 40.74, -73.98],
            rings: vec![vec![rect_ring(-74.02, 40.70, -73.98, 40.74)]],
        },
        AdminBoundary {
            wof_id: 1002,
            label: "Beta City, NY".to_string(),
            country: "US".to_string(),
            parent_label: None,
            bbox: [40.70, -73.979, 40.74, -73.97],
            rings: vec![vec![rect_ring(-73.979, 40.70, -73.97, 40.74)]],
        },
    ]);
    let mut explicit_coords = HashMap::new();
    explicit_coords.insert("Alpha City, NY".to_string(), vec![(40.72, -74.015)]);
    explicit_coords.insert("Beta City, NY".to_string(), vec![(40.72, -73.975)]);
    let locodes = IndexMap::from([
        ("Alpha City, NY".to_string(), "USALP".to_string()),
        ("Beta City, NY".to_string(), "USBET".to_string()),
    ]);
    let fallbacks = vec!["United States".to_string()];
    let meta = make_region_meta(&[("nyc", "US")]);
    let feed = make_feed("test-rail", "nyc", "United States");
    let idx = CitySpatialIndex::from_explicit_coords(&locodes, &fallbacks, &explicit_coords)
        .with_boundaries(boundaries, us_rollup_rules());

    // Act
    let city = idx.resolve_auto_stop_city(&feed, None, 40.72, -73.985, &meta, &fallbacks);

    // Assert
    assert_eq!(city, "Alpha City, NY");
}

#[test]
fn polygon_interior_hole_excludes_point_inside_hole() {
    // Arrange: outer square [40.0..41.0, -74.0..-73.0] with hole [40.4..40.6, -73.6..-73.4].
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![AdminBoundary {
        wof_id: 2001,
        label: "Ringtown, NJ".to_string(),
        country: "US".to_string(),
        parent_label: None,
        bbox: [40.0, -74.0, 41.0, -73.0],
        rings: vec![vec![
            rect_ring(-74.0, 40.0, -73.0, 41.0),
            rect_ring(-73.6, 40.4, -73.4, 40.6),
        ]],
    }]);
    let fallbacks = vec!["United States".to_string()];
    let meta = make_region_meta(&[("nyc", "US")]);
    let feed = make_feed("test-rail", "nyc", "United States");
    let idx = CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &HashMap::new())
        .with_boundaries(boundaries, us_rollup_rules());

    // Act
    let inside_outer = idx.resolve_auto_stop_city(&feed, None, 40.2, -73.2, &meta, &fallbacks);
    let inside_hole = idx.resolve_auto_stop_city(&feed, None, 40.5, -73.5, &meta, &fallbacks);

    // Assert
    assert_eq!(inside_outer, "Ringtown, NJ");
    assert_eq!(inside_hole, "United States");
}

#[test]
fn country_borough_rollup_maps_brooklyn_and_queens_to_new_york_ny() {
    // Arrange
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![
        AdminBoundary {
            wof_id: 421205765,
            label: "Brooklyn, NY".to_string(),
            country: "US".to_string(),
            parent_label: Some("New York, NY".to_string()),
            bbox: [40.57, -74.05, 40.74, -73.83],
            rings: vec![vec![rect_ring(-74.05, 40.57, -73.83, 40.74)]],
        },
        AdminBoundary {
            wof_id: 421205767,
            label: "Queens, NY".to_string(),
            country: "US".to_string(),
            parent_label: Some("New York, NY".to_string()),
            bbox: [40.54, -73.96, 40.80, -73.70],
            rings: vec![vec![rect_ring(-73.96, 40.54, -73.70, 40.80)]],
        },
    ]);
    let fallbacks = vec!["United States".to_string()];
    let meta = make_region_meta(&[("nyc", "US")]);
    let feed = make_feed("mta-subway", "nyc", "United States");
    let idx = CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &HashMap::new())
        .with_boundaries(boundaries, us_rollup_rules());

    // Act
    let brooklyn = idx.resolve_auto_stop_city(&feed, None, 40.6782, -73.9442, &meta, &fallbacks);
    let queens = idx.resolve_auto_stop_city(&feed, None, 40.7421, -73.7694, &meta, &fallbacks);

    // Assert
    assert_eq!(brooklyn, "New York, NY");
    assert_eq!(queens, "New York, NY");
}

#[test]
fn explicit_stop_cities_override_wins_over_polygon_containment() {
    // Arrange
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![AdminBoundary {
        wof_id: 3001,
        label: "Polygon City, NJ".to_string(),
        country: "US".to_string(),
        parent_label: None,
        bbox: [40.65, -74.25, 40.75, -74.10],
        rings: vec![vec![rect_ring(-74.25, 40.65, -74.10, 40.75)]],
    }]);
    let fallbacks = vec!["United States".to_string()];
    let meta = make_region_meta(&[("nyc", "US")]);
    let feed = make_feed("njt-rail", "nyc", "United States");
    let idx = CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &HashMap::new())
        .with_boundaries(boundaries, us_rollup_rules());

    // Act
    let city = idx.resolve_auto_stop_city(
        &feed,
        Some("Newark Airport, NJ"),
        40.70,
        -74.18,
        &meta,
        &fallbacks,
    );

    // Assert
    assert_eq!(city, "Newark Airport, NJ");
}

#[test]
fn location_registry_reconciles_wof_then_legacy_slug_then_display_name_and_seeds_unlocode() {
    // Arrange
    let mut reg = EntityRegistry::new();
    let ch = RegionId::parse("switzerland").unwrap();
    let id_by_wof = reg.resolve_or_mint_location_with_wof(
        "Zürich, Switzerland",
        Some(101748355),
        None,
        Some(ch.clone()),
    );

    // Act
    let matched_wof = reg.resolve_or_mint_location_with_wof(
        "Zurich Metro, CH",
        Some(101748355),
        None,
        Some(ch.clone()),
    );
    let matched_slug =
        reg.resolve_or_mint_location_with_wof("Zurich, Switzerland", None, None, Some(ch.clone()));
    let matched_display =
        reg.resolve_or_mint_location_with_wof("Zürich, Switzerland", None, None, Some(ch.clone()));
    let seeded_code = seed_locode_for_city("Zürich, Switzerland");

    // Assert
    assert_eq!(matched_wof, id_by_wof);
    assert_eq!(matched_slug, id_by_wof);
    assert_eq!(matched_display, id_by_wof);
    assert_eq!(seeded_code.as_deref(), Some("chzrh"));
    let rec = reg.record(&id_by_wof).expect("record exists");
    assert!(rec
        .aliases
        .iter()
        .any(|a| a.namespace == AliasNamespace::WofId && a.value == "101748355"));
    assert_eq!(rec.kind, EntityKind::Location);
}
