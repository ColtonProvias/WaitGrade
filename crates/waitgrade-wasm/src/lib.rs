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
//!   (or void-like `set_station_importance` / `load_shard` completion), and `-1` indicates an error
//!   whose UTF-8 message has been placed into `RESULT_BUF`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::slice;

use serde::de::DeserializeOwned;
use serde::Serialize;
use waitgrade_core::raptor::{evaluate_multihop_trip as core_eval_multihop, MultihopEndpoint};
use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_trip_across_shards, HubShardEntry, TripShardEntry,
};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph};
use waitgrade_core::types::StationImportanceMeta;

const MAX_CACHED_BYTES: usize = 48 * 1024 * 1024;

struct CachedShardEntry {
    feed_id: String,
    shard: LoadedShard,
    ram_bytes: usize,
}

struct LruShardCache {
    entries: Vec<CachedShardEntry>,
    total_bytes: usize,
    max_bytes: usize,
}

impl LruShardCache {
    const fn new() -> Self {
        Self::with_max_bytes(MAX_CACHED_BYTES)
    }

    const fn with_max_bytes(max_bytes: usize) -> Self {
        Self {
            entries: Vec::new(),
            total_bytes: 0,
            max_bytes,
        }
    }

    fn contains(&mut self, feed_id: &str) -> bool {
        if let Some(pos) = self.entries.iter().position(|e| e.feed_id == feed_id) {
            let item = self.entries.remove(pos);
            self.entries.push(item);
            true
        } else {
            false
        }
    }

    fn insert(&mut self, feed_id: String, shard: LoadedShard) {
        if let Some(pos) = self.entries.iter().position(|e| e.feed_id == feed_id) {
            let old = self.entries.remove(pos);
            self.total_bytes = self.total_bytes.saturating_sub(old.ram_bytes);
        }
        let ram_bytes = shard.estimated_ram_bytes();
        while !self.entries.is_empty()
            && self.total_bytes.saturating_add(ram_bytes) > self.max_bytes
        {
            let evicted = self.entries.remove(0);
            self.total_bytes = self.total_bytes.saturating_sub(evicted.ram_bytes);
        }
        self.total_bytes = self.total_bytes.saturating_add(ram_bytes);
        self.entries.push(CachedShardEntry {
            feed_id,
            shard,
            ram_bytes,
        });
    }

    fn touch_all(&mut self, feed_ids: &[&str]) -> bool {
        for &fid in feed_ids {
            if !self.contains(fid) {
                return false;
            }
        }
        true
    }

    fn get_ref(&self, feed_id: &str) -> Option<&LoadedShard> {
        self.entries
            .iter()
            .find(|e| e.feed_id == feed_id)
            .map(|e| &e.shard)
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.total_bytes = 0;
    }
}

thread_local! {
    static SHARD_CACHE: RefCell<LruShardCache> = const { RefCell::new(LruShardCache::new()) };
    static RESULT_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static STATION_IMPORTANCE: RefCell<Option<HashMap<String, StationImportanceMeta>>> = const { RefCell::new(None) };
    static TRANSFER_GRAPH: RefCell<Option<LoadedTransferGraph>> = const { RefCell::new(None) };
}

fn set_result(bytes: Vec<u8>) {
    RESULT_BUF.with(|buf| {
        *buf.borrow_mut() = bytes;
    });
}

fn set_error(msg: &str) -> i32 {
    set_result(msg.as_bytes().to_vec());
    -1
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

/// Parses and stores a Cap'n Proto feed schedule shard into the LRU cache under `feed_id`.
///
/// Returns `0` on success or `-1` if `feed_id` is invalid UTF-8/empty or decoding fails.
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
        Ok(shard) => {
            SHARD_CACHE.with(|cache| {
                cache.borrow_mut().insert(feed_id, shard);
            });
            set_result(Vec::new());
            0
        }
        Err(err) => set_error(&err),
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
    SHARD_CACHE.with(|cache| i32::from(cache.borrow_mut().contains(&feed_id)))
}

