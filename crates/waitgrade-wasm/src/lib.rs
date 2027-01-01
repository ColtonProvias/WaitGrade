//! WebAssembly FFI boundary exposing `waitgrade_core` shard evaluation and multi-hop RAPTOR
//! to the Cloudflare Worker isolate.
//!
//! # Memory & Pointer Protocol
//! - Callers allocate UTF-8 JSON or Cap'n Proto request buffers via [`alloc`] and release them
//!   with [`dealloc`] immediately after the FFI call returns.
//! - Response JSON bytes or error strings are stored in a module-local buffer readable via
//!   [`result_ptr`] and [`result_len`] until the next FFI call on the same thread.
//! - Endpoints returning `i32` follow the convention: `> 0` indicates success with response bytes
//!   written to `RESULT_BUF` (or shard/graph loaded), `0` indicates no service / empty result
//!   (or void-like `set_station_importance` / `load_shard` completion), `-1` indicates an error
//!   whose UTF-8 message has been placed into `RESULT_BUF`, and `-2` (from `load_shard` /
//!   `load_transfer_graph`) indicates a schema-version mismatch whose exact error message has been
//!   placed into `RESULT_BUF`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::slice;

use serde::de::DeserializeOwned;
use serde::Serialize;
use waitgrade_core::raptor::{
    evaluate_multihop_trip_with_graphs as core_eval_multihop_with_graphs, MultihopEndpoint,
};
use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_trip_across_shards, HubShardEntry, TripShardEntry,
};
use waitgrade_core::shard_io::{
    LoadedShard, LoadedTransferGraph, ShardLoadError, SHARD_SCHEMA_VERSION,
};
use waitgrade_core::transfer_graph_io::TRANSFER_GRAPH_SCHEMA_VERSION;
mod line_report_ffi;
mod shard_cache;
mod wire_types;

use shard_cache::{LruShardCache, LruTransferGraphCache, GLOBAL_TRANSFER_GRAPH_KEY};
use waitgrade_core::{capnp_text::text_or_none, types::StationImportanceMeta};
use wire_types::{EvaluateMultihopTripRequest, RawOdRequest, StationHubRequest, TripRequest};

thread_local! {
    static SHARD_CACHE: RefCell<LruShardCache> = RefCell::new(LruShardCache::new());
    static RESULT_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static STATION_IMPORTANCE: RefCell<Option<HashMap<String, StationImportanceMeta>>> = const { RefCell::new(None) };
    static TRANSFER_GRAPH_CACHE: RefCell<LruTransferGraphCache> = RefCell::new(LruTransferGraphCache::new());
}

/// Error for a cache that is still borrowed when an export runs. Exports run one at a time
/// and release every borrow before returning, so this only happens after an earlier call
/// aborted (a trap skips Rust cleanup) while holding the borrow. `RESULT_BUF` keeps plain
/// borrows: it is only borrowed to swap in an already-allocated buffer, so nothing can abort
/// while it is held, and `set_error` needs it to report this error.
pub(crate) const CACHE_UNAVAILABLE: &str = "WASM cache unavailable after an earlier call aborted";

fn set_result(bytes: Vec<u8>) {
    RESULT_BUF.with(|buf| {
        *buf.borrow_mut() = bytes;
    });
}

fn set_error(msg: &str) -> i32 {
    set_result(msg.as_bytes().to_vec());
    -1
}

fn set_schema_mismatch_error(msg: &str) -> i32 {
    set_result(msg.as_bytes().to_vec());
    -2
}

unsafe fn slice_from_raw<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        &[]
    } else {
        slice::from_raw_parts(ptr, len)
    }
}

unsafe fn parse_json_request<T: DeserializeOwned>(
    ptr: *const u8,
    len: usize,
    label: &str,
) -> Result<T, i32> {
    let bytes = slice_from_raw(ptr, len);
    serde_json::from_slice(bytes).map_err(|e| set_error(&format!("invalid {label} JSON: {e}")))
}

