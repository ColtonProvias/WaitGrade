//! Tests that exports report a cache that is still borrowed instead of panicking (#489).
//!
//! An abort while a cache is borrowed skips Rust cleanup, so the borrow stays held. Each
//! test holds a borrow, as such an abort would leave it, and then calls an export.
use super::schema_gate_tests::{make_synthetic_shard, read_result_string};
use super::*;
use waitgrade_core::transfer_graph_io::{
    write_transfer_graph_capnp, TRANSFER_GRAPH_SCHEMA_VERSION,
};
use waitgrade_core::types::TransferGraphFile;

type JsonExport = unsafe extern "C" fn(*const u8, usize) -> i32;

fn call(export: JsonExport, json: &str) -> i32 {
    unsafe { export(json.as_ptr(), json.len()) }
}

fn load(feed_id: &str) {
    let shard = make_synthetic_shard(feed_id, 0);
    let raw = waitgrade_core::shard_io::write_shard_capnp(&shard.to_owned_shard().expect("shard"))
        .expect("encode shard");
    let rc = unsafe { load_shard(feed_id.as_ptr(), feed_id.len(), raw.as_ptr(), raw.len()) };
    assert_eq!(rc, 0, "loading {feed_id}");
}

fn has(feed_id: &str) -> i32 {
    unsafe { has_shard(feed_id.as_ptr(), feed_id.len()) }
}

fn trip_request(feed_id: &str) -> String {
    format!(
        r#"{{"originSlug":"o","originName":"O","destSlug":"d","destName":"D","shardEntries":[{{"feedId":"{feed_id}","origStopIds":["S0"],"destStopIds":["S1"]}}]}}"#
    )
}

fn hub_request(feed_id: &str) -> String {
    format!(
        r#"{{"slug":"h","name":"H","location":"L","shardEntries":[{{"feedId":"{feed_id}","stopIds":["S0"]}}]}}"#
    )
}

fn multihop_request(feed_id: &str) -> String {
    format!(
        r#"{{"originSlug":"o","originName":"O","originFeedStops":[{{"feedId":"{feed_id}","stopIds":["S0"]}}],"destSlug":"d","destName":"D","destFeedStops":[{{"feedId":"{feed_id}","stopIds":["S1"]}}],"feedIds":["{feed_id}"]}}"#
    )
}

#[test]
fn load_shard_reports_a_borrowed_shard_cache() {
    let shard = make_synthetic_shard("busy-load", 0);
    let raw = waitgrade_core::shard_io::write_shard_capnp(&shard.to_owned_shard().expect("shard"))
        .expect("encode shard");
    let id = "busy-load";
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        let rc = unsafe { load_shard(id.as_ptr(), id.len(), raw.as_ptr(), raw.len()) };
        assert_eq!(rc, -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn has_shard_reports_absent_while_the_shard_cache_is_borrowed() {
    load("busy-has");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        assert_eq!(has("busy-has"), 0);
    });
}

#[test]
fn clear_shards_skips_a_borrowed_cache() {
    load("busy-clear");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        clear_shards();
    });
    assert_eq!(has("busy-clear"), 1);
}

#[test]
fn shard_cache_statistics_report_zero_while_the_cache_is_borrowed() {
    load("busy-stats");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        assert_eq!(shard_cache_bytes(), 0);
        assert_eq!(shard_cache_len(), 0);
        assert_eq!(set_shard_cache_max_bytes(1 << 20), 0);
    });
}

#[test]
fn set_station_importance_reports_a_borrowed_importance_cache() {
    STATION_IMPORTANCE.with(|imp| {
        let _held = imp.borrow_mut();
        assert_eq!(call(set_station_importance, "{}"), -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_trip_reports_a_borrowed_shard_cache() {
    load("busy-trip");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        assert_eq!(call(evaluate_trip, &trip_request("busy-trip")), -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_station_hub_reports_a_borrowed_shard_cache() {
    load("busy-hub");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        assert_eq!(call(evaluate_station_hub, &hub_request("busy-hub")), -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_station_hub_reports_a_borrowed_importance_cache() {
    load("busy-hub-importance");
    STATION_IMPORTANCE.with(|imp| {
        let _held = imp.borrow_mut();
        assert_eq!(
            call(evaluate_station_hub, &hub_request("busy-hub-importance")),
            -1
        );
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_raw_od_reports_a_borrowed_shard_cache() {
    load("busy-raw");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        let json = r#"{"feedId":"busy-raw","origRaw":"S0","destRaw":"S1"}"#;
        assert_eq!(call(evaluate_raw_od, json), -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_line_report_reports_a_borrowed_shard_cache() {
    load("busy-line");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        let json = r#"{"feedId":"busy-line","lineSlug":"l","entityId":"e","agencyEntityId":"a","agencyName":"A","region":"r","feedKind":"rail"}"#;
        assert_eq!(call(evaluate_line_report, json), -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_multihop_trip_reports_a_borrowed_shard_cache() {
    load("busy-multihop");
    SHARD_CACHE.with(|cache| {
        let _held = cache.borrow_mut();
        assert_eq!(
            call(evaluate_multihop_trip, &multihop_request("busy-multihop")),
            -1
        );
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn evaluate_multihop_trip_reports_a_borrowed_transfer_graph_cache() {
    load("busy-multihop-graph");
    TRANSFER_GRAPH_CACHE.with(|cell| {
        let _held = cell.borrow_mut();
        assert_eq!(
            call(
                evaluate_multihop_trip,
                &multihop_request("busy-multihop-graph")
            ),
            -1
        );
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn load_transfer_graph_region_reports_a_borrowed_transfer_graph_cache() {
    let raw = write_transfer_graph_capnp(&TransferGraphFile {
        schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
        edges: Vec::new(),
    })
    .expect("encode transfer graph");
    let region = "busy-region";
    TRANSFER_GRAPH_CACHE.with(|cell| {
        let _held = cell.borrow_mut();
        let rc = unsafe {
            load_transfer_graph_region(region.as_ptr(), region.len(), raw.as_ptr(), raw.len())
        };
        assert_eq!(rc, -1);
        assert_eq!(read_result_string(), CACHE_UNAVAILABLE);
    });
}

#[test]
fn transfer_graph_checks_report_absent_while_the_cache_is_borrowed() {
    let region = "busy-region-check";
    TRANSFER_GRAPH_CACHE.with(|cell| {
        let _held = cell.borrow_mut();
        assert_eq!(
            unsafe { has_transfer_graph_region(region.as_ptr(), region.len()) },
            0
        );
        assert_eq!(has_transfer_graph(), 0);
    });
}
