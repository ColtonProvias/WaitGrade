#![allow(clippy::unwrap_used, clippy::expect_used)]
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use proptest::prelude::*;
use waitgrade_core::raptor::{evaluate_multihop_trip, MultihopEndpoint};
use waitgrade_core::shard_io::{
    write_shard_capnp, write_transfer_graph_capnp, LoadedShard, LoadedTransferGraph,
    TRANSFER_GRAPH_SCHEMA_VERSION,
};
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates, TransferEdgeRecord, TransferGraphFile, TransferKind,
};

fn prop_cfg() -> ProptestConfig {
    ProptestConfig {
        cases: 64,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn minimal_valid_shard_bytes() -> Vec<u8> {
    let shard = FeedScheduleShard {
        feed_id: "fuzz-feed".to_string(),
        name: "Fuzz Feed".to_string(),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Regional,
        transfer_class: waitgrade_core::types::TransferClass::GatedCrossAgency,
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-10-14".to_string(),
            saturday: "2026-10-17".to_string(),
            sunday: "2026-10-18".to_string(),
        },
        calendar_end_date: None,
        stops: vec![
            FeedStopRecord {
                id: "s0".to_string(),
                code: None,
                slug: "s0".to_string(),
                name: "Stop 0".to_string(),
                lat: 40.0,
                lon: -74.0,
                tz_offset_min: None,
            },
            FeedStopRecord {
                id: "s1".to_string(),
                code: None,
                slug: "s1".to_string(),
                name: "Stop 1".to_string(),
                lat: 40.1,
                lon: -74.0,
                tz_offset_min: None,
            },
        ],
        routes: vec![FeedRouteRecord {
            id: "r0".to_string(),
            short_name: "R0".to_string(),
            long_name: "Route 0".to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: Some("r0".to_string()),
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: Some(1),
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 15.0]],
        weekday: vec![CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 480.0,
            arr_off_idx: None,
        }],
        saturday: Vec::new(),
        sunday: Vec::new(),
        transfers: Vec::new(),
    };
    write_shard_capnp(&shard).expect("serialize minimal valid shard")
}

fn minimal_valid_transfer_graph_bytes() -> Vec<u8> {
    let graph = TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: vec![TransferEdgeRecord {
            from_feed: "feed-a".to_string(),
            from_stop_id: "s0".to_string(),
            to_feed: "feed-b".to_string(),
            to_stop_id: "s1".to_string(),
            walk_min: 5,
            kind: TransferKind::InStation,
            label: Some("Link".to_string()),
            transfer_type: 0,
            guaranteed: false,
        }],
    };
    write_transfer_graph_capnp(&graph).expect("serialize minimal valid transfer graph")
}

fn caltrain_fixture_bytes() -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/caltrain.schedule.capnp.bin");
    fs::read(path).expect("read caltrain fixture")
}

fn exercise_loaded_shard(loaded: &LoadedShard) {
    let _ = loaded.to_owned_shard();
    if loaded.derived.stop_idx_by_id.len() >= 2 {
        let mut keys = loaded.derived.stop_idx_by_id.keys();
        if let (Some(o_id), Some(d_id)) = (keys.next(), keys.next()) {
            let mut shards = HashMap::new();
            shards.insert(loaded.feed_id.clone(), loaded);
            let orig_fs = vec![(loaded.feed_id.clone(), vec![o_id.clone()])];
            let dest_fs = vec![(loaded.feed_id.clone(), vec![d_id.clone()])];
            let orig = MultihopEndpoint {
                code: None,
                slug: "orig",
                name: "Origin",
                feed_stops: &orig_fs,
            };
            let dest = MultihopEndpoint {
                code: None,
                slug: "dest",
                name: "Dest",
                feed_stops: &dest_fs,
            };
            let _ =
                evaluate_multihop_trip(&orig, &dest, &shards, &LoadedTransferGraph::empty(), false);
        }
    }
}

proptest! {
    #![proptest_config(prop_cfg())]

    #[test]
    fn prop_shard_from_bytes_arbitrary_no_panic(
        bytes in prop::collection::vec(any::<u8>(), 0..512),
    ) {
        if let Ok(loaded) = LoadedShard::from_bytes(&bytes) {
            exercise_loaded_shard(&loaded);
        }
    }

    #[test]
    fn prop_shard_from_bytes_truncated_valid_no_panic(
        trunc_len in 0usize..=10_000usize,
    ) {
        let valid = caltrain_fixture_bytes();
        let cut = trunc_len.min(valid.len());
        if let Ok(loaded) = LoadedShard::from_bytes(&valid[..cut]) {
            exercise_loaded_shard(&loaded);
        }
    }

    #[test]
    fn prop_shard_from_bytes_bitflipped_valid_no_panic(
        flips in prop::collection::vec((0usize..4096usize, 1u8..=255u8), 1..=8),
    ) {
        let mut buf = minimal_valid_shard_bytes();
        let len = buf.len();
        for (idx, mask) in flips {
            buf[idx % len] ^= mask;
        }
        if let Ok(loaded) = LoadedShard::from_bytes(&buf) {
            exercise_loaded_shard(&loaded);
        }
    }

    #[test]
    fn prop_shard_from_bytes_corrupted_header_no_panic(
        header_patch in prop::collection::vec(any::<u8>(), 1..=64),
    ) {
        let mut buf = minimal_valid_shard_bytes();
        let n = header_patch.len().min(buf.len());
        buf[..n].copy_from_slice(&header_patch[..n]);
        if let Ok(loaded) = LoadedShard::from_bytes(&buf) {
            exercise_loaded_shard(&loaded);
        }
    }

    #[test]
    fn prop_transfer_graph_from_bytes_malformed_no_panic(
        bytes in prop::collection::vec(any::<u8>(), 0..256),
        flips in prop::collection::vec((0usize..512usize, 1u8..=255u8), 1..=6),
        trunc_len in 0usize..=256usize,
    ) {
        if let Ok(tg) = LoadedTransferGraph::from_bytes(&bytes) {
            let _ = tg.edges_from("feed-a", "s0");
        }

        let valid = minimal_valid_transfer_graph_bytes();
        let cut = trunc_len.min(valid.len());
        if let Ok(tg) = LoadedTransferGraph::from_bytes(&valid[..cut]) {
            let _ = tg.edges_from("feed-a", "s0");
        }

        let mut flipped = valid;
        let len = flipped.len();
        for (idx, mask) in flips {
            flipped[idx % len] ^= mask;
        }
        if let Ok(tg) = LoadedTransferGraph::from_bytes(&flipped) {
            let _ = tg.edges_from("feed-a", "s0");
        }
    }
}
