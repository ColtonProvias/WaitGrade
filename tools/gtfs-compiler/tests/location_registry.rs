#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeMap;

use gtfs_compiler::city_assignment::resolve_city_slug;
use gtfs_compiler::config::RegionId;
use gtfs_compiler::location_registry::{legacy_ascii_slugify_city, RegistryCounts};
use gtfs_compiler::registry::{
    diff_registries, is_unique_namespace, verify_monotonic_extension, AliasNamespace, EntityKind,
    EntityRegistry, REGISTRY_SCHEMA_VERSION,
};
use indexmap::IndexMap;
use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::registry_io::{
    read_registry_capnp_with_version, write_registry_capnp, RegistryEntryRecord,
};

#[test]
fn unlocode_namespace_is_unique() {
    assert!(is_unique_namespace(AliasNamespace::Unlocode));
    assert!(is_unique_namespace(AliasNamespace::UnlocodeStation));
    assert!(is_unique_namespace(AliasNamespace::LegacySlug));
}

#[test]
fn legacy_ascii_slugify_matches_quebec_diacritic_slugs() {
    assert_eq!(
        legacy_ascii_slugify_city("Saint-Jérôme, QC"),
        "saint-j-r-me-qc"
    );
    assert_eq!(legacy_ascii_slugify_city("Montréal, QC"), "montr-al-qc");
    assert_eq!(legacy_ascii_slugify_city("St. John's, NL"), "st-johns-nl");
    assert_eq!(legacy_ascii_slugify_city("   "), "location");
}

#[test]
fn location_minting_resolution_and_aliases_are_idempotent() {
    let mut reg = EntityRegistry::new();
    let qc = RegionId::parse("montreal").unwrap();

    // Mint Saint-Jérôme with UN/LOCODE
    let id1 = reg.resolve_or_mint_location("Saint-Jérôme, QC", Some("CASJR"), Some(qc.clone()));
    assert!(is_canonical_entity_id(&id1));

    let rec = reg.record(&id1).expect("location record exists");
    assert_eq!(rec.kind, EntityKind::Location);
    assert_eq!(rec.name, "Saint-Jérôme, QC");
    let has_alias = |ns: AliasNamespace, val: &str| {
        rec.aliases
            .iter()
            .any(|a| a.namespace == ns && a.value == val)
    };
    assert!(has_alias(AliasNamespace::Unlocode, "casjr"));
    assert!(has_alias(AliasNamespace::LegacySlug, "saint-jerome-qc"));
    assert!(has_alias(AliasNamespace::LegacySlug, "saint-j-r-me-qc"));
    assert!(has_alias(AliasNamespace::DisplayName, "Saint-Jérôme, QC"));

    // Resolve by UN/LOCODE (case-insensitive)
    assert_eq!(
        reg.resolve_or_mint_location("Saint-Jerome, QC", Some("casjr"), Some(qc.clone())),
        id1
    );
    // Resolve by diacritic-folded slug without UN/LOCODE
    assert_eq!(
        reg.resolve_or_mint_location("Saint-Jerome, QC", None, Some(qc.clone())),
        id1
    );
    // Resolve by legacy ASCII slug without UN/LOCODE
    assert_eq!(
        reg.resolve_or_mint_location("Saint-Jérôme, QC", None, Some(qc)),
        id1
    );

    assert_eq!(
        reg.counts(),
        RegistryCounts {
            metros: 0,
            agencies: 0,
            lines: 0,
            stations: 0,
            locations: 1,
        }
    );
    assert_eq!(reg.counts().total(), 1);
}

#[test]
fn location_capnp_roundtrip_and_v1_backward_compat_monotonicity() {
    // Baseline contains only a Line and Station (simulates pre-migration v1 binary)
    let mut base = EntityRegistry::new();
    let bay = RegionId::parse("bay-area").unwrap();
    let line_id = base.resolve_or_mint_line("caltrain", "mainline", "Mainline", bay.clone());
    let base_bytes = base.to_capnp_bytes().expect("serialize baseline capnp");

    let (base_ver, decoded_base) =
        EntityRegistry::from_capnp_bytes(&base_bytes, "base").expect("decode baseline");
    assert_eq!(base_ver, REGISTRY_SCHEMA_VERSION);
    assert_eq!(decoded_base.counts().lines, 1);
    assert_eq!(decoded_base.counts().locations, 0);

    // Extend baseline with a Location entity
    let mut next = decoded_base.clone();
    let loc_id = next.resolve_or_mint_location("San Francisco, CA", Some("USSFO"), Some(bay));
    let next_bytes = next.to_capnp_bytes().expect("serialize extended capnp");

    // Round-trip via waitgrade-core registry_io directly
    let decoded_raw = read_registry_capnp_with_version(&next_bytes).expect("read raw capnp");
    assert_eq!(decoded_raw.schema_version, REGISTRY_SCHEMA_VERSION);
    assert_eq!(decoded_raw.entries.len(), 2);
    let rec_by_id: BTreeMap<String, RegistryEntryRecord> = decoded_raw
        .entries
        .into_iter()
        .map(|e| (e.id.clone(), e))
        .collect();
    assert_eq!(rec_by_id[&line_id].kind, EntityKind::Line);
    assert_eq!(rec_by_id[&loc_id].kind, EntityKind::Location);

    // Re-serialize raw entries to verify write_registry_capnp supports Location
    let reencoded =
        write_registry_capnp(&rec_by_id.into_values().collect::<Vec<_>>()).expect("reencode capnp");
    let (_, reloaded) =
        EntityRegistry::from_capnp_bytes(&reencoded, "reencoded").expect("decode reencoded");
    assert_eq!(reloaded.counts().lines, 1);
    assert_eq!(reloaded.counts().locations, 1);

    // Monotonicity & diff check: baseline without Locations -> extended with Location
    verify_monotonic_extension(&decoded_base, &reloaded).expect("monotonic extension");
    let diff = diff_registries(&decoded_base, &reloaded).expect("diff registries");
    assert_eq!(diff.new_entities.len(), 1);
    assert_eq!(diff.new_entities[0].kind, EntityKind::Location);
    assert_eq!(diff.new_entities[0].id, loc_id);
}

#[test]
fn resolve_city_slug_uses_locodes_omits_country_and_fails_on_missing() {
    let mut map = IndexMap::new();
    map.insert("Oakland, CA".to_string(), "USOAK".to_string());
    map.insert("Saint-Jérôme, QC".to_string(), "CASJR".to_string());
    map.insert("United States".to_string(), "USAMR".to_string());

    assert_eq!(
        resolve_city_slug("Oakland, CA", &map, &[]).unwrap(),
        "usoak"
    );
    assert_eq!(
        resolve_city_slug("Saint-Jérôme, QC", &map, &[]).unwrap(),
        "casjr"
    );
    assert_eq!(resolve_city_slug("United States", &map, &[]).unwrap(), "");
    assert!(resolve_city_slug("Unknown, CA", &map, &[]).is_err());

    let empty = IndexMap::new();
    assert_eq!(
        resolve_city_slug("Saint-Jérôme, QC", &empty, &[]).unwrap(),
        "saint-jerome-qc"
    );
    assert_eq!(resolve_city_slug("United States", &empty, &[]).unwrap(), "");
}
