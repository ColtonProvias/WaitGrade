use std::cell::RefCell;
use std::collections::HashMap;
use std::slice;

use serde::Deserialize;
use waitgrade_core::shard_eval::{
    evaluate_station_hub_from_shards, evaluate_trip_across_shards, HubShardEntry, TripShardEntry,
};
use waitgrade_core::raptor::{evaluate_multihop_trip as core_eval_multihop, MultihopEndpoint};
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph};
use waitgrade_core::types::StationImportanceMeta;

const MAX_CACHED_SHARDS: usize = 16;

struct LruShardCache {
    entries: Vec<(String, LoadedShard)>,
}

impl LruShardCache {
    const fn new() -> Self {
        Self {
            entries: Vec::new(),
        }
    }

    fn contains(&mut self, feed_id: &str) -> bool {
        if let Some(pos) = self.entries.iter().position(|(id, _)| id == feed_id) {
            let item = self.entries.remove(pos);
            self.entries.push(item);
            true
        } else {
            false
        }
    }

    fn insert(&mut self, feed_id: String, shard: LoadedShard) {
        if let Some(pos) = self.entries.iter().position(|(id, _)| id == &feed_id) {
            self.entries.remove(pos);
        } else if self.entries.len() >= MAX_CACHED_SHARDS {
            self.entries.remove(0);
        }
        self.entries.push((feed_id, shard));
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
            .find(|(id, _)| id == feed_id)
            .map(|(_, shard)| shard)
    }

