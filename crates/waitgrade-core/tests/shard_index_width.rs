//! Schema v3 index width: a feed with more than 65,535 stops, routes, and patterns is
//! written with 32-bit indexes, round-trips exactly, and grades identically to an
//! equivalent small feed that keeps the 16-bit layout.

use capnp::message::ReaderOptions;
use capnp::serialize;
use waitgrade_core::schedule_shard_capnp::feed_schedule_shard;
use waitgrade_core::shard_eval::evaluate_pair_from_shard;
use waitgrade_core::shard_io::{
    read_shard_capnp, write_shard_capnp, DayKind, LoadedShard, SHARD_SCHEMA_VERSION,
};
use waitgrade_core::transfer_policy::default_transfer_class;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

/// More stops, routes, and patterns than a `UInt16` index can address.
const WIDE_COUNT: usize = 70_000;

fn stop(n: usize) -> FeedStopRecord {
    FeedStopRecord {
        id: format!("s{n}"),
        code: None,
        slug: format!("s{n}"),
        name: format!("Stop {n}"),
        lat: 40.0 + n as f64 * 1e-5,
        lon: -75.0,
        tz_offset_min: None,
    }
}

fn route(n: usize) -> FeedRouteRecord {
    FeedRouteRecord {
        id: format!("R{n}"),
        short_name: format!("R{n}"),
        long_name: format!("Route {n}"),
        mode: ModeCode::Rail,
        tier_slug: None,
        tier_name: None,
        tier_tagline: None,
        service_key: Some(format!("R{n}")),
        display_short_name: None,
        display_long_name: None,
        color: None,
        text_color: None,
        sort_rank: Some(1),
    }
}

fn trip(idx: u32, t0: f64) -> CompactTripTuple {
    CompactTripTuple {
        route_idx: idx,
        pattern_idx: idx,
        dep_off_idx: 0,
        t0,
        arr_off_idx: None,
    }
}

/// Builds a feed over `stop_numbers` with `route_count` routes and patterns. The last
/// route and pattern serve the last two stops every 15 minutes from 06:00; every other
/// pattern serves the first two stops.
fn build_feed(feed_id: &str, stop_numbers: &[usize], route_count: usize) -> FeedScheduleShard {
    let last_stop = stop_numbers.len() - 1;
    let target = route_count - 1;
    let mut patterns = vec![vec![0, 1]; route_count];
    patterns[target] = vec![last_stop - 1, last_stop];
    let target_idx = u32::try_from(target).expect("target index fits u32");
    let mut trips = vec![trip(0, 480.0)];
    trips.extend((0..64).map(|k| trip(target_idx, 360.0 + 15.0 * k as f64)));
    FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: format!("Feed {feed_id}"),
        default_mode: ModeCode::Rail,
        allow_transfers: false,
        tz_offset_min: -300,
        is_multi_timezone: false,
        default_service_class: DefaultServiceClass::Urban,
        transfer_class: default_transfer_class(ModeCode::Rail, DefaultServiceClass::Urban),
        min_guaranteed_conn_min: 0,
        dates: ServiceDates {
            weekday: "2026-10-14".to_string(),
            saturday: "2026-10-17".to_string(),
            sunday: "2026-10-18".to_string(),
        },
        calendar_end_date: None,
        stops: stop_numbers.iter().map(|&n| stop(n)).collect(),
        routes: (0..route_count).map(route).collect(),
        patterns,
        pattern_flags: None,
        offsets: vec![vec![0.0, 12.0]],
        weekday: trips.clone(),
        saturday: trips.clone(),
        sunday: trips,
    }
}

/// Returns the schema version and whether `patternStops` and each day's trips use the
/// 32-bit form.
fn stored_widths(bytes: &[u8]) -> (u16, bool, [bool; 3]) {
    let message =
        serialize::read_message(&mut &bytes[..], ReaderOptions::new()).expect("read shard message");
    let root = message
        .get_root::<feed_schedule_shard::Reader>()
        .expect("read shard root");
    let stops_wide = matches!(
        root.get_pattern_stops()
            .which()
            .expect("patternStops union"),
        feed_schedule_shard::pattern_stops::U32(_)
    );
    let trips_wide = [
        matches!(
            root.get_weekday().which().expect("weekday union"),
            feed_schedule_shard::weekday::U32(_)
        ),
        matches!(
            root.get_saturday().which().expect("saturday union"),
            feed_schedule_shard::saturday::U32(_)
        ),
        matches!(
            root.get_sunday().which().expect("sunday union"),
            feed_schedule_shard::sunday::U32(_)
        ),
    ];
    (root.get_schema_version(), stops_wide, trips_wide)
}

#[test]
fn feeds_within_u16_keep_the_16_bit_layout() {
    let shard = build_feed("narrow", &[0, 1, 69_998, 69_999], 2);
    let bytes = write_shard_capnp(&shard).expect("write narrow shard");
    assert_eq!(
        stored_widths(&bytes),
        (SHARD_SCHEMA_VERSION, false, [false; 3])
    );
    assert_eq!(SHARD_SCHEMA_VERSION, 3);
}

#[test]
fn feeds_over_65535_patterns_use_32_bit_indexes_and_grade_identically() {
    let all_stops: Vec<usize> = (0..WIDE_COUNT).collect();
    let wide = build_feed("wide", &all_stops, WIDE_COUNT);
    let wide_bytes = write_shard_capnp(&wide).expect("write wide shard");
    assert_eq!(
        stored_widths(&wide_bytes),
        (SHARD_SCHEMA_VERSION, true, [true; 3])
    );

    let decoded = read_shard_capnp(&wide_bytes).expect("decode wide shard");
    assert_eq!(decoded.patterns, wide.patterns);
    assert_eq!(decoded.weekday, wide.weekday);
    assert_eq!(decoded.sunday, wide.sunday);

    let loaded = LoadedShard::from_bytes(&wide_bytes).expect("load wide shard");
    let first_target_route = loaded.with_view(|v| v.day_trip(DayKind::Weekday, 1).get_route_idx());
    assert_eq!(first_target_route, (WIDE_COUNT - 1) as u32);

    let narrow = build_feed("narrow", &[0, 1, 69_998, 69_999], 2);
    let narrow_loaded = LoadedShard::from_json_shard(&narrow).expect("load narrow shard");
    let orig = ["s69998".to_string()];
    let dest = ["s69999".to_string()];
    let wide_eval = evaluate_pair_from_shard(&loaded, &orig, &dest, None).expect("wide eval");
    let narrow_eval =
        evaluate_pair_from_shard(&narrow_loaded, &orig, &dest, None).expect("narrow eval");
    assert!(wide_eval.summary.weekday_h_eff.is_some());
    assert_eq!(wide_eval.summary, narrow_eval.summary);
}
