use std::collections::HashMap;

use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph, TRANSFER_GRAPH_SCHEMA_VERSION};
use waitgrade_core::transfer_policy::{
    compute_transfer_edge_penalty_tenths, effective_board_buffer_min,
    missed_connection_risk_tenths, should_suppress_transfers_for_direct_dominance, ServiceClass,
    TransferEdgePenaltyInput, SPEC_VERSION,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, DisplayGrade, FeedRouteRecord, FeedScheduleShard,
    FeedStopRecord, ModeCode, ServiceDates, TransferClass, TransferEdgeRecord, TransferGraphFile,
    TransferKind,
};

fn dates() -> ServiceDates {
    ServiceDates {
        weekday: "2026-10-14".to_string(),
        saturday: "2026-10-17".to_string(),
        sunday: "2026-10-18".to_string(),
    }
}

fn stop(id: &str, name: &str, lat: f64, lon: f64) -> FeedStopRecord {
    FeedStopRecord {
        id: id.to_string(),
        code: None,
        slug: id.to_string(),
        name: name.to_string(),
        lat,
        lon,
        tz_offset_min: None,
    }
}

fn route(id: &str, mode: ModeCode) -> FeedRouteRecord {
    FeedRouteRecord {
        id: id.to_string(),
        short_name: id.to_string(),
        long_name: format!("Line {id}"),
        mode,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(id.to_string()),
        display_short_name: None,
        display_long_name: None,
        color: None,
        text_color: None,
        sort_rank: Some(1),
    }
}

fn trips_range(
    route_idx: u32,
    pattern_idx: u32,
    dep_off_idx: u32,
    start_min: f64,
    end_min: f64,
    step_min: f64,
) -> Vec<CompactTripTuple> {
    let mut out = Vec::new();
    let mut t = start_min;
    while t <= end_min + 1e-6 {
        out.push(CompactTripTuple {
            route_idx,
            pattern_idx,
            dep_off_idx,
            t0: t,
            arr_off_idx: None,
        });
        t += step_min;
    }
    out
}

#[test]
fn spec_version_is_0_4() {
    assert_eq!(SPEC_VERSION, "0.4");
}

#[test]
fn direct_dominance_suppresses_noisy_transfers_on_frequent_urban_corridor() {
    // Frequent 6-min direct service (Grade A) with a slightly faster 1-xfer via hub
    // that saves < 1.0m / < 5% H_eff -> transfers must be suppressed.
    let mut trips = trips_range(0, 0, 0, 0.0, 1434.0, 6.0);
    trips.extend(trips_range(1, 1, 1, 2.0, 1380.0, 60.0));
    trips.extend(trips_range(2, 2, 2, 10.0, 1380.0, 60.0));
    let shard = FeedScheduleShard {
        feed_id: "metro".to_string(),
        name: "Metro".to_string(),
        default_mode: ModeCode::Metro,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: TransferClass::OpenTurnUpAndGo,
        min_guaranteed_conn_min: 0,
        dates: dates(),
        calendar_end_date: None,
        stops: vec![
            stop("orig", "Times Sq", 40.7559, -73.9870),
            stop("hub", "Grand Central", 40.7527, -73.9772),
            stop("dest", "Union Sq", 40.7359, -73.9911),
        ],
        routes: vec![
            route("D", ModeCode::Metro),
            route("L1", ModeCode::Metro),
            route("L2", ModeCode::Metro),
        ],
        patterns: vec![vec![0, 2], vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0], vec![0.0, 2.0], vec![0.0, 3.0]],
        weekday: trips.clone(),
        saturday: trips.clone(),
        sunday: trips,
        transfers: Vec::new(),
    };
    let loaded = LoadedShard::from_json_shard(&shard).expect("load metro shard");
    let mut map = HashMap::new();
    map.insert("metro".to_string(), &loaded);
    let orig_fs = vec![("metro".to_string(), vec!["orig".to_string()])];
    let dest_fs = vec![("metro".to_string(), vec!["dest".to_string()])];
    let orig = MultihopEndpoint {
        code: Some("TSQ"),
        slug: "tsq",
        name: "Times Sq",
        feed_stops: &orig_fs,
    };
    let dest = MultihopEndpoint {
        code: Some("USQ"),
        slug: "usq",
        name: "Union Sq",
        feed_stops: &dest_fs,
    };
    let trip = evaluate_multihop_trip(&orig, &dest, &map, &LoadedTransferGraph::empty(), false)
        .expect("metro trip");
    assert_eq!(trip.combined.weekday.transfer_kept, 0);
    assert!(trip.transfer_summary.is_none());
    assert!(should_suppress_transfers_for_direct_dominance(
        DisplayGrade::B,
        Some(12.0),
        Some(11.6)
    ));
}

