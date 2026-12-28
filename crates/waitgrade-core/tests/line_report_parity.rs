#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use waitgrade_core::line_eval::{
    evaluate_agency_reports_from_shard, evaluate_line_report_from_shard, AgencyReportInput,
    LineReportInput,
};
use waitgrade_core::shard_io::{read_shard_capnp, LoadedShard};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

fn resolve_fixture(filename: &str) -> PathBuf {
    if let Ok(dir) = env::var("WAITGRADE_FIXTURES_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            let p = Path::new(trimmed).join(filename);
            if p.exists() {
                return p;
            }
        }
    }
    if let Ok(srcdir) = env::var("TEST_SRCDIR") {
        let p = Path::new(&srcdir)
            .join("_main")
            .join("tests")
            .join("fixtures")
            .join(filename);
        if p.exists() {
            return p;
        }
    }
    let rel = PathBuf::from("tests").join("fixtures").join(filename);
    if rel.exists() {
        return rel;
    }
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join(filename)
}

#[test]
fn line_report_matches_agency_bundle_on_caltrain_skip_stop_and_part_week() {
    let raw = fs::read(resolve_fixture("caltrain.schedule.capnp.bin")).unwrap();
    let mut shard = read_shard_capnp(&raw).expect("decode caltrain capnp");
    for rt in &mut shard.routes {
        rt.service_key = Some("mainline".to_string());
        rt.display_short_name = Some("Caltrain".to_string());
        rt.display_long_name = Some("Mainline".to_string());
        rt.color = Some("#CE2029".to_string());
        rt.text_color = Some("#FFFFFF".to_string());
        rt.sort_rank = Some(1);
    }
    let loaded = LoadedShard::from_json_shard(&shard).expect("reload branded caltrain shard");
    let agency_name = "Peninsula Corridor Joint Powers Board (Caltrain)";
    let region = "bay-area";
    let feed_kind = "gtfs-static-regular";

    let bundle = evaluate_agency_reports_from_shard(
        &loaded,
        AgencyReportInput {
            agency_name,
            region,
            modes: vec![ModeCode::Rail],
            feed_kind,
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 1);
    let mut expected = bundle.lines[0].clone();
    expected.entity_id = "ln000000000000000000000001".to_string();
    expected.agency_entity_id = "ag000000000000000000000001".to_string();

    let single = evaluate_line_report_from_shard(
        &loaded,
        LineReportInput {
            entity_id: "ln000000000000000000000001",
            agency_entity_id: "ag000000000000000000000001",
            line_slug: "mainline",
            agency_name,
            region,
            feed_kind,
        },
    )
    .expect("mainline line report");

    assert_eq!(single, expected);
    assert_eq!(
        serde_json::to_vec(&single).unwrap(),
        serde_json::to_vec(&expected).unwrap(),
        "serialized JSON must match bit-for-bit"
    );
    assert!(single
        .stops
        .iter()
        .any(|s| s.stop_slug == "ussjc-ctcollegepar" && s.excluded_from_floor));
    assert!(single
        .stops
        .iter()
        .any(|s| s.stop_slug == "ussfo-bway" && s.is_part_week));

    let missing = evaluate_line_report_from_shard(
        &loaded,
        LineReportInput {
            entity_id: "ln000000000000000000000002",
            agency_entity_id: "ag000000000000000000000001",
            line_slug: "no-such-line",
            agency_name,
            region,
            feed_kind,
        },
    );
    assert!(missing.is_none());
}

#[test]
fn line_report_matches_agency_bundle_for_bus_and_colliding_slugs() {
    let mut wd_trips = Vec::new();
    let mut sat_trips = Vec::new();
    let mut sun_trips = Vec::new();
    for r in [0u32, 1u32, 2u32] {
        for k in 0..24 {
            wd_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 360.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            });
            wd_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 1,
                dep_off_idx: 0,
                t0: 375.0 + (k as f64) * 30.0,
                arr_off_idx: None,
            });
        }
        for k in 0..12 {
            sat_trips.push(CompactTripTuple {
                route_idx: r,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0 + (k as f64) * 60.0,
                arr_off_idx: None,
            });
            if r != 2 {
                sun_trips.push(CompactTripTuple {
                    route_idx: r,
                    pattern_idx: 0,
                    dep_off_idx: 0,
                    t0: 480.0 + (k as f64) * 60.0,
                    arr_off_idx: None,
                });
            }
        }
    }

    let make_route =
        |id: &str, short: &str, key: &str, mode: ModeCode, rank: u16| FeedRouteRecord {
            id: id.to_string(),
            short_name: short.to_string(),
            long_name: format!("{short} Line"),
            mode,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some(key.to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(rank),
        };

    let shard = LoadedShard::from_json_shard(&FeedScheduleShard {
        feed_id: "synth-bus".to_string(),
        name: "Synth Bus".to_string(),
        default_mode: ModeCode::Bus,
        allow_transfers: false,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Auto,
        transfer_class: Default::default(),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-12-09".to_string(),
            saturday: "2026-12-12".to_string(),
            sunday: "2026-12-13".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            FeedStopRecord {
                id: "S1".to_string(),
                code: None,
                slug: "s1".to_string(),
                name: "West End".to_string(),
                lat: 40.0,
                lon: -75.2,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S2".to_string(),
                code: None,
                slug: "s2".to_string(),
                name: "Midtown".to_string(),
                lat: 40.0,
                lon: -75.1,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "S3".to_string(),
                code: None,
                slug: "s3".to_string(),
                name: "East End".to_string(),
                lat: 40.0,
                lon: -75.0,
                tz_offset_min: None,
            },
        ],
        routes: vec![
            make_route("R0", "10", "Blue_Line", ModeCode::Bus, 1),
            make_route("R1", "11", "blue line", ModeCode::Bus, 2),
            make_route("R2", "12", "sat-only-bus", ModeCode::Bus, 3),
        ],
        patterns: vec![vec![0, 1, 2], vec![2, 1, 0]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0, 20.0]],
        weekday: wd_trips,
        saturday: sat_trips,
        sunday: sun_trips,
        transfers: Vec::new(),
    })
    .expect("load synth bus shard");

    let bundle = evaluate_agency_reports_from_shard(
        &shard,
        AgencyReportInput {
            agency_name: "Synth Bus Authority",
            region: "philadelphia",
            modes: vec![ModeCode::Bus],
            feed_kind: "gtfs-static-regular",
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    assert_eq!(bundle.lines.len(), 3);

    for (idx, line) in bundle.lines.iter().enumerate() {
        let eid = format!("ln00000000000000000000000{idx}");
        let ag_eid = "ag000000000000000000000099";
        let mut expected = line.clone();
        expected.entity_id = eid.clone();
        expected.agency_entity_id = ag_eid.to_string();

        let single = evaluate_line_report_from_shard(
            &shard,
            LineReportInput {
                entity_id: &eid,
                agency_entity_id: ag_eid,
                line_slug: &line.line_slug,
                agency_name: "Synth Bus Authority",
                region: "philadelphia",
                feed_kind: "gtfs-static-regular",
            },
        )
        .unwrap_or_else(|| panic!("expected line {}", line.line_slug));

        assert_eq!(single.mode, ModeCode::Bus);
        assert_eq!(single, expected);
        assert_eq!(
            serde_json::to_vec(&single).unwrap(),
            serde_json::to_vec(&expected).unwrap()
        );
    }

    assert!(bundle.lines.iter().any(|l| l.line_slug == "blue-line"));
    assert!(bundle.lines.iter().any(|l| l.line_slug == "blue-line-2"));
    assert!(bundle
        .lines
        .iter()
        .find(|l| l.line_slug == "sat-only-bus")
        .unwrap()
        .stops
        .iter()
        .all(|s| s.is_part_week));
}