fn write_optional_json_result<T: Serialize>(value: Option<T>, type_name: &str) -> i32 {
    match value {
        Some(snap) => match serde_json::to_vec(&snap) {
            Ok(json) => {
                set_result(json);
                1
            }
            Err(e) => set_error(&format!("failed to serialize {type_name}: {e}")),
        },
        None => {
            set_result(Vec::new());
            0
        }
    }
}

/// Allocates `len` zeroed bytes in linear memory for passing inputs into WASM exports.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::NonNull::<u8>::dangling().as_ptr();
    }
    let mut buf = vec![0u8; len];
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Frees a buffer previously allocated by [`alloc`] with matching `ptr` and `len`.
///
/// # Safety
/// `ptr` must have been returned by [`alloc`] with the exact byte length `len` (when `len > 0`
/// and `!ptr.is_null()`) and must not have been deallocated already.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

/// Returns a pointer to the current thread-local result/error byte buffer.
#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    RESULT_BUF.with(|buf| buf.borrow().as_ptr())
}

/// Returns the byte length of the current thread-local result/error buffer.
#[no_mangle]
pub extern "C" fn result_len() -> usize {
    RESULT_BUF.with(|buf| buf.borrow().len())
}

/// Returns the Cap'n Proto `FeedScheduleShard` schema version supported by this WASM module.
#[no_mangle]
pub extern "C" fn supported_shard_schema_version() -> u32 {
    SHARD_SCHEMA_VERSION as u32
}

/// Returns the Cap'n Proto `TransferGraph` schema version supported by this WASM module.
#[no_mangle]
pub extern "C" fn supported_transfer_graph_schema_version() -> u32 {
    TRANSFER_GRAPH_SCHEMA_VERSION as u32
}

/// Parses and stores a Cap'n Proto feed schedule shard into the LRU cache under `feed_id`.
///
/// Returns `0` on success, `-2` on schema-version mismatch, or `-1` if `feed_id` is invalid
/// UTF-8/empty or decoding fails.
///
/// # Safety
/// `feed_ptr..feed_ptr+feed_len` and `data_ptr..data_ptr+data_len` must be valid readable byte
/// slices (or null/`0` for empty slices) for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn load_shard(
    feed_ptr: *const u8,
    feed_len: usize,
    data_ptr: *const u8,
    data_len: usize,
) -> i32 {
    let feed_bytes = slice_from_raw(feed_ptr, feed_len);
    let Ok(feed_raw) = std::str::from_utf8(feed_bytes) else {
        return set_error("invalid UTF-8 in feedId");
    };
    let feed_id = feed_raw.trim().to_ascii_lowercase();
    if feed_id.is_empty() {
        return set_error("feedId must be non-empty");
    }
    let data = slice_from_raw(data_ptr, data_len);
    match LoadedShard::from_bytes(data) {
        Ok(shard) => SHARD_CACHE.with(|cache| match cache.try_borrow_mut() {
            Ok(mut cache) => {
                cache.insert(feed_id, shard);
                set_result(Vec::new());
                0
            }
            Err(_) => set_error(CACHE_UNAVAILABLE),
        }),
        Err(ShardLoadError::SchemaMismatch { found, .. }) => {
            set_schema_mismatch_error(&format!("unsupported shard schemaVersion {found}"))
        }
        Err(ShardLoadError::Invalid(err)) => set_error(&err),
    }
}

/// Returns `1` if `feed_id` is present in the shard LRU cache (promoting recency), else `0`.
///
/// # Safety
/// When `!feed_ptr.is_null()` and `feed_len > 0`, `feed_ptr..feed_ptr+feed_len` must point to a
/// valid readable byte range for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn has_shard(feed_ptr: *const u8, feed_len: usize) -> i32 {
    let feed_bytes = slice_from_raw(feed_ptr, feed_len);
    let Ok(feed_raw) = std::str::from_utf8(feed_bytes) else {
        return 0;
    };
    let feed_id = feed_raw.trim().to_ascii_lowercase();
    SHARD_CACHE.with(|cache| {
        cache
            .try_borrow_mut()
            .map_or(0, |mut cache| i32::from(cache.contains(&feed_id)))
    })
}