#[test]
fn transfer_type_1_and_3_and_risk_penalties() {
    // transfer_type = 1 bypasses boarding buffer and halves hub penalty (floor 2m)
    assert_eq!(
        effective_board_buffer_min(
            ServiceClass::Regional,
            false,
            TransferClass::GatedCrossAgency,
            TransferClass::GatedCrossAgency,
            0,
            0,
            1,
        ),
        0.0
    );
    assert_eq!(
        compute_transfer_edge_penalty_tenths(TransferEdgePenaltyInput {
            hub_pen_u: 8,
            hub_pen_v: 6,
            walk_min: 0,
            is_cross_feed: false,
            from_class: TransferClass::OpenTurnUpAndGo,
            to_class: TransferClass::OpenTurnUpAndGo,
            transfer_type: 1,
            hop_index_1based: 1,
        }),
        40
    );
    assert_eq!(missed_connection_risk_tenths(1.0, Some(60.0), true), 0);
    assert_eq!(missed_connection_risk_tenths(4.0, Some(40.0), false), 50);

    // transfer_type = 3 blocks routing when no direct trip exists
    let shard = FeedScheduleShard {
        feed_id: "f1".to_string(),
        name: "F1".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: TransferClass::GatedCrossAgency,
        min_guaranteed_conn_min: 0,
        dates: dates(),
        calendar_end_date: None,
        stops: vec![
            stop("a", "A", 40.0, -74.0),
            stop("b", "B", 40.1, -74.0),
            stop("c", "C", 40.2, -74.0),
        ],
        routes: vec![route("R1", ModeCode::Rail), route("R2", ModeCode::Rail)],
        patterns: vec![vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0], vec![0.0, 10.0]],
        weekday: vec![
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0,
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: 495.0,
                arr_off_idx: None,
            },
        ],
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    let loaded = LoadedShard::from_json_shard(&shard).expect("load f1");
    let mut map = HashMap::new();
    map.insert("f1".to_string(), &loaded);
    let blocked = LoadedTransferGraph::from_file(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "f1".to_string(),
            from_stop_id: "b".to_string(),
            to_feed: "f1".to_string(),
            to_stop_id: "b".to_string(),
            walk_min: 0,
            kind: TransferKind::InStation,
            label: None,
            transfer_type: 3,
            guaranteed: false,
        }],
    });
    let orig_fs = vec![("f1".to_string(), vec!["a".to_string()])];
    let dest_fs = vec![("f1".to_string(), vec!["c".to_string()])];
    let orig = MultihopEndpoint {
        code: None,
        slug: "a",
        name: "A",
        feed_stops: &orig_fs,
    };
    let dest = MultihopEndpoint {
        code: None,
        slug: "c",
        name: "C",
        feed_stops: &dest_fs,
    };
    assert!(
        evaluate_multihop_trip(&orig, &dest, &map, &LoadedTransferGraph::empty(), false).is_some(),
        "empty graph must allow same-stop transfer when allow_transfers is true"
    );
    assert!(evaluate_multihop_trip(&orig, &dest, &map, &blocked, false).is_none());
}

#[test]
fn reserved_intercity_enforces_60m_min_and_180m_max_connection_window() {
    // Leg 1 arrives PHL at 10:00 (600). Leg 2 departures:
    // - 10:30 (30m wait -> REJECTED, < 60m floor)
    // - 11:15 (75m wait -> ACCEPTED, in [60, 180]m)
    // - 13:30 (210m wait -> REJECTED, > 180m)
    let shard = FeedScheduleShard {
        feed_id: "amtrak".to_string(),
        name: "Amtrak".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Intercity,
        transfer_class: TransferClass::ReservedIntercity,
        min_guaranteed_conn_min: 60,
        dates: dates(),
        calendar_end_date: None,
        stops: vec![
            stop("HAR", "Harrisburg", 40.2619, -76.8777),
            stop("PHL", "Philadelphia 30th St", 39.9557, -75.1820),
            stop("WAS", "Washington Union", 38.8977, -77.0063),
        ],
        routes: vec![route("KEY", ModeCode::Rail), route("NEC", ModeCode::Rail)],
        patterns: vec![vec![0, 1], vec![1, 2]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 120.0], vec![0.0, 110.0]],
        weekday: vec![
            CompactTripTuple {
                route_idx: 0,
                pattern_idx: 0,
                dep_off_idx: 0,
                t0: 480.0, // arr 600
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: 630.0, // 30m wait (<60m)
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: 675.0, // 75m wait (accepted)
                arr_off_idx: None,
            },
            CompactTripTuple {
                route_idx: 1,
                pattern_idx: 1,
                dep_off_idx: 1,
                t0: 810.0, // 210m wait (>180m)
                arr_off_idx: None,
            },
        ],
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    let loaded = LoadedShard::from_json_shard(&shard).expect("load amtrak");
    let mut map = HashMap::new();
    map.insert("amtrak".to_string(), &loaded);
    let orig_fs = vec![("amtrak".to_string(), vec!["HAR".to_string()])];
    let dest_fs = vec![("amtrak".to_string(), vec!["WAS".to_string()])];
    let orig = MultihopEndpoint {
        code: Some("HAR"),
        slug: "har",
        name: "Harrisburg",
        feed_stops: &orig_fs,
    };
    let dest = MultihopEndpoint {
        code: Some("WAS"),
        slug: "was",
        name: "Washington",
        feed_stops: &dest_fs,
    };
    let trip = evaluate_multihop_trip(&orig, &dest, &map, &LoadedTransferGraph::empty(), false)
        .expect("HAR -> PHL -> WAS should connect on 75m layover");
    let ts = trip.transfer_summary.expect("transfer summary");
    let xfer = ts.representative_legs[0]
        .transfer_after
        .as_ref()
        .expect("transfer step");
    assert_eq!(xfer.wait_min_typical, 75);
}

