#![allow(clippy::unwrap_used, clippy::expect_used)]

//! Parity and scale tests for the R*-tree spatial index backing `EntityRegistry` stop rotation
//! reconciliation (`#361`).

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use gtfs_compiler::config::RegionId;
use gtfs_compiler::registry::{
    normalize_station_name_for_match, AliasNamespace, AutoStationRequest, EntityAlias, EntityKind,
    EntityRegistry, RegistryRecord, MAX_STOP_RECONCILE_METERS,
};
use waitgrade_core::entity_id::encode_entity_id;
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;

fn synthetic_uuid_id(n: u64) -> String {
    let mut bytes = [0u8; 16];
    bytes[8..16].copy_from_slice(&n.to_be_bytes());
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // RFC 4122 version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant 1
    encode_entity_id(bytes)
}

fn make_station(
    id: String,
    name: &str,
    region: &RegionId,
    feed_id: &str,
    stop_id: &str,
    coords: Option<(f64, f64)>,
) -> RegistryRecord {
    RegistryRecord {
        id,
        kind: EntityKind::Station,
        name: name.to_string(),
        aliases: vec![EntityAlias {
            namespace: AliasNamespace::GtfsStop,
            value: format!("{feed_id}:{stop_id}"),
        }],
        region: Some(region.clone()),
        lat: coords.map(|(la, _)| la),
        lon: coords.map(|(_, lo)| lo),
        merged_into: None,
    }
}

/// Reference brute-force matcher mirroring the pre-index linear scan contract.
fn brute_force_reconcile(
    reg: &EntityRegistry,
    feed_id: &str,
    name: &str,
    lat: f64,
    lon: f64,
    active_feed_stops: &HashSet<String>,
    claimed_station_ids: &HashSet<String>,
) -> Option<String> {
    if !is_valid_coord(lat, lon) {
        return None;
    }
    let target_norm = normalize_station_name_for_match(name);
    if target_norm.is_empty() {
        return None;
    }
    let mut best: Option<(f64, String)> = None;
    for rec in reg.records() {
        if rec.kind != EntityKind::Station || claimed_station_ids.contains(&rec.id) {
            continue;
        }
        let has_retired_feed_stop = rec.aliases.iter().any(|al| {
            al.namespace == AliasNamespace::GtfsStop
                && al
                    .value
                    .split_once(':')
                    .is_some_and(|(fid, _)| fid == feed_id)
        }) && !rec.aliases.iter().any(|al| {
            al.namespace == AliasNamespace::GtfsStop
                && al
                    .value
                    .split_once(':')
                    .is_some_and(|(fid, sid)| fid == feed_id && active_feed_stops.contains(sid))
        });
        if !has_retired_feed_stop {
            continue;
        }
        if normalize_station_name_for_match(&rec.name) != target_norm {
            continue;
        }
        let (Some(rlat), Some(rlon)) = (rec.lat, rec.lon) else {
            continue;
        };
        let dist_m = haversine_km(lat, lon, rlat, rlon) * 1000.0;
        if dist_m <= MAX_STOP_RECONCILE_METERS {
            let replace = match best.as_ref() {
                None => true,
                Some((best_d, best_id)) => {
                    dist_m < *best_d - 1e-6
                        || ((dist_m - *best_d).abs() <= 1e-6 && rec.id < *best_id)
                }
            };
            if replace {
                best = Some((dist_m, rec.id.clone()));
            }
        }
    }
    best.map(|(_, id)| id)
}

