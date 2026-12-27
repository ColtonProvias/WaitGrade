//! Unit tests for `waitgrade-wasm` LRU shard cache eviction and schema-version gating.

use super::*;
use waitgrade_core::types::{
    CompactTripTuple, DefaultServiceClass, FeedRouteRecord, FeedScheduleShard, FeedStopRecord,
    ModeCode, ServiceDates,
};

pub(super) fn make_synthetic_shard(feed_id: &str, extra_stops: usize) -> LoadedShard {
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
        transfers: Vec::new(),
    };
    LoadedShard::from_json_shard(&shard).expect("build synthetic LoadedShard")
}

#[test]
fn lru_shard_cache_evicts_oldest_when_byte_budget_exceeded() {
    assert_eq!(shard_cache::MAX_SHARD_CACHE_BYTES, 48 * 1024 * 1024);
    assert_eq!(
        shard_cache::MAX_TRANSFER_GRAPH_CACHE_BYTES,
        16 * 1024 * 1024
    );

    let a = make_synthetic_shard("feed-a", 10);
    let b = make_synthetic_shard("feed-b", 10);
    let c = make_synthetic_shard("feed-c", 10);
    let single_ram = a.estimated_ram_bytes();
    assert!(single_ram >= a.byte_len());

    let budget = single_ram * 2 + 128;
    let mut cache = LruShardCache::with_max_bytes(budget);
    cache.insert("feed-a".to_string(), a);
    cache.insert("feed-b".to_string(), b);
    assert_eq!(cache.len(), 2);
    assert_eq!(cache.total_bytes(), single_ram * 2);
    assert!(cache.total_bytes() <= budget);

    // Promote feed-a to MRU so feed-b becomes LRU
    assert!(cache.contains("feed-a"));

    cache.insert("feed-c".to_string(), c);
    assert_eq!(cache.len(), 2);
    assert!(cache.total_bytes() <= budget);
    assert!(cache.get_ref("feed-a").is_some());
    assert!(cache.get_ref("feed-c").is_some());
    assert!(
        cache.get_ref("feed-b").is_none(),
        "LRU entry feed-b must be evicted when inserting feed-c exceeds byte budget"
    );

    // Exact byte accounting on key replacement
    let a2 = make_synthetic_shard("feed-a", 120);
    let a2_ram = a2.estimated_ram_bytes();
    let big_budget = single_ram + a2_ram + 128;
    let mut cache2 = LruShardCache::with_max_bytes(big_budget);
    cache2.insert("feed-a".to_string(), make_synthetic_shard("feed-a", 10));
    cache2.insert("feed-c".to_string(), make_synthetic_shard("feed-c", 10));
    cache2.insert("feed-a".to_string(), a2);
    assert_eq!(cache2.total_bytes(), single_ram + a2_ram);
    assert!(cache2.get_ref("feed-a").is_some());
    assert!(cache2.get_ref("feed-c").is_some());

    // Dynamic shrinking via set_max_bytes evicts oldest (feed-c) immediately
    let after_shrink = cache2.set_max_bytes(a2_ram + 16);
    assert_eq!(after_shrink, a2_ram);
    assert_eq!(cache2.len(), 1);
    assert!(cache2.get_ref("feed-a").is_some());
    assert!(cache2.get_ref("feed-c").is_none());

    cache2.clear();
    assert_eq!(cache2.total_bytes(), 0);
    assert_eq!(cache2.len(), 0);
}

#[test]
fn lru_shard_cache_keeps_a_single_oversized_entry_after_evicting_the_rest() {
    let a = make_synthetic_shard("feed-a", 10);
    let b = make_synthetic_shard("feed-b", 10);
    let small_ram = a.estimated_ram_bytes();
    let big = make_synthetic_shard("feed-big", 400);
    let big_ram = big.estimated_ram_bytes();

    // Room for both small shards, but less than the one big shard on its own.
    let budget = small_ram * 2 + 128;
    assert!(
        big_ram > budget,
        "feed-big must be larger than the whole budget"
    );
    let mut cache = LruShardCache::with_max_bytes(budget);
    cache.insert("feed-a".to_string(), a);
    cache.insert("feed-b".to_string(), b);
    assert_eq!(cache.len(), 2);

    cache.insert("feed-big".to_string(), big);
    assert_eq!(cache.len(), 1, "every earlier entry must be evicted");
    assert!(cache.get_ref("feed-a").is_none());
    assert!(cache.get_ref("feed-b").is_none());
    assert!(
        cache.get_ref("feed-big").is_some(),
        "an entry larger than max_bytes must still be kept"
    );
    assert_eq!(cache.total_bytes(), big_ram);
    assert!(cache.total_bytes() > budget);
}

