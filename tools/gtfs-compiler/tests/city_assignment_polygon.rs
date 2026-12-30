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
        "tzOffsetMin": 0,
        "defaultAllowTransfers": true,
        "license": { "name": "Open Data", "url": "https://example.org/terms" },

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

#[test]
fn parent_label_rolls_up_ambiguous_boroughs_without_leaking_distinct_locations() {
    // Arrange: Paris & Lyon both have "2nd Arrondissement, France";
    // Berlin & Hamburg both have "Mitte, Germany". Smaller borough polygons win
    // `AdminBoundaryIndex::locate`, so `parent_label` must disambiguate and roll up.
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![
        AdminBoundary {
            wof_id: 101749431,
            label: "Lyon, France".to_string(),
            country: "FR".to_string(),
            parent_label: None,
            bbox: [45.70, 4.77, 45.81, 4.90],
            rings: vec![vec![rect_ring(4.77, 45.70, 4.90, 45.81)]],
        },
        AdminBoundary {
            wof_id: 1360698475,
            label: "2nd Arrondissement, France".to_string(),
            country: "FR".to_string(),
            parent_label: Some("Lyon, France".to_string()),
            bbox: [45.72, 4.81, 45.77, 4.84],
            rings: vec![vec![rect_ring(4.81, 45.72, 4.84, 45.77)]],
        },
        AdminBoundary {
            wof_id: 101751119,
            label: "Paris, France".to_string(),
            country: "FR".to_string(),
            parent_label: None,
            bbox: [48.81, 2.22, 48.90, 2.47],
            rings: vec![vec![rect_ring(2.22, 48.81, 2.47, 48.90)]],
        },
        AdminBoundary {
            wof_id: 1158894233,
            label: "2nd Arrondissement, France".to_string(),
            country: "FR".to_string(),
            parent_label: Some("Paris, France".to_string()),
            bbox: [48.86, 2.32, 48.88, 2.36],
            rings: vec![vec![rect_ring(2.32, 48.86, 2.36, 48.88)]],
        },
        AdminBoundary {
            wof_id: 1108815545,
            label: "Mitte, Germany".to_string(),
            country: "DE".to_string(),
            parent_label: Some("Berlin, Germany".to_string()),
            bbox: [52.50, 13.30, 52.56, 13.42],
            rings: vec![vec![rect_ring(13.30, 52.50, 13.42, 52.56)]],
        },
        AdminBoundary {
            wof_id: 1847524019,
            label: "Mitte, Germany".to_string(),
            country: "DE".to_string(),
            parent_label: Some("Hamburg, Germany".to_string()),
            bbox: [53.50, 9.95, 53.58, 10.10],
            rings: vec![vec![rect_ring(9.95, 53.50, 10.10, 53.58)]],
        },
        AdminBoundary {
            wof_id: 1360698481,
            label: "5th Arrondissement, France".to_string(),
            country: "FR".to_string(),
            parent_label: Some("Lyon, France".to_string()),
            bbox: [45.75, 4.79, 45.78, 4.83],
            rings: vec![vec![rect_ring(4.79, 45.75, 4.83, 45.78)]],
        },
    ]);
    let fallbacks = vec!["France".to_string(), "Germany".to_string()];
    let meta = make_region_meta(&[("france", "FR"), ("germany", "DE")]);
    let fr_feed = make_feed("fr-sncf", "france", "France");
    let de_feed = make_feed("de-fernverkehr", "germany", "Germany");
    let idx = CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &HashMap::new())
        .with_boundaries(boundaries, BTreeMap::new());

    // Act
    let lyon_perrache =
        idx.resolve_auto_stop_city(&fr_feed, None, 45.7485, 4.8258, &meta, &fallbacks);
    let lyon_st_paul =
        idx.resolve_auto_stop_city(&fr_feed, None, 45.7660, 4.8270, &meta, &fallbacks);
    let paris_2e = idx.resolve_auto_stop_city(&fr_feed, None, 48.8685, 2.3428, &meta, &fallbacks);
    let berlin_mitte =
        idx.resolve_auto_stop_city(&de_feed, None, 52.5251, 13.3694, &meta, &fallbacks);
    let hamburg_mitte =
        idx.resolve_auto_stop_city(&de_feed, None, 53.5529, 10.0067, &meta, &fallbacks);

    let mut reg = EntityRegistry::new();
    let fr = RegionId::parse("france").unwrap();
    let id_perrache = reg.resolve_or_mint_location(
        &lyon_perrache,
        seed_locode_for_city(&lyon_perrache).as_deref(),
        Some(fr.clone()),
    );
    let id_st_paul = reg.resolve_or_mint_location(
        &lyon_st_paul,
        seed_locode_for_city(&lyon_st_paul).as_deref(),
        Some(fr),
    );

    // Assert
    assert_eq!(lyon_perrache, "Lyon, France");
    assert_eq!(lyon_st_paul, "Lyon, France");
    assert_eq!(paris_2e, "Paris, France");
    assert_eq!(berlin_mitte, "Berlin, Germany");
    assert_eq!(hamburg_mitte, "Hamburg, Germany");
    assert_eq!(
        id_perrache, id_st_paul,
        "distinct Lyon arrondissements must converge onto one Location UUID"
    );
    let rec = reg.record(&id_perrache).expect("Lyon location record");
    assert!(
        !rec.aliases
            .iter()
            .any(|a| a.namespace == AliasNamespace::WofId),
        "rolled-up borough wof_ids must not attach to parent city Location"
    );
}