fn build_parity_registry(region: &RegionId) -> (EntityRegistry, HashMap<&'static str, String>) {
    let mut reg = EntityRegistry::new();
    let mut ids = HashMap::new();

    // Multi-feed stations at the exact same location and name.
    let feed_a = synthetic_uuid_id(1);
    reg.insert_record(make_station(
        feed_a.clone(),
        "Union Station",
        region,
        "feed_a",
        "old_a1",
        Some((43.64520, -79.38060)),
    ))
    .unwrap();
    ids.insert("feed_a_union", feed_a);

    let feed_b = synthetic_uuid_id(2);
    reg.insert_record(make_station(
        feed_b.clone(),
        "Union Station",
        region,
        "feed_b",
        "old_b1",
        Some((43.64520, -79.38060)),
    ))
    .unwrap();
    ids.insert("feed_b_union", feed_b);

    // Active stop in feed_a that must NOT be stolen by a rotation query.
    let active_a = synthetic_uuid_id(3);
    reg.insert_record(make_station(
        active_a.clone(),
        "King Street",
        region,
        "feed_a",
        "active_k1",
        Some((43.64910, -79.37790)),
    ))
    .unwrap();
    ids.insert("active_king", active_a);

    // Equal-distance tie-break pair (higher UUID inserted first to test lexicographic winner).
    let tie_hi = synthetic_uuid_id(20);
    let tie_lo = synthetic_uuid_id(10);
    assert!(tie_lo < tie_hi);
    reg.insert_record(make_station(
        tie_hi.clone(),
        "Harbourfront",
        region,
        "feed_a",
        "tie_hi",
        Some((43.64000, -79.38000)),
    ))
    .unwrap();
    reg.insert_record(make_station(
        tie_lo.clone(),
        "Harbourfront",
        region,
        "feed_a",
        "tie_lo",
        Some((43.64000, -79.38000)),
    ))
    .unwrap();
    ids.insert("tie_hi", tie_hi);
    ids.insert("tie_lo", tie_lo);

    // Late coordinate assignment via update_station_coords.
    let late = synthetic_uuid_id(30);
    reg.insert_record(make_station(
        late.clone(),
        "Late Coords Plaza",
        region,
        "feed_a",
        "late_old",
        None,
    ))
    .unwrap();
    reg.update_station_coords(&late, 43.66000, -79.39000);
    ids.insert("late_coords", late);

    // Antimeridian pair (~222 m apart across +/-180 deg longitude at the equator).
    let west = synthetic_uuid_id(40);
    reg.insert_record(make_station(
        west.clone(),
        "Dateline West",
        region,
        "feed_p",
        "dl_w",
        Some((0.0, 179.99900)),
    ))
    .unwrap();
    ids.insert("dateline_west", west);

    let east = synthetic_uuid_id(41);
    reg.insert_record(make_station(
        east.clone(),
        "Dateline East",
        region,
        "feed_p",
        "dl_e",
        Some((0.0, -179.99900)),
    ))
    .unwrap();
    ids.insert("dateline_east", east);

    (reg, ids)
}

#[test]
fn spatial_reconcile_matches_bruteforce_parity_and_edge_cases() {
    let region = RegionId::parse("toronto").unwrap();
    let (base_reg, ids) = build_parity_registry(&region);

    // Reload via Cap'n Proto bytes to also exercise bulk_load R*-tree construction.
    let bytes = base_reg.to_capnp_bytes().unwrap();
    let (_, reloaded_reg) = EntityRegistry::from_capnp_bytes(&bytes, "parity").unwrap();

    for (label, template) in [("incremental", &base_reg), ("bulk_loaded", &reloaded_reg)] {
        let active: HashSet<String> = ["active_k1".to_string()].into_iter().collect();
        let claimed: HashSet<String> = [ids["feed_b_union"].clone()].into_iter().collect();

        type ParityCase<'a> = (
            &'a str,
            &'a str,
            &'a str,
            Option<f64>,
            Option<f64>,
            Option<&'a str>,
        );
        let cases: &[ParityCase<'_>] = &[
            // Same-feed rotation matches feed_a, not feed_b.
            (
                "feed_a",
                "new_a1",
                "Union Station",
                Some(43.64580),
                Some(-79.38060),
                Some("feed_a_union"),
            ),
            // Claimed station in feed_b must not be matched.
            (
                "feed_b",
                "new_b1",
                "Union Station",
                Some(43.64520),
                Some(-79.38060),
                None,
            ),
            // Active stop in feed_a must not be matched.
            (
                "feed_a",
                "new_k2",
                "King Street",
                Some(43.64910),
                Some(-79.37790),
                None,
            ),
            // Tie-break picks lexicographically smallest ID.
            (
                "feed_a",
                "tie_new",
                "Harbourfront",
                Some(43.64000),
                Some(-79.38000),
                Some("tie_lo"),
            ),
            // Station whose coords were assigned after insert via update_station_coords.
            (
                "feed_a",
                "late_new",
                "Late Coords Plaza",
                Some(43.66020),
                Some(-79.39000),
                Some("late_coords"),
            ),
            // Outside 250 m cap must not match.
            (
                "feed_a",
                "far_a1",
                "Union Station",
                Some(43.64800),
                Some(-79.38060),
                None,
            ),
            // Invalid coords must not match.
            (
                "feed_a",
                "nan_a1",
                "Union Station",
                Some(f64::NAN),
                Some(-79.38060),
                None,
            ),
            // Antimeridian wrap: query from -179.999 matches +179.999 (~222 m).
            (
                "feed_p",
                "dl_w_new",
                "Dateline West",
                Some(0.0),
                Some(-179.99900),
                Some("dateline_west"),
            ),
            // Antimeridian wrap: query from +179.999 matches -179.999 (~222 m).
            (
                "feed_p",
                "dl_e_new",
                "Dateline East",
                Some(0.0),
                Some(179.99900),
                Some("dateline_east"),
            ),
        ];

        for &(feed_id, stop_id, name, lat, lon, expected_key) in cases {
            let mut reg = template.clone();
            let expected_bf = match (lat, lon) {
                (Some(la), Some(lo)) => {
                    brute_force_reconcile(template, feed_id, name, la, lo, &active, &claimed)
                }
                _ => None,
            };
            let expected_named = expected_key.map(|k| ids[k].clone());
            assert_eq!(
                expected_bf, expected_named,
                "[{label}] brute-force mismatch for {feed_id}:{stop_id}"
            );

            let got = reg.resolve_or_mint_auto_station(
                AutoStationRequest {
                    feed_id,
                    stop_id,
                    name,
                    region: region.clone(),
                    lat,
                    lon,
                    legacy_code: None,
                    legacy_slug: None,
                    name_slug: None,
                },
                &active,
                &claimed,
            );
            match expected_bf {
                Some(want) => {
                    assert_eq!(
                        got, want,
                        "[{label}] spatial mismatch for {feed_id}:{stop_id}"
                    )
                }
                None => assert!(
                    !ids.values().any(|existing| existing == &got),
                    "[{label}] expected fresh mint for {feed_id}:{stop_id}, got existing {got}"
                ),
            }
        }
    }
}