    fn clear(&mut self) {
        self.entries.clear();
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

#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    RESULT_BUF.with(|buf| buf.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    RESULT_BUF.with(|buf| buf.borrow().len())
}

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

#[no_mangle]
pub unsafe extern "C" fn has_shard(feed_ptr: *const u8, feed_len: usize) -> i32 {
    let feed_bytes = slice_from_raw(feed_ptr, feed_len);
    let Ok(feed_raw) = std::str::from_utf8(feed_bytes) else {
        return 0;
    };
    let feed_id = feed_raw.trim().to_ascii_lowercase();
    SHARD_CACHE.with(|cache| i32::from(cache.borrow_mut().contains(&feed_id)))
}

#[no_mangle]
pub unsafe extern "C" fn clear_shards() {
    SHARD_CACHE.with(|cache| cache.borrow_mut().clear());
    STATION_IMPORTANCE.with(|imp| *imp.borrow_mut() = None);
    TRANSFER_GRAPH.with(|tg| *tg.borrow_mut() = None);
    set_result(Vec::new());
}

#[no_mangle]
pub unsafe extern "C" fn set_station_importance(req_ptr: *const u8, req_len: usize) -> i32 {
    let req_bytes = slice_from_raw(req_ptr, req_len);
    let parsed: HashMap<String, StationImportanceMeta> = match serde_json::from_slice(req_bytes) {
        Ok(v) => v,
        Err(e) => return set_error(&format!("invalid station_importance JSON: {e}")),
    };
    STATION_IMPORTANCE.with(|imp| *imp.borrow_mut() = Some(parsed));
    set_result(Vec::new());
    0
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TripRequestEntry {
    feed_id: String,
    orig_stop_ids: Vec<String>,
    dest_stop_ids: Vec<String>,
}

#[derive(Deserialize)]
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

#[no_mangle]
pub unsafe extern "C" fn evaluate_trip(req_ptr: *const u8, req_len: usize) -> i32 {
    let req_bytes = slice_from_raw(req_ptr, req_len);
    let req: TripRequest = match serde_json::from_slice(req_bytes) {
        Ok(v) => v,
        Err(e) => return set_error(&format!("invalid evaluate_trip request JSON: {e}")),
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

        match evaluate_trip_across_shards(
            req.origin_code.as_deref(),
            &req.origin_slug,
            &req.origin_name,
            req.dest_code.as_deref(),
            &req.dest_slug,
            &req.dest_name,
            &entries,
        ) {
            Some(snap) => match serde_json::to_vec(&snap) {
                Ok(json) => {
                    set_result(json);
                    1
                }
                Err(e) => set_error(&format!("failed to serialize TripSnapshot: {e}")),
            },
            None => {
                set_result(Vec::new());
                0
            }
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HubRequestEntry {
    feed_id: String,
    stop_ids: Vec<String>,
}

#[derive(Deserialize)]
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

#[no_mangle]
pub unsafe extern "C" fn evaluate_station_hub(req_ptr: *const u8, req_len: usize) -> i32 {
    let req_bytes = slice_from_raw(req_ptr, req_len);
    let req: StationHubRequest = match serde_json::from_slice(req_bytes) {
        Ok(v) => v,
        Err(e) => return set_error(&format!("invalid evaluate_station_hub request JSON: {e}")),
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

        match serde_json::to_vec(&snap) {
            Ok(json) => {
                set_result(json);
                1
            }
            Err(e) => set_error(&format!("failed to serialize StationHubSnapshot: {e}")),
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOdRequest {
    feed_id: String,
    orig_raw: String,
    dest_raw: String,
}

#[no_mangle]
pub unsafe extern "C" fn evaluate_raw_od(req_ptr: *const u8, req_len: usize) -> i32 {
    let req_bytes = slice_from_raw(req_ptr, req_len);
    let req: RawOdRequest = match serde_json::from_slice(req_bytes) {
        Ok(v) => v,
        Err(e) => return set_error(&format!("invalid evaluate_raw_od request JSON: {e}")),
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
                let slug = st.get_slug().unwrap().to_str().unwrap();
                let name = st.get_name().unwrap().to_str().unwrap();
                if orig.is_none() && (id.eq_ignore_ascii_case(&o_key) || slug == o_key) {
                    orig = Some((id.to_string(), slug.to_string(), name.to_string()));
                }
                if dest.is_none() && (id.eq_ignore_ascii_case(&d_key) || slug == d_key) {
                    dest = Some((id.to_string(), slug.to_string(), name.to_string()));
                }
                if orig.is_some() && dest.is_some() {
                    break;
                }
            }
            (orig, dest)
        });

        let (Some((o_id, o_slug, o_name)), Some((d_id, d_slug, d_name))) = found else {
            set_result(Vec::new());
            return 0;
        };
        if o_id == d_id {
            set_result(Vec::new());
            return 0;
        }

        let entries = [TripShardEntry {
            shard,
            orig_stop_ids: vec![o_id],
            dest_stop_ids: vec![d_id],
        }];
        match evaluate_trip_across_shards(
            None,
            &o_slug,
            &o_name,
            None,
            &d_slug,
            &d_name,
            &entries,
        ) {
            Some(snap) => match serde_json::to_vec(&snap) {
                Ok(json) => {
                    set_result(json);
                    1
                }
                Err(e) => set_error(&format!("failed to serialize TripSnapshot: {e}")),
            },
            None => {
                set_result(Vec::new());
                0
            }
        }
    })
}

#[no_mangle]
pub extern "C" fn load_transfer_graph(data_ptr: *const u8, data_len: usize) -> i32 {
    let bytes = unsafe { slice_from_raw(data_ptr, data_len) };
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

#[no_mangle]
pub extern "C" fn has_transfer_graph() -> i32 {
    TRANSFER_GRAPH.with(|cell| i32::from(cell.borrow().is_some()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MultihopFeedStopInput {
    feed_id: String,
    stop_ids: Vec<String>,
}

#[derive(Deserialize)]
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

#[no_mangle]
pub extern "C" fn evaluate_multihop_trip(req_ptr: *const u8, req_len: usize) -> i32 {
    let req_bytes = unsafe { slice_from_raw(req_ptr, req_len) };
    let req: EvaluateMultihopTripRequest = match serde_json::from_slice(req_bytes) {
        Ok(r) => r,
        Err(e) => return set_error(&format!("invalid evaluate_multihop_trip JSON: {e}")),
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

    let maybe_snapshot = match snapshot_res {
        Ok(s) => s,
        Err(err) => return set_error(&err),
    };

    match maybe_snapshot {
        Some(snap) => match serde_json::to_vec(&snap) {
            Ok(bytes) => {
                set_result(bytes);
                1
            }
            Err(e) => set_error(&format!("failed to serialize TripSnapshot: {e}")),
        },
        None => {
            set_result(Vec::new());
            0
        }
    }
}
