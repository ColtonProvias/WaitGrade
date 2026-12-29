//! Monotonicity guard, unified five-kind Cap'n Proto registry, and seed tests (ADR 0020).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashSet;

use indexmap::IndexMap;
use waitgrade_core::entity_id::{encode_entity_id, parse_uuid_hyphenated};

use gtfs_compiler::config::{CoverageSummaryConfig, FeedDataConfig, LoadedDataConfig, RegionId};
use gtfs_compiler::registry::{
    diff_registries, verify_monotonic_extension, AliasNamespace, EntityAlias, EntityKind,
    EntityRegistry, RegistryRecord, REGISTRY_SCHEMA_VERSION,
};
use gtfs_compiler::registry_seed::{
    seed_historical_registry, SEED_AGENCIES, SEED_CITY_LOCODES, SEED_METROS,
};
use waitgrade_core::types::ModeCode;

fn sample_id(hex: &str) -> String {
    encode_entity_id(parse_uuid_hyphenated(hex).expect("valid hex uuid"))
}

fn minimal_config(feed_ids: &[&str]) -> LoadedDataConfig {
    let feeds = feed_ids
        .iter()
        .map(|id| FeedDataConfig {
            id: (*id).to_string(),
            file: format!("{id}.zip"),
            url: None,
            name: (*id).to_string(),
            mode: ModeCode::Rail,
            region: RegionId::parse("toronto").unwrap(),
            default_city: "Toronto, ON".to_string(),
            default_locode: "CATOR".to_string(),
            tz_offset_min: -300,
            code_prefix: None,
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
            default_service_class: None,
            transfer_class: None,
            min_guaranteed_conn_min: None,
            directional_slash_tokens: None,
            strip_name_suffixes: None,
            branding: None,
            agency_name: (*id).to_string(),
            operator_group: None,
            website_url: None,
            agency_url: "https://example.com".to_string(),
            terms_url: "https://example.com/terms".to_string(),
            license_name: "CC0".to_string(),
            attribution_text: "Test".to_string(),
            license: None,
            attribution: None,
            required_disclaimer: None,
            host_provider: None,
            public_comment_url: None,
            public_comment_label: None,
            rider_advocacy_url: None,
            rider_advocacy_label: None,
            feed_kind: "gtfs".to_string(),
            coverage: CoverageSummaryConfig::default(),
            route_tiers: None,
            stop_cities: None,
            stop_locodes: None,
        })
        .collect();
    LoadedDataConfig {
        target_date: "2026-12-09".to_string(),
        region_meta: IndexMap::new(),
        city_locode_map: IndexMap::new(),
        country_fallback_cities: Vec::new(),
        feeds,
        regions: Vec::new(),
        curated: Vec::new(),
        transfers: Vec::new(),
        registry_metros: Vec::new(),
        registry_agencies: Vec::new(),
    }
}

fn agency_record(id: &str, name: &str, slug: &str, merged_into: Option<&str>) -> RegistryRecord {
    RegistryRecord {
        id: id.to_string(),
        kind: EntityKind::Agency,
        name: name.to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: None,
        lon: None,
        merged_into: merged_into.map(str::to_string),
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::GtfsFeed,
            value: slug.to_string(),
        }],
    }
}

#[test]
fn capnp_round_trips_all_five_entity_kinds_and_merged_into() {
    // Arrange
    let mut reg = EntityRegistry::new();
    let metro_id = sample_id("10000000-0000-4000-8000-000000000001");
    let agency_a = sample_id("20000000-0000-4000-8000-000000000001");
    let agency_b = sample_id("20000000-0000-4000-8000-000000000002");
    let line_id = sample_id("30000000-0000-4000-8000-000000000001");
    let station_id = sample_id("40000000-0000-4000-8000-000000000001");
    let loc_id = sample_id("50000000-0000-4000-8000-000000000001");

    reg.insert_record(RegistryRecord {
        id: metro_id.clone(),
        kind: EntityKind::Metro,
        name: "NYC Metro".to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: None,
        lon: None,
        merged_into: None,
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::LegacySlug,
            value: "nyc".to_string(),
        }],
    })
    .unwrap();
    reg.insert_record(agency_record(&agency_a, "MTA", "mta-subway", None))
        .unwrap();
    reg.insert_record(agency_record(&agency_b, "LIRR", "lirr", Some(&agency_a)))
        .unwrap();
    reg.insert_record(RegistryRecord {
        id: line_id.clone(),
        kind: EntityKind::Line,
        name: "A Train".to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: None,
        lon: None,
        merged_into: None,
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::GtfsLine,
            value: "mta-subway/a".to_string(),
        }],
    })
    .unwrap();
    reg.insert_record(RegistryRecord {
        id: station_id.clone(),
        kind: EntityKind::Station,
        name: "Penn Station".to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: Some(40.7506),
        lon: Some(-73.9935),
        merged_into: None,
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::GtfsStop,
            value: "mta-subway:A28".to_string(),
        }],
    })
    .unwrap();
    reg.insert_record(RegistryRecord {
        id: loc_id.clone(),
        kind: EntityKind::Location,
        name: "New York, NY".to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: None,
        lon: None,
        merged_into: None,
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::WofId,
            value: "85977539".to_string(),
        }],
    })
    .unwrap();

    // Act
    let bytes = reg.to_capnp_bytes().expect("serialize all 5 kinds");
    let (ver, reloaded) =
        EntityRegistry::from_capnp_bytes(&bytes, "all-kinds").expect("deserialize all 5 kinds");

    // Assert
    assert_eq!(ver, REGISTRY_SCHEMA_VERSION);
    let c = reloaded.counts();
    assert_eq!(
        (c.metros, c.agencies, c.lines, c.stations, c.locations),
        (1, 2, 1, 1, 1)
    );
    assert_eq!(
        reloaded
            .record(&agency_b)
            .and_then(|r| r.merged_into.as_deref()),
        Some(agency_a.as_str())
    );
}