#[test]
fn country_rollup_rules_canonicalize_ch_de_jp_exonyms_and_preserve_frankfurt_oder() {
    // Arrange
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![
        AdminBoundary {
            wof_id: 101748445,
            label: "Genève, Switzerland".to_string(),
            country: "CH".to_string(),
            parent_label: None,
            bbox: [46.18, 6.10, 46.23, 6.18],
            rings: vec![vec![rect_ring(6.10, 46.18, 6.18, 46.23)]],
        },
        AdminBoundary {
            wof_id: 999000001,
            label: "Kreis 1, Switzerland".to_string(),
            country: "CH".to_string(),
            parent_label: Some("Zürich, Switzerland".to_string()),
            bbox: [47.36, 8.53, 47.39, 8.56],
            rings: vec![vec![rect_ring(8.53, 47.36, 8.56, 47.39)]],
        },
        AdminBoundary {
            wof_id: 101913837,
            label: "Frankfurt am Main, Germany".to_string(),
            country: "DE".to_string(),
            parent_label: None,
            bbox: [50.01, 8.47, 50.23, 8.80],
            rings: vec![vec![rect_ring(8.47, 50.01, 8.80, 50.23)]],
        },
        AdminBoundary {
            wof_id: 101748801,
            label: "Frankfurt (Oder), Germany".to_string(),
            country: "DE".to_string(),
            parent_label: None,
            bbox: [52.27, 14.42, 52.40, 14.58],
            rings: vec![vec![rect_ring(14.42, 52.27, 14.58, 52.40)]],
        },
        AdminBoundary {
            wof_id: 101748479,
            label: "München, Germany".to_string(),
            country: "DE".to_string(),
            parent_label: None,
            bbox: [48.06, 11.36, 48.25, 11.72],
            rings: vec![vec![rect_ring(11.36, 48.06, 11.72, 48.25)]],
        },
        AdminBoundary {
            wof_id: 102031379,
            label: "Shinagawa-ku, Japan".to_string(),
            country: "JP".to_string(),
            parent_label: None,
            bbox: [35.54, 139.68, 35.64, 139.78],
            rings: vec![vec![rect_ring(139.68, 35.54, 139.78, 35.64)]],
        },
        AdminBoundary {
            wof_id: 1762721409,
            label: "Shinjuku, Japan".to_string(),
            country: "JP".to_string(),
            parent_label: Some("Tokyo, Japan".to_string()),
            bbox: [35.67, 139.67, 35.73, 139.75],
            rings: vec![vec![rect_ring(139.67, 35.67, 139.75, 35.73)]],
        },
    ]);
    let rules = BTreeMap::from([
        (
            "CH".to_string(),
            BTreeMap::from([
                (
                    "Genève, Switzerland".to_string(),
                    "Geneva, Switzerland".to_string(),
                ),
                (
                    "Zürich, Switzerland".to_string(),
                    "Zurich, Switzerland".to_string(),
                ),
            ]),
        ),
        (
            "DE".to_string(),
            BTreeMap::from([
                (
                    "Frankfurt am Main, Germany".to_string(),
                    "Frankfurt, Germany".to_string(),
                ),
                (
                    "München, Germany".to_string(),
                    "Munich, Germany".to_string(),
                ),
            ]),
        ),
        (
            "JP".to_string(),
            BTreeMap::from([(
                "Shinagawa-ku, Japan".to_string(),
                "Tokyo, Japan".to_string(),
            )]),
        ),
    ]);
    let fallbacks = vec![
        "Switzerland".to_string(),
        "Germany".to_string(),
        "Japan".to_string(),
    ];
    let meta = make_region_meta(&[("switzerland", "CH"), ("germany", "DE"), ("japan", "JP")]);
    let ch = make_feed("ch-sbb", "switzerland", "Switzerland");
    let de = make_feed("de-fernverkehr", "germany", "Germany");
    let jp = make_feed("toei-rail", "japan", "Tokyo, Japan");
    let idx = CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &HashMap::new())
        .with_boundaries(boundaries, rules);

    // Act & Assert
    assert_eq!(
        idx.resolve_auto_stop_city(&ch, None, 46.2041, 6.1430, &meta, &fallbacks),
        "Geneva, Switzerland"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&ch, None, 47.3779, 8.5402, &meta, &fallbacks),
        "Zurich, Switzerland"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&de, None, 50.0531, 8.5702, &meta, &fallbacks),
        "Frankfurt, Germany"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&de, None, 52.3471, 14.5506, &meta, &fallbacks),
        "Frankfurt (Oder), Germany"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&de, None, 48.1402, 11.5583, &meta, &fallbacks),
        "Munich, Germany"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&jp, None, 35.6008, 139.7415, &meta, &fallbacks),
        "Tokyo, Japan"
    );
    assert_eq!(
        idx.resolve_auto_stop_city(&jp, None, 35.6895, 139.7005, &meta, &fallbacks),
        "Tokyo, Japan"
    );
}