/// Clears all cached schedule shards, station importance metadata, transfer graphs, and result data.
#[no_mangle]
pub extern "C" fn clear_shards() {
    SHARD_CACHE.with(|cache| {
        if let Ok(mut cache) = cache.try_borrow_mut() {
            cache.clear();
        }
    });
    STATION_IMPORTANCE.with(|imp| {
        if let Ok(mut imp) = imp.try_borrow_mut() {
            *imp = None;
        }
    });
    TRANSFER_GRAPH_CACHE.with(|tg| {
        if let Ok(mut tg) = tg.try_borrow_mut() {
            tg.clear();
        }
    });
    set_result(Vec::new());
}

/// Sets the byte budget for the schedule shard LRU cache, immediately evicting oldest entries
/// until resident bytes fit within `max_bytes`, and returns the resulting cached byte total.
#[no_mangle]
pub extern "C" fn set_shard_cache_max_bytes(max_bytes: usize) -> usize {
    SHARD_CACHE.with(|cache| {
        cache
            .try_borrow_mut()
            .map_or(0, |mut cache| cache.set_max_bytes(max_bytes))
    })
}

/// Returns the current estimated RAM bytes accounted in the schedule shard LRU cache.
#[no_mangle]
pub extern "C" fn shard_cache_bytes() -> usize {
    SHARD_CACHE.with(|cache| cache.try_borrow().map_or(0, |cache| cache.total_bytes()))
}

/// Returns the current number of schedule shards resident in the LRU cache.
#[no_mangle]
pub extern "C" fn shard_cache_len() -> usize {
    SHARD_CACHE.with(|cache| cache.try_borrow().map_or(0, |cache| cache.len()))
}

/// Caches global `stationSlug -> StationImportanceMeta` weights for station hub destination ranking.
///
/// # Safety
/// When `!req_ptr.is_null()` and `req_len > 0`, `req_ptr..req_ptr+req_len` must be a valid
/// readable byte slice containing UTF-8 JSON for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn set_station_importance(req_ptr: *const u8, req_len: usize) -> i32 {
    let parsed: HashMap<String, StationImportanceMeta> =
        match parse_json_request(req_ptr, req_len, "station_importance") {
            Ok(v) => v,
            Err(code) => return code,
        };
    let stored = STATION_IMPORTANCE.with(|imp| {
        imp.try_borrow_mut()
            .map(|mut imp| *imp = Some(parsed))
            .is_ok()
    });
    if !stored {
        return set_error(CACHE_UNAVAILABLE);
    }
    set_result(Vec::new());
    0
}

/// Evaluates an O-D trip across pre-loaded feed shards matching `TripRequest` JSON.
///
/// Returns `1` (`TripSnapshot` written to `RESULT_BUF`), `0` (no scheduled service), or `-1`
/// (invalid request or missing shard in LRU cache).
///
/// # Safety
/// `req_ptr..req_ptr+req_len` (when non-empty) must point to valid readable bytes for this call.
#[no_mangle]
pub unsafe extern "C" fn evaluate_trip(req_ptr: *const u8, req_len: usize) -> i32 {
    let req: TripRequest = match parse_json_request(req_ptr, req_len, "evaluate_trip request") {
        Ok(v) => v,
        Err(code) => return code,
    };

    let feed_ids: Vec<String> = req
        .shard_entries
        .iter()
        .map(|e| e.feed_id.trim().to_ascii_lowercase())
        .collect();
    let feed_refs: Vec<&str> = feed_ids.iter().map(String::as_str).collect();

    SHARD_CACHE.with(|cache_cell| {
        let Ok(mut cache) = cache_cell.try_borrow_mut() else {
            return set_error(CACHE_UNAVAILABLE);
        };
        if !cache.touch_all(&feed_refs) {
            return set_error("missing shard in WASM cache");
        }
        let entries: Vec<TripShardEntry<'_>> = req
            .shard_entries
            .iter()
            .zip(feed_ids.iter())
            .filter_map(|(e, fid)| {
                cache.get_ref(fid).map(|shard| TripShardEntry {
                    shard,
                    orig_stop_ids: e.orig_stop_ids.clone(),
                    dest_stop_ids: e.dest_stop_ids.clone(),
                })
            })
            .collect();

        let snap = evaluate_trip_across_shards(
            req.origin_code.as_deref(),
            &req.origin_slug,
            &req.origin_name,
            req.dest_code.as_deref(),
            &req.dest_slug,
            &req.dest_name,
            &entries,
        );
        write_optional_json_result(snap, "TripSnapshot")
    })
}