#[test]
fn lru_transfer_graph_cache_evicts_lru_and_promotes_on_contains() {
    let make_graph = |n_edges: usize| -> (LoadedTransferGraph, usize) {
        let edges = (0..n_edges)
            .map(|i| waitgrade_core::types::TransferEdgeRecord {
                from_feed: "f1".to_string(),
                from_stop_id: format!("S{i}"),
                to_feed: "f2".to_string(),
                to_stop_id: format!("T{i}"),
                walk_min: 3,
                kind: waitgrade_core::types::TransferKind::SameComplex,
                label: None,
                transfer_type: 2,
                guaranteed: false,
            })
            .collect();
        let bytes = waitgrade_core::transfer_graph_io::write_transfer_graph_capnp(
            &waitgrade_core::types::TransferGraphFile {
                schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
                edges,
            },
        )
        .expect("encode transfer graph");
        let len = bytes.len();
        (
            LoadedTransferGraph::from_bytes(&bytes).expect("decode"),
            len,
        )
    };

    let (g1, len1) = make_graph(4);
    let (g2, len2) = make_graph(4);
    let (g3, len3) = make_graph(4);
    let one_ram = shard_cache::estimate_transfer_graph_ram_bytes(&g1, len1);

    let mut tg_cache = LruTransferGraphCache::with_max_bytes(one_ram * 2 + 64);
    tg_cache.insert("bay-area".to_string(), g1, len1);
    tg_cache.insert("chicago".to_string(), g2, len2);
    assert_eq!(tg_cache.len(), 2);
    assert_eq!(tg_cache.total_bytes(), one_ram * 2);

    assert!(tg_cache.contains("bay-area"));
    tg_cache.insert("nyc".to_string(), g3, len3);
    assert_eq!(tg_cache.len(), 2);
    assert!(tg_cache.get_ref("bay-area").is_some());
    assert!(tg_cache.get_ref("nyc").is_some());
    assert!(tg_cache.get_ref("chicago").is_none());

    let shrunk = tg_cache.set_max_bytes(one_ram + 16);
    assert_eq!(shrunk, one_ram);
    assert_eq!(tg_cache.len(), 1);
    assert!(tg_cache.get_ref("nyc").is_some());
    assert!(tg_cache.get_ref("bay-area").is_none());
}