#[test]
fn monotonicity_guard_accepts_append_and_new_entity() {
    // Arrange
    let id_a = sample_id("550e8400-e29b-41d4-a716-446655440000");
    let id_c = sample_id("11111111-2222-4333-8444-555555555555");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&id_a, "MTA", "mta-subway", None))
        .unwrap();

    let mut next = EntityRegistry::new();
    let mut updated_a = agency_record(&id_a, "MTA", "mta-subway", None);
    updated_a.aliases.push(EntityAlias {
        namespace: AliasNamespace::LegacySlug,
        value: "mta".to_string(),
    });
    next.insert_record(updated_a).unwrap();
    next.insert_record(agency_record(&id_c, "PATH", "path", None))
        .unwrap();

    // Act
    let diff = diff_registries(&baseline, &next).expect("valid append");

    // Assert
    assert_eq!(diff.new_entities.len(), 1);
    assert_eq!(diff.new_entities[0].id, id_c);
    assert_eq!(diff.appended_aliases.len(), 1);
    assert_eq!(diff.appended_aliases[0].0.id, id_a);
}

#[test]
fn monotonicity_guard_allows_active_to_merged_and_alias_migration() {
    // Arrange
    let survivor = sample_id("20000000-0000-4000-8000-000000000001");
    let retired = sample_id("20000000-0000-4000-8000-000000000002");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&survivor, "MTA", "mta-subway", None))
        .unwrap();
    baseline
        .insert_record(agency_record(&retired, "LIRR", "lirr", None))
        .unwrap();

    let mut next = EntityRegistry::new();
    let mut survivor_next = agency_record(&survivor, "MTA", "mta-subway", None);
    survivor_next.aliases.push(EntityAlias {
        namespace: AliasNamespace::GtfsFeed,
        value: "lirr".to_string(),
    });
    let mut retired_next = agency_record(&retired, "LIRR", "lirr", Some(&survivor));
    retired_next.aliases.clear();
    next.insert_record(survivor_next).unwrap();
    next.insert_record(retired_next).unwrap();

    // Act
    let result = verify_monotonic_extension(&baseline, &next);

    // Assert
    assert!(result.is_ok(), "expected valid merge migration: {result:?}");
}