/// Evaluates all reachable destinations and service lines departing a station hub across shards.
///
/// # Safety
/// `req_ptr..req_ptr+req_len` (when non-empty) must point to valid readable bytes for this call.
#[no_mangle]
pub unsafe extern "C" fn evaluate_station_hub(req_ptr: *const u8, req_len: usize) -> i32 {
    let req: StationHubRequest =
        match parse_json_request(req_ptr, req_len, "evaluate_station_hub request") {
            Ok(v) => v,
            Err(code) => return code,
        };

    let feed_ids: Vec<String> = req
        .shard_entries
        .iter()
        .map(|e| e.feed_id.trim().to_ascii_lowercase())
        .collect();
    let feed_refs: Vec<&str> = feed_ids.iter().map(String::as_str).collect();

    SHARD_CACHE.with(|cache_cell| {
        let Ok(mut cache) = cache_cell.try_borrow_mut() else {
            return set_error(CACHE_UNAVAILABLE);
        };
        if !cache.touch_all(&feed_refs) {
            return set_error("missing shard in WASM cache");
        }
        let entries: Vec<HubShardEntry<'_>> = req
            .shard_entries
            .iter()
            .zip(feed_ids.iter())
            .filter_map(|(e, fid)| {
                cache.get_ref(fid).map(|shard| HubShardEntry {
                    shard,
                    stop_ids: e.stop_ids.clone(),
                })
            })
            .collect();

        let snap = if req.station_importance.is_some() {
            Some(evaluate_station_hub_from_shards(
                req.code.as_deref(),
                &req.slug,
                &req.name,
                &req.location,
                req.city.as_deref(),
                req.city_slug.as_deref(),
                &entries,
                req.station_importance.as_ref(),
                req.max_destinations,
                req.transfer_upgrade_limit,
            ))
        } else {
            STATION_IMPORTANCE.with(|imp_cell| {
                let cached = imp_cell.try_borrow().ok()?;
                Some(evaluate_station_hub_from_shards(
                    req.code.as_deref(),
                    &req.slug,
                    &req.name,
                    &req.location,
                    req.city.as_deref(),
                    req.city_slug.as_deref(),
                    &entries,
                    cached.as_ref(),
                    req.max_destinations,
                    req.transfer_upgrade_limit,
                ))
            })
        };
        let Some(snap) = snap else {
            return set_error(CACHE_UNAVAILABLE);
        };

        write_optional_json_result(Some(snap), "StationHubSnapshot")
    })
}