#[test]
fn ffi_shard_cache_budget_and_regional_transfer_exports_work() {
    clear_shards();
    set_shard_cache_max_bytes(shard_cache::MAX_SHARD_CACHE_BYTES);
    assert_eq!(shard_cache_len(), 0);
    assert_eq!(shard_cache_bytes(), 0);

    let s1 = make_synthetic_shard("feed-1", 5);
    let s2 = make_synthetic_shard("feed-2", 5);
    let ram1 = s1.estimated_ram_bytes();
    let raw1 =
        waitgrade_core::shard_io::write_shard_capnp(&s1.to_owned_shard().expect("s1")).expect("w1");
    let raw2 =
        waitgrade_core::shard_io::write_shard_capnp(&s2.to_owned_shard().expect("s2")).expect("w2");

    let rc1 = unsafe { load_shard(b"feed-1".as_ptr(), 6, raw1.as_ptr(), raw1.len()) };
    let rc2 = unsafe { load_shard(b"feed-2".as_ptr(), 6, raw2.as_ptr(), raw2.len()) };
    assert_eq!(rc1, 0);
    assert_eq!(rc2, 0);
    assert_eq!(shard_cache_len(), 2);
    assert_eq!(shard_cache_bytes(), ram1 * 2);

    // Promote feed-1 then shrink to hold only one shard -> feed-2 evicted
    assert_eq!(unsafe { has_shard(b"feed-1".as_ptr(), 6) }, 1);
    let after = set_shard_cache_max_bytes(ram1 + 16);
    assert_eq!(after, ram1);
    assert_eq!(shard_cache_len(), 1);
    assert_eq!(unsafe { has_shard(b"feed-1".as_ptr(), 6) }, 1);
    assert_eq!(unsafe { has_shard(b"feed-2".as_ptr(), 6) }, 0);

    // Regional transfer graph load/check & schema mismatch (-2)
    let tg_raw = waitgrade_core::transfer_graph_io::write_transfer_graph_capnp(
        &waitgrade_core::types::TransferGraphFile {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edges: Vec::new(),
        },
    )
    .expect("encode tg");
    assert_eq!(
        unsafe { has_transfer_graph_region(b"bay-area".as_ptr(), 8) },
        0
    );
    assert_eq!(
        unsafe {
            load_transfer_graph_region(b"bay-area".as_ptr(), 8, tg_raw.as_ptr(), tg_raw.len())
        },
        1
    );
    assert_eq!(
        unsafe { has_transfer_graph_region(b"bay-area".as_ptr(), 8) },
        1
    );
    assert_eq!(has_transfer_graph(), 0);

    let bad_tg = patch_root_schema_version(
        tg_raw,
        TRANSFER_GRAPH_SCHEMA_VERSION,
        TRANSFER_GRAPH_SCHEMA_VERSION + 1,
    );
    assert_eq!(
        unsafe { load_transfer_graph_region(b"nyc".as_ptr(), 3, bad_tg.as_ptr(), bad_tg.len()) },
        -2
    );

    clear_shards();
    set_shard_cache_max_bytes(shard_cache::MAX_SHARD_CACHE_BYTES);
    assert_eq!(
        unsafe { has_transfer_graph_region(b"bay-area".as_ptr(), 8) },
        0
    );
}

pub(super) fn read_result_string() -> String {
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

pub(super) fn patch_root_schema_version(
    mut bytes: Vec<u8>,
    expected: u16,
    new_version: u16,
) -> Vec<u8> {
    let seg_count = u32::from_le_bytes(bytes[0..4].try_into().expect("seg count")) as usize + 1;
    let seg_table_bytes = (4 + seg_count * 4).div_ceil(8) * 8;
    let mut seg_starts = Vec::with_capacity(seg_count);
    let mut cursor = seg_table_bytes;
    for i in 0..seg_count {
        seg_starts.push(cursor);
        let sz_off = 4 + i * 4;
        let words = u32::from_le_bytes(bytes[sz_off..sz_off + 4].try_into().expect("seg len"));
        cursor += words as usize * 8;
    }
    let root_off = seg_starts[0];
    let lo = u32::from_le_bytes(
        bytes[root_off..root_off + 4]
            .try_into()
            .expect("root ptr lo"),
    );
    let data_start = match lo & 3 {
        0 => {
            let offset_words = (lo as i32 >> 2) as isize;
            (root_off as isize + 8 + offset_words * 8) as usize
        }
        // Single-hop far pointer (tag 2): multi-segment payloads (>= 256 KiB) place the root
        // struct outside segment 0 and redirect via a landing-pad pointer.
        2 => {
            let target_seg = u32::from_le_bytes(
                bytes[root_off + 4..root_off + 8]
                    .try_into()
                    .expect("far seg"),
            ) as usize;
            let target_word = (lo >> 3) as usize;
            let landing = seg_starts[target_seg] + target_word * 8;
            let lp_lo = u32::from_le_bytes(bytes[landing..landing + 4].try_into().expect("lp lo"));
            assert_eq!(lp_lo & 3, 0, "expected struct pointer at far landing pad");
            let offset_words = (lp_lo as i32 >> 2) as isize;
            (landing as isize + 8 + offset_words * 8) as usize
        }
        other => panic!("unexpected root pointer tag {other}"),
    };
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