#[test]
fn single_feed_real_shards_enforce_adr_0013_policy() {
    use std::fs;
    use std::path::Path;
    use waitgrade_core::shard_eval::{evaluate_trip_across_shards, TripShardEntry};

    if std::env::var("WAITGRADE_SNAPSHOT_MODE").as_deref() == Ok("synthetic") {
        eprintln!("Skipping single_feed_real_shards_enforce_adr_0013_policy: WAITGRADE_SNAPSHOT_MODE=synthetic");
        return;
    }
    let feeds_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("public/data/v1/feeds");
    if !feeds_dir.exists() {
        return;
    }
    let load = |id: &str| {
        let bytes = fs::read(feeds_dir.join(format!("{id}.schedule.capnp.bin"))).unwrap();
        LoadedShard::from_bytes(&bytes).unwrap()
    };
    let mta = load("mta-subway");
    let amtrak = load("amtrak");
    let bart = load("bart");

    // 1. Times Sq -> Union Sq: direct-dominance suppresses all noisy transfers.
    let tsq_usq = evaluate_trip_across_shards(
        None,
        "tsq",
        "Times Sq",
        None,
        "usq",
        "Union Sq",
        &[TripShardEntry {
            shard: &mta,
            orig_stop_ids: vec!["127".to_string()],
            dest_stop_ids: vec!["635".to_string()],
        }],
    )
    .expect("TSQ -> USQ");
    assert_eq!(tsq_usq.combined.weekday.transfer_kept, 0);
    assert!(tsq_usq.transfer_summary.is_none());

    // 2. Harrisburg -> DC: reserved-intercity enforces [60, 180]m at Philadelphia 30th St.
    let har_was = evaluate_trip_across_shards(
        Some("HAR"),
        "har",
        "Harrisburg",
        Some("WAS"),
        "was",
        "Washington",
        &[TripShardEntry {
            shard: &amtrak,
            orig_stop_ids: vec!["HAR".to_string()],
            dest_stop_ids: vec!["WAS".to_string()],
        }],
    )
    .expect("HAR -> WAS");
    let har_ts = har_was
        .transfer_summary
        .expect("HAR -> WAS transfer summary");
    let har_wait = har_ts.representative_legs[0]
        .transfer_after
        .as_ref()
        .expect("HAR -> WAS transfer step")
        .wait_min_typical;
    assert!(
        (60..=180).contains(&har_wait),
        "expected [60, 180]m, got {har_wait}m"
    );

    // 3. BART MLBR -> CIVC and EMBR retain >= 15% H_eff lift via SFO Airport.
    for dest_id in ["CIVC", "EMBR"] {
        let res = evaluate_trip_across_shards(
            None,
            "mlbr",
            "Millbrae",
            None,
            dest_id,
            dest_id,
            &[TripShardEntry {
                shard: &bart,
                orig_stop_ids: vec!["MLBR".to_string()],
                dest_stop_ids: vec![dest_id.to_string()],
            }],
        )
        .expect("BART MLBR corridor");
        let s = &res.combined.summary;
        let lift = (s.direct_weekday_h_eff.unwrap() - s.weekday_h_eff.unwrap())
            / s.direct_weekday_h_eff.unwrap();
        assert!(lift >= 0.15, "MLBR -> {dest_id} lift {lift:.3} < 0.15");
    }
}