#[test]
fn monotonicity_guard_rejects_dropped_entity() {
    // Arrange
    let id_a = sample_id("550e8400-e29b-41d4-a716-446655440000");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&id_a, "MTA", "mta-subway", None))
        .unwrap();
    let next = EntityRegistry::new();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("dropped"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_retargeting_merged_into() {
    // Arrange
    let surv_1 = sample_id("20000000-0000-4000-8000-000000000001");
    let surv_2 = sample_id("20000000-0000-4000-8000-000000000002");
    let retired = sample_id("20000000-0000-4000-8000-000000000003");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&surv_1, "MTA", "mta-subway", None))
        .unwrap();
    baseline
        .insert_record(agency_record(&surv_2, "PATH", "path", None))
        .unwrap();
    baseline
        .insert_record(agency_record(&retired, "LIRR", "lirr", Some(&surv_1)))
        .unwrap();

    let mut next = EntityRegistry::new();
    next.insert_record(agency_record(&surv_1, "MTA", "mta-subway", None))
        .unwrap();
    next.insert_record(agency_record(&surv_2, "PATH", "path", None))
        .unwrap();
    next.insert_record(agency_record(&retired, "LIRR", "lirr", Some(&surv_2)))
        .unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("retarget"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_clearing_merged_into() {
    // Arrange
    let survivor = sample_id("20000000-0000-4000-8000-000000000001");
    let retired = sample_id("20000000-0000-4000-8000-000000000002");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&survivor, "MTA", "mta-subway", None))
        .unwrap();
    baseline
        .insert_record(agency_record(&retired, "LIRR", "lirr", Some(&survivor)))
        .unwrap();

    let mut next = EntityRegistry::new();
    next.insert_record(agency_record(&survivor, "MTA", "mta-subway", None))
        .unwrap();
    next.insert_record(agency_record(&retired, "LIRR", "lirr", None))
        .unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("cleared"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_merge_cycle() {
    // Arrange
    let a = sample_id("20000000-0000-4000-8000-000000000001");
    let b = sample_id("20000000-0000-4000-8000-000000000002");
    let baseline = EntityRegistry::new();
    let mut next = EntityRegistry::new();
    next.insert_record(agency_record(&a, "A", "a", Some(&b)))
        .unwrap();
    next.insert_record(agency_record(&b, "B", "b", Some(&a)))
        .unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("cycle"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_cross_kind_merge() {
    // Arrange
    let metro_id = sample_id("10000000-0000-4000-8000-000000000001");
    let agency_id = sample_id("20000000-0000-4000-8000-000000000001");
    let baseline = EntityRegistry::new();
    let mut next = EntityRegistry::new();
    next.insert_record(RegistryRecord {
        id: metro_id.clone(),
        kind: EntityKind::Metro,
        name: "NYC".to_string(),
        region: Some(RegionId::parse("nyc").unwrap()),
        lat: None,
        lon: None,
        merged_into: None,
        aliases: Vec::new(),
    })
    .unwrap();
    next.insert_record(agency_record(&agency_id, "MTA", "mta", Some(&metro_id)))
        .unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("cross-kind"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_changed_kind() {
    // Arrange
    let id = sample_id("20000000-0000-4000-8000-000000000001");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&id, "MTA", "mta", None))
        .unwrap();
    let mut next = EntityRegistry::new();
    let mut changed = agency_record(&id, "MTA", "mta", None);
    changed.kind = EntityKind::Station;
    next.insert_record(changed).unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(err.contains("changed kind"), "unexpected error: {err}");
}

#[test]
fn monotonicity_guard_rejects_dropped_alias() {
    // Arrange
    let id = sample_id("20000000-0000-4000-8000-000000000001");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&id, "MTA", "mta", None))
        .unwrap();
    let mut next = EntityRegistry::new();
    let mut stripped = agency_record(&id, "MTA", "mta", None);
    stripped.aliases.clear();
    next.insert_record(stripped).unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(
        err.contains("dropped or reassigned"),
        "unexpected error: {err}"
    );
}

#[test]
fn monotonicity_guard_rejects_reassigned_alias_without_merge() {
    // Arrange
    let id_a = sample_id("20000000-0000-4000-8000-000000000001");
    let id_b = sample_id("20000000-0000-4000-8000-000000000002");
    let mut baseline = EntityRegistry::new();
    baseline
        .insert_record(agency_record(&id_a, "MTA", "mta", None))
        .unwrap();
    let mut next = EntityRegistry::new();
    let mut stripped_a = agency_record(&id_a, "MTA", "mta", None);
    stripped_a.aliases.clear();
    next.insert_record(stripped_a).unwrap();
    next.insert_record(agency_record(&id_b, "Impostor", "mta", None))
        .unwrap();

    // Act
    let err = verify_monotonic_extension(&baseline, &next).unwrap_err();

    // Assert
    assert!(
        err.contains("dropped or reassigned"),
        "unexpected error: {err}"
    );
}

#[test]
fn registry_seed_populates_exact_historical_counts_idempotently() {
    // Arrange
    let cfg = minimal_config(&["bart", "mta-subway"]);
    let mut reg = EntityRegistry::new();

    // Act
    let first = seed_historical_registry(&mut reg, &cfg).expect("first seed");
    let second = seed_historical_registry(&mut reg, &cfg).expect("second seed");

    // Assert
    assert!(!first.skipped_synthetic);
    assert_eq!(SEED_METROS.len(), 15);
    assert_eq!(SEED_AGENCIES.len(), 53);
    assert_eq!(SEED_CITY_LOCODES.len(), 304);
    assert_eq!(first.metros_added, 15);
    assert_eq!(first.agencies_added, 53);
    assert_eq!(second.metros_added, 0);
    assert_eq!(second.agencies_added, 0);
    assert_eq!(second.locodes_seeded, 0);

    let merged_count = reg
        .records()
        .filter(|r| r.kind == EntityKind::Agency && r.merged_into.is_some())
        .count();
    let active_agencies = reg
        .records()
        .filter(|r| r.kind == EntityKind::Agency && r.merged_into.is_none())
        .count();
    let unique_locodes: HashSet<&str> = reg
        .records()
        .filter(|r| r.kind == EntityKind::Location)
        .flat_map(|r| {
            r.aliases
                .iter()
                .filter(|a| a.namespace == AliasNamespace::Unlocode)
                .map(|a| a.value.as_str())
        })
        .collect();
    assert_eq!(active_agencies, 46);
    assert_eq!(merged_count, 7);
    assert_eq!(unique_locodes.len(), 304);
}

#[test]
fn registry_seed_skips_synthetic_syn_configs() {
    // Arrange
    let cfg = minimal_config(&["syn-rail", "syn-metro"]);
    let mut reg = EntityRegistry::new();

    // Act
    let report = seed_historical_registry(&mut reg, &cfg).expect("seed synthetic");

    // Assert
    assert!(report.skipped_synthetic);
    assert_eq!(report.metros_added, 0);
    assert_eq!(report.agencies_added, 0);
    assert_eq!(report.locodes_seeded, 0);
    assert_eq!(reg.records().count(), 0);
}