/// Clears all cached schedule shards, station importance metadata, transfer graph, and result data.
#[no_mangle]
pub extern "C" fn clear_shards() {
    SHARD_CACHE.with(|cache| cache.borrow_mut().clear());
    STATION_IMPORTANCE.with(|imp| *imp.borrow_mut() = None);
    TRANSFER_GRAPH.with(|tg| *tg.borrow_mut() = None);
    set_result(Vec::new());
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
    STATION_IMPORTANCE.with(|imp| *imp.borrow_mut() = Some(parsed));
    set_result(Vec::new());
    0
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TripRequestEntry {
    feed_id: String,
    orig_stop_ids: Vec<String>,
    dest_stop_ids: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TripRequest {
    origin_code: Option<String>,
    origin_slug: String,
    origin_name: String,
    dest_code: Option<String>,
    dest_slug: String,
    dest_name: String,
    shard_entries: Vec<TripRequestEntry>,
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
        let mut cache = cache_cell.borrow_mut();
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct HubRequestEntry {
    feed_id: String,
    stop_ids: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct StationHubRequest {
    code: Option<String>,
    slug: String,
    name: String,
    location: String,
    city: Option<String>,
    city_slug: Option<String>,
    shard_entries: Vec<HubRequestEntry>,
    station_importance: Option<HashMap<String, StationImportanceMeta>>,
    max_destinations: Option<usize>,
    transfer_upgrade_limit: Option<usize>,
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
        let mut cache = cache_cell.borrow_mut();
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
            evaluate_station_hub_from_shards(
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
            )
        } else {
            STATION_IMPORTANCE.with(|imp_cell| {
                let cached = imp_cell.borrow();
                evaluate_station_hub_from_shards(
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
                )
            })
        };

        write_optional_json_result(Some(snap), "StationHubSnapshot")
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOdRequest {
    feed_id: String,
    orig_raw: String,
    dest_raw: String,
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
        let mut cache = cache_cell.borrow_mut();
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
                let id = st.get_id().unwrap().to_str().unwrap();
                let code = st
                    .get_code()
                    .ok()
                    .and_then(|c| c.to_str().ok())
                    .unwrap_or("");
                let slug = st.get_slug().unwrap().to_str().unwrap();
                let name = st.get_name().unwrap().to_str().unwrap();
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

/// Parses and caches the cross-feed Cap'n Proto transfer graph for multi-hop RAPTOR evaluation.
///
/// Returns `1` on success or `-1` on Cap'n Proto decode failure.
///
/// # Safety
/// When `!data_ptr.is_null()` and `data_len > 0`, `data_ptr..data_ptr+data_len` must be a valid
/// readable byte slice containing encoded Cap'n Proto data for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn load_transfer_graph(data_ptr: *const u8, data_len: usize) -> i32 {
    let bytes = slice_from_raw(data_ptr, data_len);
    match LoadedTransferGraph::from_bytes(bytes) {
        Ok(tg) => {
            TRANSFER_GRAPH.with(|cell| {
                *cell.borrow_mut() = Some(tg);
            });
            set_result(Vec::new());
            1
        }
        Err(e) => set_error(&format!("failed to parse TransferGraph Cap'n Proto: {e}")),
    }
}

/// Returns `1` when a parsed transfer graph is loaded in thread-local WASM state, else `0`.
#[no_mangle]
pub extern "C" fn has_transfer_graph() -> i32 {
    TRANSFER_GRAPH.with(|cell| i32::from(cell.borrow().is_some()))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct MultihopFeedStopInput {
    feed_id: String,
    stop_ids: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct EvaluateMultihopTripRequest {
    origin_code: Option<String>,
    origin_slug: String,
    origin_name: String,
    origin_feed_stops: Vec<MultihopFeedStopInput>,
    dest_code: Option<String>,
    dest_slug: String,
    dest_name: String,
    dest_feed_stops: Vec<MultihopFeedStopInput>,
    feed_ids: Vec<String>,
}

/// Runs cross-feed multi-hop RAPTOR routing across cached shards and the cached transfer graph.
///
/// Returns `1` (JSON written to `RESULT_BUF`), `0` (unreachable pair), or `-1` on invalid JSON or
/// missing feed shard in `SHARD_CACHE`.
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

    let snapshot_res = SHARD_CACHE.with(|cache_cell| {
        let mut cache = cache_cell.borrow_mut();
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
        TRANSFER_GRAPH.with(|tg_cell| {
            let tg_ref = tg_cell.borrow();
            let empty_fallback;
            let tg = match tg_ref.as_ref() {
                Some(loaded) => loaded,
                None => {
                    empty_fallback = LoadedTransferGraph::empty();
                    &empty_fallback
                }
            };
            Ok(core_eval_multihop(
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
                tg,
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
mod tests {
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

        // Touch feed-a so feed-b becomes the LRU entry.
        assert!(cache.contains("feed-a"));

        cache.insert("feed-c".to_string(), c);
        assert!(cache.total_bytes <= budget);
        assert!(cache.get_ref("feed-a").is_some());
        assert!(cache.get_ref("feed-c").is_some());
        assert!(
            cache.get_ref("feed-b").is_none(),
            "LRU entry feed-b must be evicted when inserting feed-c exceeds byte budget"
        );

        // Replacing an existing entry updates total_bytes without double-counting.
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
}
