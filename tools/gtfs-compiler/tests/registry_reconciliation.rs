//! Monotonicity guard and CUE/Cap'n Proto registry validation tests (ADR 0010 / ADR 0012).

#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::path::{Path, PathBuf};
use std::process::Command;

use waitgrade_core::entity_id::{encode_entity_id, parse_uuid_hyphenated};

use gtfs_compiler::config::LoadedDataConfig;
use gtfs_compiler::config::RegionId;
use gtfs_compiler::registry::{
    diff_registries, verify_monotonic_extension, AliasNamespace, EntityAlias, EntityKind,
    EntityRegistry, RegistryRecord, REGISTRY_SCHEMA_VERSION,
};

mod fixture_support;

use fixture_support::repo_root;

fn find_cue_bin() -> PathBuf {
    if let Ok(explicit) = std::env::var("CUE_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return p;
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let local = PathBuf::from(home).join(".local/bin/cue");
        if local.is_file() {
            return local;
        }
    }
    PathBuf::from("cue")
}

fn export_cue_config(root: &Path) -> LoadedDataConfig {
    let out = Command::new(find_cue_bin())
        .current_dir(root)
        .args([
            "export",
            "./config",
            "-e",
            "exportedConfig",
            "--out",
            "json",
        ])
        .output()
        .expect("run cue export");
    assert!(
        out.status.success(),
        "cue export failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    serde_json::from_slice(&out.stdout).expect("parse exportedConfig JSON")
}

fn sample_id(hex: &str) -> String {
    encode_entity_id(parse_uuid_hyphenated(hex).expect("valid hex uuid"))
}

#[test]
fn monotonicity_guard_accepts_append_and_rejects_mutations() {
    let id_a = sample_id("550e8400-e29b-41d4-a716-446655440000");
    let id_b = sample_id("f47ac10b-58cc-4372-a567-0e02b2c3d479");
    let id_c = sample_id("11111111-2222-4333-8444-555555555555");

    let base_rec_a = RegistryRecord {
        id: id_a.clone(),
        kind: EntityKind::Station,
        name: "Union Station".to_string(),
        region: Some(RegionId::parse("toronto").unwrap()),
        lat: Some(43.6456),
        lon: Some(-79.3806),
        aliases: vec![
            EntityAlias {
                namespace: AliasNamespace::GtfsStop,
                value: "ttc:UNION_1".to_string(),
            },
            EntityAlias {
                namespace: AliasNamespace::LegacySlug,
                value: "cator-uni".to_string(),
            },
        ],
    };
    let base_rec_b = RegistryRecord {
        id: id_b.clone(),
        kind: EntityKind::Line,
        name: "Line 1".to_string(),
        region: Some(RegionId::parse("toronto").unwrap()),
        lat: None,
        lon: None,
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::GtfsLine,
            value: "ttc/1".to_string(),
        }],
    };

    let mut baseline = EntityRegistry::new();
    baseline.insert_record(base_rec_a.clone()).unwrap();
    baseline.insert_record(base_rec_b.clone()).unwrap();

    // 1. Valid append: keep everything + append alias to A + add new station C
    let mut valid_next = baseline.clone();
    let mut updated_a = base_rec_a.clone();
    updated_a.aliases.push(EntityAlias {
        namespace: AliasNamespace::GtfsStop,
        value: "ttc:UNION_2".to_string(),
    });
    let mut valid_next_fresh = EntityRegistry::new();
    valid_next_fresh.insert_record(updated_a).unwrap();
    valid_next_fresh.insert_record(base_rec_b.clone()).unwrap();
    valid_next_fresh
        .insert_record(RegistryRecord {
            id: id_c.clone(),
            kind: EntityKind::Station,
            name: "Spadina".to_string(),
            region: Some(RegionId::parse("toronto").unwrap()),
            lat: Some(43.6673),
            lon: Some(-79.4038),
            aliases: vec![EntityAlias {
                namespace: AliasNamespace::GtfsStop,
                value: "ttc:SPADINA".to_string(),
            }],
        })
        .unwrap();
    verify_monotonic_extension(&baseline, &valid_next_fresh).expect("valid append must pass");
    let diff = diff_registries(&baseline, &valid_next_fresh).expect("diff valid append");
    assert_eq!(diff.new_entities.len(), 1);
    assert_eq!(diff.new_entities[0].id, id_c);
    assert_eq!(diff.appended_aliases.len(), 1);
    assert_eq!(diff.appended_aliases[0].0.id, id_a);
    assert_eq!(diff.appended_aliases[0].1.len(), 1);
    assert_eq!(diff.appended_aliases[0].1[0].value, "ttc:UNION_2");

    // 2. Dropped ID fails loudly
    let mut dropped_id = EntityRegistry::new();
    dropped_id.insert_record(base_rec_a.clone()).unwrap();
    let err = verify_monotonic_extension(&baseline, &dropped_id).unwrap_err();
    assert!(err.contains("dropped"), "unexpected error: {err}");

    // 3. Changed kind fails loudly
    let mut changed_kind = EntityRegistry::new();
    let mut wrong_kind_b = base_rec_b.clone();
    wrong_kind_b.kind = EntityKind::Station;
    changed_kind.insert_record(base_rec_a.clone()).unwrap();
    changed_kind.insert_record(wrong_kind_b).unwrap();
    let err = verify_monotonic_extension(&baseline, &changed_kind).unwrap_err();
    assert!(err.contains("changed kind"), "unexpected error: {err}");

    // 4. Dropped alias fails loudly
    let mut dropped_alias = EntityRegistry::new();
    let mut missing_al_a = base_rec_a.clone();
    missing_al_a.aliases.retain(|a| a.value != "ttc:UNION_1");
    dropped_alias.insert_record(missing_al_a).unwrap();
    dropped_alias.insert_record(base_rec_b.clone()).unwrap();
    let err = verify_monotonic_extension(&baseline, &dropped_alias).unwrap_err();
    assert!(
        err.contains("dropped or reassigned"),
        "unexpected error: {err}"
    );

    // 5. Reassigned alias (moved from A to C) fails loudly
    let mut reassigned = EntityRegistry::new();
    let mut stripped_a = base_rec_a;
    stripped_a.aliases.retain(|a| a.value != "ttc:UNION_1");
    reassigned.insert_record(stripped_a).unwrap();
    reassigned.insert_record(base_rec_b).unwrap();
    reassigned
        .insert_record(RegistryRecord {
            id: id_c,
            kind: EntityKind::Station,
            name: "Impostor".to_string(),
            region: Some(RegionId::parse("toronto").unwrap()),
            lat: None,
            lon: None,
            aliases: vec![EntityAlias {
                namespace: AliasNamespace::GtfsStop,
                value: "ttc:UNION_1".to_string(),
            }],
        })
        .unwrap();
    let err = verify_monotonic_extension(&baseline, &reassigned).unwrap_err();
    assert!(
        err.contains("dropped or reassigned"),
        "unexpected error: {err}"
    );

    // 6. Cap'n Proto round-trip preserves exact line/station state and excludes metros/agencies
    valid_next.resolve_or_mint_metro(RegionId::parse("toronto").unwrap(), "toronto", "Toronto");
    valid_next.resolve_or_mint_agency("ttc", "TTC", RegionId::parse("toronto").unwrap(), true);
    let bytes = valid_next.to_capnp_bytes().expect("serialize capnp");
    let (ver, reloaded) =
        EntityRegistry::from_capnp_bytes(&bytes, "roundtrip").expect("deserialize capnp");
    assert_eq!(ver, REGISTRY_SCHEMA_VERSION);
    let rc = reloaded.counts();
    assert_eq!(
        (rc.metros, rc.agencies, rc.lines, rc.stations, rc.locations),
        (0, 0, 1, 1, 0)
    );
    assert_eq!(reloaded.record(&id_a), baseline.record(&id_a));
    assert_eq!(reloaded.record(&id_b), baseline.record(&id_b));
}