/// Evaluates an O-D trip identified by raw GTFS stop IDs or stop slugs inside one cached feed.
///
/// # Safety
/// `req_ptr..req_ptr+req_len` (when non-empty) must point to valid readable bytes for this call.
#[no_mangle]
pub unsafe extern "C" fn evaluate_raw_od(req_ptr: *const u8, req_len: usize) -> i32 {
    let req: RawOdRequest = match parse_json_request(req_ptr, req_len, "evaluate_raw_od request") {
        Ok(v) => v,
        Err(code) => return code,
    };

    let feed_id = req.feed_id.trim().to_ascii_lowercase();
    let o_key = req.orig_raw.trim().to_ascii_lowercase();
    let d_key = req.dest_raw.trim().to_ascii_lowercase();

    SHARD_CACHE.with(|cache_cell| {
        let Ok(mut cache) = cache_cell.try_borrow_mut() else {
            return set_error(CACHE_UNAVAILABLE);
        };
        if !cache.contains(&feed_id) {
            return set_error("missing shard in WASM cache");
        }
        let Some(shard) = cache.get_ref(&feed_id) else {
            return set_error("missing shard in WASM cache");
        };

        let found = shard.with_view(|view| {
            let mut orig: Option<(String, String, String)> = None;
            let mut dest: Option<(String, String, String)> = None;
            for i in 0..view.num_stops() {
                let st = view.stop(i);
                let (Some(id), Some(slug), Some(name)) = (
                    text_or_none(st.get_id()),
                    text_or_none(st.get_slug()),
                    text_or_none(st.get_name()),
                ) else {
                    continue;
                };
                let code = text_or_none(st.get_code()).unwrap_or("");
                let matches = |key: &str| {
                    id.eq_ignore_ascii_case(key)
                        || slug == key
                        || (!code.is_empty() && code.eq_ignore_ascii_case(key))
                };
                if orig.is_none() && matches(&o_key) {
                    orig = Some((id.to_string(), slug.to_string(), name.to_string()));
                }
                if dest.is_none() && matches(&d_key) {
                    dest = Some((id.to_string(), slug.to_string(), name.to_string()));
                }
                if orig.is_some() && dest.is_some() {
                    break;
                }
            }
            (orig, dest)
        });

        let (Some((o_id, o_slug, o_name)), Some((d_id, d_slug, d_name))) = found else {
            return write_optional_json_result::<waitgrade_core::types::TripSnapshot>(
                None,
                "TripSnapshot",
            );
        };
        if o_id == d_id {
            return write_optional_json_result::<waitgrade_core::types::TripSnapshot>(
                None,
                "TripSnapshot",
            );
        }

        let entries = [TripShardEntry {
            shard,
            orig_stop_ids: vec![o_id],
            dest_stop_ids: vec![d_id],
        }];
        let snap =
            evaluate_trip_across_shards(None, &o_slug, &o_name, None, &d_slug, &d_name, &entries);
        write_optional_json_result(snap, "TripSnapshot")
    })
}

/// Evaluates a single service line report card from a cached schedule shard (`LineReportRequest`).
///
/// Returns `1` (`LineReportSnapshot` JSON in `RESULT_BUF`), `0` (unknown `lineSlug`), or `-1`
/// (invalid request JSON or `"missing shard in WASM cache"`).
///
/// # Safety
/// `req_ptr..req_ptr+req_len` (when non-empty) must point to valid readable bytes for this call.
#[no_mangle]
pub unsafe extern "C" fn evaluate_line_report(req_ptr: *const u8, req_len: usize) -> i32 {
    line_report_ffi::evaluate_line_report_bytes(slice_from_raw(req_ptr, req_len))
}

fn load_transfer_graph_under_key(region_key: String, bytes: &[u8]) -> i32 {
    match LoadedTransferGraph::from_bytes(bytes) {
        Ok(tg) => TRANSFER_GRAPH_CACHE.with(|cell| match cell.try_borrow_mut() {
            Ok(mut cache) => {
                cache.insert(region_key, tg, bytes.len());
                set_result(Vec::new());
                1
            }
            Err(_) => set_error(CACHE_UNAVAILABLE),
        }),
        Err(ShardLoadError::SchemaMismatch { found, .. }) => {
            set_schema_mismatch_error(&format!("unsupported transfer graph schemaVersion {found}"))
        }
        Err(ShardLoadError::Invalid(e)) => {
            set_error(&format!("failed to parse TransferGraph Cap'n Proto: {e}"))
        }
    }
}

