//! Unit tests for `waitgrade-wasm` LRU shard cache eviction and schema-version gating.

use super::*;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

fn make_synthetic_shard(feed_id: &str, extra_stops: usize) -> LoadedShard {
    let mut stops = Vec::with_capacity(2 + extra_stops);
    stops.push(FeedStopRecord {
        id: "S0".to_string(),
        code: Some("USAAA-S0".to_string()),
        slug: "usaaa-s0".to_string(),
        name: "Origin".to_string(),
        lat: 37.77,
        lon: -122.41,
        tz_offset_min: None,
    });
    stops.push(FeedStopRecord {
        id: "S1".to_string(),
        code: Some("USAAA-S1".to_string()),
        slug: "usaaa-s1".to_string(),
        name: "Dest".to_string(),
        lat: 37.78,
        lon: -122.40,
        tz_offset_min: None,
    });
    for i in 0..extra_stops {
        stops.push(FeedStopRecord {
            id: format!("SX_{i}"),
            code: None,
            slug: format!("usaaa-sx-{i}"),
            name: format!("Extra Stop {i}"),
            lat: 37.78 + (i as f64) * 0.001,
            lon: -122.40,
            tz_offset_min: None,
        });
    }
    let shard = FeedScheduleShard {
        feed_id: feed_id.to_string(),
        name: format!("Feed {feed_id}"),
        default_mode: ModeCode::Rail,
        allow_transfers: true,
        tz_offset_min: -480,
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
        stops,
        routes: vec![FeedRouteRecord {
            id: "R1".to_string(),
            short_name: "R1".to_string(),
            long_name: "Route 1".to_string(),
            mode: ModeCode::Rail,
            tier_slug: None,
            tier_name: None,
            tier_tagline: None,
            service_key: None,
            display_short_name: None,
            display_long_name: None,
            color: None,
            text_color: None,
            sort_rank: None,
        }],
        patterns: vec![vec![0, 1]],
        pattern_flags: None,
        offsets: vec![vec![0.0, 10.0]],
        weekday: vec![CompactTripTuple {
            route_idx: 0,
            pattern_idx: 0,
            dep_off_idx: 0,
            t0: 480.0,
            arr_off_idx: None,
        }],
        saturday: Vec::new(),
        sunday: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).expect("build synthetic LoadedShard")
}

#[test]
fn lru_shard_cache_evicts_oldest_when_byte_budget_exceeded() {
    assert_eq!(MAX_CACHED_BYTES, 48 * 1024 * 1024);

    let a = make_synthetic_shard("feed-a", 10);
    let b = make_synthetic_shard("feed-b", 10);
    let c = make_synthetic_shard("feed-c", 10);
    let single_ram = a.estimated_ram_bytes();
    assert!(single_ram >= a.byte_len());

    let budget = single_ram * 2 + 128;
    let mut cache = LruShardCache::with_max_bytes(budget);
    cache.insert("feed-a".to_string(), a);
    cache.insert("feed-b".to_string(), b);
    assert_eq!(cache.entries.len(), 2);
    assert!(cache.total_bytes <= budget);

    assert!(cache.contains("feed-a"));

    cache.insert("feed-c".to_string(), c);
    assert!(cache.total_bytes <= budget);
    assert!(cache.get_ref("feed-a").is_some());
    assert!(cache.get_ref("feed-c").is_some());
    assert!(
        cache.get_ref("feed-b").is_none(),
        "LRU entry feed-b must be evicted when inserting feed-c exceeds byte budget"
    );

    let a2 = make_synthetic_shard("feed-a", 120);
    let a2_ram = a2.estimated_ram_bytes();
    let big_budget = single_ram + a2_ram + 128;
    let mut cache2 = LruShardCache::with_max_bytes(big_budget);
    cache2.insert("feed-a".to_string(), make_synthetic_shard("feed-a", 10));
    cache2.insert("feed-c".to_string(), make_synthetic_shard("feed-c", 10));
    cache2.insert("feed-a".to_string(), a2);
    assert_eq!(cache2.total_bytes, single_ram + a2_ram);
    assert!(cache2.get_ref("feed-a").is_some());
    assert!(cache2.get_ref("feed-c").is_some());

    cache2.clear();
    assert_eq!(cache2.total_bytes, 0);
    assert!(cache2.entries.is_empty());
}

fn read_result_string() -> String {
    unsafe {
        let ptr = result_ptr();
        let len = result_len();
        let bytes = slice_from_raw(ptr, len);
        std::str::from_utf8(bytes).expect("utf8 result").to_string()
    }
}

#[test]
fn supported_schema_version_exports_match_core_constants() {
    assert_eq!(
        supported_shard_schema_version(),
        SHARD_SCHEMA_VERSION as u32
    );
    assert_eq!(
        supported_transfer_graph_schema_version(),
        TRANSFER_GRAPH_SCHEMA_VERSION as u32
    );
}

fn patch_root_schema_version(mut bytes: Vec<u8>, expected: u16, new_version: u16) -> Vec<u8> {
    let ptr = u32::from_le_bytes(bytes[8..12].try_into().expect("root ptr lo"));
    assert_eq!(ptr & 3, 0, "expected struct pointer");
    let offset_words = (ptr as i32 >> 2) as isize;
    let data_start = (16isize + offset_words * 8) as usize;
    let current = u16::from_le_bytes(bytes[data_start..data_start + 2].try_into().expect("ver"));
    assert_eq!(current, expected, "unexpected baseline schemaVersion");
    bytes[data_start..data_start + 2].copy_from_slice(&new_version.to_le_bytes());
    bytes
}

#[test]
fn load_shard_returns_minus_two_on_schema_mismatch() {
    let shard = make_synthetic_shard("caltrain", 0);
    let raw = waitgrade_core::shard_io::write_shard_capnp(&shard.to_owned_shard().expect("shard"))
        .expect("encode shard");
    let patched = patch_root_schema_version(raw, SHARD_SCHEMA_VERSION, SHARD_SCHEMA_VERSION + 1);
    let feed_id = b"caltrain";
    let rc = unsafe {
        load_shard(
            feed_id.as_ptr(),
            feed_id.len(),
            patched.as_ptr(),
            patched.len(),
        )
    };
    assert_eq!(rc, -2);
    assert_eq!(
        read_result_string(),
        format!(
            "unsupported shard schemaVersion {}",
            SHARD_SCHEMA_VERSION + 1
        )
    );
}

#[test]
fn load_transfer_graph_returns_minus_two_on_schema_mismatch() {
    let raw = waitgrade_core::transfer_graph_io::write_transfer_graph_capnp(
        &waitgrade_core::types::TransferGraphFile {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edges: Vec::new(),
        },
    )
    .expect("encode transfer graph");
    let patched = patch_root_schema_version(
        raw,
        TRANSFER_GRAPH_SCHEMA_VERSION,
        TRANSFER_GRAPH_SCHEMA_VERSION + 1,
    );
    let rc = unsafe { load_transfer_graph(patched.as_ptr(), patched.len()) };
    assert_eq!(rc, -2);
    assert_eq!(
        read_result_string(),
        format!(
            "unsupported transfer graph schemaVersion {}",
            TRANSFER_GRAPH_SCHEMA_VERSION + 1
        )
    );
}