#[test]
fn cue_and_capnp_registry_validate_strictly() {
    let root = repo_root();
    let cfg = export_cue_config(&root);
    assert_eq!(
        cfg.registry_metros.len(),
        15,
        "expected 15 metros in CUE exportedConfig.registryMetros"
    );
    assert_eq!(
        cfg.registry_agencies.len(),
        53,
        "expected 53 agencies in CUE exportedConfig.registryAgencies"
    );

    let bin_path = root.join("public/data/v1/registry.capnp.bin");
    let synthetic_mode = std::env::var("WAITGRADE_SNAPSHOT_MODE").as_deref() == Ok("synthetic");
    let require_snaps = std::env::var("WAITGRADE_REQUIRE_SNAPSHOTS")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || std::env::var("CI").is_ok();

    let bin_opt = if synthetic_mode {
        eprintln!("Skipping registry.capnp.bin baseline check: WAITGRADE_SNAPSHOT_MODE=synthetic");
        None
    } else if bin_path.is_file() {
        Some(bin_path.as_path())
    } else {
        assert!(
            !require_snaps,
            "registry.capnp.bin missing at {} under CI/WAITGRADE_REQUIRE_SNAPSHOTS",
            bin_path.display()
        );
        None
    };

    let (reg, baseline) = EntityRegistry::load_from_config_and_bin(&cfg, bin_opt)
        .expect("validate combined CUE + Cap'n Proto registry");
    let counts = reg.counts();
    assert_eq!(counts.metros, 15);
    assert_eq!(counts.agencies, 53);
    if baseline.is_some() {
        assert!(
            counts.lines >= 375,
            "expected >= 375 lines, got {}",
            counts.lines
        );
        assert!(
            counts.stations >= 4809,
            "expected >= 4809 stations, got {}",
            counts.stations
        );
    }
}