/// Parses and caches a regional Cap'n Proto transfer graph into the transfer-graph LRU cache.
///
/// Returns `1` on success, `-2` on schema-version mismatch, or `-1` on invalid region key or
/// Cap'n Proto decode failure.
///
/// # Safety
/// `region_ptr..region_ptr+region_len` and `data_ptr..data_ptr+data_len` must be valid readable
/// byte slices (or null/`0` for empty slices) for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn load_transfer_graph_region(
    region_ptr: *const u8,
    region_len: usize,
    data_ptr: *const u8,
    data_len: usize,
) -> i32 {
    let region_bytes = slice_from_raw(region_ptr, region_len);
    let Ok(region_raw) = std::str::from_utf8(region_bytes) else {
        return set_error("invalid UTF-8 in transfer region");
    };
    let region_key = region_raw.trim().to_ascii_lowercase();
    if region_key.is_empty() {
        return set_error("transfer region must be non-empty");
    }
    let bytes = slice_from_raw(data_ptr, data_len);
    load_transfer_graph_under_key(region_key, bytes)
}

/// Returns `1` when `region` is resident in the transfer-graph LRU cache (promoting recency), else `0`.
///
/// # Safety
/// When `!region_ptr.is_null()` and `region_len > 0`, `region_ptr..region_ptr+region_len` must
/// point to a valid readable byte range for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn has_transfer_graph_region(
    region_ptr: *const u8,
    region_len: usize,
) -> i32 {
    let region_bytes = slice_from_raw(region_ptr, region_len);
    let Ok(region_raw) = std::str::from_utf8(region_bytes) else {
        return 0;
    };
    let region_key = region_raw.trim().to_ascii_lowercase();
    if region_key.is_empty() {
        return 0;
    }
    TRANSFER_GRAPH_CACHE.with(|cell| {
        cell.try_borrow_mut()
            .map_or(0, |mut cache| i32::from(cache.contains(&region_key)))
    })
}

/// Parses and caches the legacy global cross-feed Cap'n Proto transfer graph (`__global__`).
///
/// Returns `1` on success, `-2` on schema-version mismatch, or `-1` on Cap'n Proto decode failure.
///
/// # Safety
/// When `!data_ptr.is_null()` and `data_len > 0`, `data_ptr..data_ptr+data_len` must be a valid
/// readable byte slice containing encoded Cap'n Proto data for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn load_transfer_graph(data_ptr: *const u8, data_len: usize) -> i32 {
    let bytes = slice_from_raw(data_ptr, data_len);
    load_transfer_graph_under_key(GLOBAL_TRANSFER_GRAPH_KEY.to_string(), bytes)
}

/// Returns `1` when the legacy global transfer graph (`__global__`) is resident, else `0`.
#[no_mangle]
pub extern "C" fn has_transfer_graph() -> i32 {
    TRANSFER_GRAPH_CACHE.with(|cell| {
        cell.try_borrow_mut().map_or(0, |mut cache| {
            i32::from(cache.contains(GLOBAL_TRANSFER_GRAPH_KEY))
        })
    })
}