fn build_synthetic_registry(n: usize, region: &RegionId) -> (EntityRegistry, Vec<String>) {
    let mut reg = EntityRegistry::new();
    let mut expected_ids = Vec::with_capacity(n);
    for i in 0..n {
        let id = synthetic_uuid_id((i as u64) + 1);
        let row = (i / 400) as f64;
        let col = (i % 400) as f64;
        let lat = 35.0 + row * 0.01;
        let lon = -120.0 + col * 0.01;
        reg.insert_record(make_station(
            id.clone(),
            &format!("Stop {i}"),
            region,
            "scale_feed",
            &format!("old_{i}"),
            Some((lat, lon)),
        ))
        .unwrap();
        expected_ids.push(id);
    }
    (reg, expected_ids)
}

fn run_rotations(
    reg: &mut EntityRegistry,
    region: &RegionId,
    expected_ids: &[String],
    count: usize,
) {
    let active = HashSet::new();
    let claimed = HashSet::new();
    for (i, want_id) in expected_ids.iter().take(count).enumerate() {
        let row = (i / 400) as f64;
        let col = (i % 400) as f64;
        // Shift ~55 m north so every stop must reconcile via the R*-tree spatial query.
        let lat = 35.0 + row * 0.01 + 0.0005;
        let lon = -120.0 + col * 0.01;
        let got = reg.resolve_or_mint_auto_station(
            AutoStationRequest {
                feed_id: "scale_feed",
                stop_id: &format!("rot_{i}"),
                name: &format!("Stop {i}"),
                region: region.clone(),
                lat: Some(lat),
                lon: Some(lon),
                legacy_code: None,
                legacy_slug: None,
                name_slug: None,
            },
            &active,
            &claimed,
        );
        assert_eq!(&got, want_id, "rotation {i} resolved wrong station ID");
        assert!(
            reg.record(&got).unwrap().aliases.iter().any(|al| {
                al.namespace == AliasNamespace::GtfsStop
                    && al.value == format!("scale_feed:rot_{i}")
            }),
            "rotation {i} missing appended gtfs_stop alias"
        );
    }
}

#[test]
fn reconcile_100k_registry_10k_rotations_subquadratic() {
    let region = RegionId::parse("toronto").unwrap();
    let rotations = 10_000usize;

    let (mut reg_10k, ids_10k) = build_synthetic_registry(10_000, &region);
    let t10 = Instant::now();
    run_rotations(&mut reg_10k, &region, &ids_10k, rotations);
    let d10 = t10.elapsed();

    let (mut reg_100k, ids_100k) = build_synthetic_registry(100_000, &region);
    let t100 = Instant::now();
    run_rotations(&mut reg_100k, &region, &ids_100k, rotations);
    let d100 = t100.elapsed();

    let ratio = d100.as_secs_f64() / d10.as_secs_f64().max(1e-6);
    eprintln!(
        "reconcile_scale: 10k_rot@10k={:?}, 10k_rot@100k={:?}, ratio={ratio:.2}x",
        d10, d100
    );

    let max_secs = if cfg!(debug_assertions) { 5.0 } else { 1.0 };
    assert!(
        d100.as_secs_f64() < max_secs,
        "10k rotations against 100k registry took {:?}, expected < {max_secs}s",
        d100
    );
    assert!(
        ratio < 4.0,
        "expected sub-quadratic scaling when growing registry 10x, got {ratio:.2}x ({:?} -> {:?})",
        d10,
        d100
    );
}