#[test]
fn empty_city_locode_map_still_guards_default_city_radius_outside_wof_polygons() {
    // Arrange: ADR 0021 removed cityLocodeMap from config.cue, so live builds pass an empty map.
    // A de-vbb stop in Poland (Legnica, ~239 km from Berlin) misses all WOF DE polygons and
    // must NOT inherit default_city "Berlin, Germany".
    let boundaries = AdminBoundaryIndex::from_boundaries(vec![AdminBoundary {
        wof_id: 101909779,
        label: "Berlin, Germany".to_string(),
        country: "DE".to_string(),
        parent_label: None,
        bbox: [52.34, 13.09, 52.68, 13.76],
        rings: vec![vec![rect_ring(13.09, 52.34, 13.76, 52.68)]],
    }]);
    let mut explicit_coords = HashMap::new();
    explicit_coords.insert("Berlin, Germany".to_string(), vec![(52.52, 13.405)]);
    let fallbacks = vec!["Germany".to_string()];
    let meta = make_region_meta(&[("germany", "DE")]);
    let vbb = make_feed("de-vbb", "germany", "Berlin, Germany");
    let idx =
        CitySpatialIndex::from_explicit_coords(&IndexMap::new(), &fallbacks, &explicit_coords)
            .with_boundaries(boundaries, BTreeMap::new());

    // Act
    let legnica_pl = idx.resolve_auto_stop_city(&vbb, None, 51.214, 16.169, &meta, &fallbacks);
    let berlin_suburb = idx.resolve_auto_stop_city(&vbb, None, 52.30, 13.40, &meta, &fallbacks);

    // Assert
    assert_eq!(
        legnica_pl, "Germany",
        "distant non-polygon stop >35 km from Berlin must fall back to country, not Berlin"
    );
    assert_eq!(
        berlin_suburb, "Berlin, Germany",
        "nearby non-polygon stop within 35 km of Berlin may keep default_city"
    );
}