/// Runs cross-feed multi-hop RAPTOR routing across cached shards and cached transfer graph(s).
///
/// Returns `1` (JSON written to `RESULT_BUF`), `0` (unreachable pair), or `-1` on invalid JSON,
/// missing feed shard, or missing requested transfer region in cache.
///
/// # Safety
/// When `!req_ptr.is_null()` and `req_len > 0`, `req_ptr..req_ptr+req_len` must be a valid
/// readable UTF-8 byte slice for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn evaluate_multihop_trip(req_ptr: *const u8, req_len: usize) -> i32 {
    let req: EvaluateMultihopTripRequest =
        match parse_json_request(req_ptr, req_len, "evaluate_multihop_trip") {
            Ok(r) => r,
            Err(code) => return code,
        };

    let orig_fs: Vec<(String, Vec<String>)> = req
        .origin_feed_stops
        .into_iter()
        .map(|item| (item.feed_id.trim().to_ascii_lowercase(), item.stop_ids))
        .collect();
    let dest_fs: Vec<(String, Vec<String>)> = req
        .dest_feed_stops
        .into_iter()
        .map(|item| (item.feed_id.trim().to_ascii_lowercase(), item.stop_ids))
        .collect();
    let norm_feed_ids: Vec<String> = req
        .feed_ids
        .iter()
        .map(|fid| fid.trim().to_ascii_lowercase())
        .collect();
    let feed_refs: Vec<&str> = norm_feed_ids.iter().map(String::as_str).collect();
    let requested_regions: Option<Vec<String>> = req.transfer_regions.map(|regions| {
        let mut out: Vec<String> = regions
            .into_iter()
            .map(|r| r.trim().to_ascii_lowercase())
            .filter(|r| !r.is_empty())
            .collect();
        out.sort();
        out.dedup();
        out
    });

    let snapshot_res = SHARD_CACHE.with(|cache_cell| {
        let Ok(mut cache) = cache_cell.try_borrow_mut() else {
            return Err(CACHE_UNAVAILABLE.to_string());
        };
        if !cache.touch_all(&feed_refs) {
            let missing = norm_feed_ids
                .iter()
                .find(|fid| cache.get_ref(fid).is_none())
                .cloned()
                .unwrap_or_default();
            return Err(format!("feed shard '{missing}' not loaded in WASM cache"));
        }
        let mut shard_refs = HashMap::with_capacity(norm_feed_ids.len());
        for fid in &norm_feed_ids {
            let Some(sh) = cache.get_ref(fid) else {
                return Err(format!("feed shard '{fid}' not loaded in WASM cache"));
            };
            shard_refs.insert(fid.clone(), sh);
        }
        TRANSFER_GRAPH_CACHE.with(|tg_cell| {
            let Ok(mut tg_cache) = tg_cell.try_borrow_mut() else {
                return Err(CACHE_UNAVAILABLE.to_string());
            };
            let graph_refs: Vec<&LoadedTransferGraph> = match &requested_regions {
                Some(regions) => {
                    let region_refs: Vec<&str> = regions.iter().map(String::as_str).collect();
                    if !tg_cache.touch_all(&region_refs) {
                        let missing = regions
                            .iter()
                            .find(|r| tg_cache.get_ref(r).is_none())
                            .cloned()
                            .unwrap_or_default();
                        return Err(format!(
                            "transfer graph region '{missing}' not loaded in WASM cache"
                        ));
                    }
                    regions.iter().filter_map(|r| tg_cache.get_ref(r)).collect()
                }
                None => {
                    if tg_cache.contains(GLOBAL_TRANSFER_GRAPH_KEY) {
                        tg_cache
                            .get_ref(GLOBAL_TRANSFER_GRAPH_KEY)
                            .into_iter()
                            .collect()
                    } else {
                        let keys = tg_cache.keys_sorted();
                        let key_refs: Vec<&str> = keys.iter().map(String::as_str).collect();
                        let _ = tg_cache.touch_all(&key_refs);
                        keys.iter().filter_map(|k| tg_cache.get_ref(k)).collect()
                    }
                }
            };
            Ok(core_eval_multihop_with_graphs(
                &MultihopEndpoint {
                    code: req.origin_code.as_deref(),
                    slug: &req.origin_slug,
                    name: &req.origin_name,
                    feed_stops: &orig_fs,
                },
                &MultihopEndpoint {
                    code: req.dest_code.as_deref(),
                    slug: &req.dest_slug,
                    name: &req.dest_name,
                    feed_stops: &dest_fs,
                },
                &shard_refs,
                &graph_refs,
                false,
            ))
        })
    });

    match snapshot_res {
        Ok(maybe_snapshot) => write_optional_json_result(maybe_snapshot, "TripSnapshot"),
        Err(err) => set_error(&err),
    }
}

#[cfg(test)]
mod alloc_gate_tests;
#[cfg(test)]
mod busy_cache_tests;
#[cfg(test)]
mod schema_gate_tests;
