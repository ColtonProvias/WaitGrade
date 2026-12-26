//! Deterministic JS-compatible JSON serialization, bounded parallel file writes,
//! and indexed non-featured station destination counting for snapshot assembly.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

use rayon::prelude::*;
use serde::Serialize;
use waitgrade_core::line_eval::{AgencyReportBundle, LineReportSnapshot};
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::{FeedScheduleShard, StationHubSnapshot, TripSnapshot};

use crate::assemble::RegistryEntry;
use crate::snapshot_caps::{
    AGENCY_REPORT_MAX_BYTES, LINE_REPORT_MAX_BYTES, STATION_SNAPSHOT_MAX_BYTES,
    TRIP_SNAPSHOT_MAX_BYTES,
};

pub fn normalize_json_numbers(val: &mut serde_json::Value) {
    match val {
        serde_json::Value::Number(num) => {
            if let Some(f) = num.as_f64() {
                if f.is_finite() && f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 {
                    let i = if f == 0.0 { 0_i64 } else { f as i64 };
                    *num = serde_json::Number::from(i);
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                normalize_json_numbers(item);
            }
        }
        serde_json::Value::Object(map) => {
            for v in map.values_mut() {
                normalize_json_numbers(v);
            }
        }
        _ => {}
    }
}

pub(crate) fn serialize_js_json_value(val: &mut serde_json::Value) -> Result<Vec<u8>, String> {
    normalize_json_numbers(val);
    serde_json::to_vec(val).map_err(|e| format!("failed serializing JSON: {e}"))
}

pub fn to_js_json_bytes<T: Serialize>(value: &T) -> Result<Vec<u8>, String> {
    let mut val =
        serde_json::to_value(value).map_err(|e| format!("failed to convert to Value: {e}"))?;
    serialize_js_json_value(&mut val)
}

pub(crate) fn write_json_checked(
    out_root: &Path,
    rel_path: &str,
    bytes: &[u8],
    max_bytes: usize,
) -> Result<usize, String> {
    let size = bytes.len();
    if size > max_bytes {
        return Err(format!(
            "Shard {} exceeds {} KB cap ({} bytes)",
            rel_path,
            max_bytes / 1024,
            size
        ));
    }
    let full = out_root.join(rel_path);
    fs::write(&full, bytes).map_err(|e| format!("write {}: {e}", full.display()))?;
    Ok(size)
}

pub(crate) struct JsonWriteStats {
    pub file_count: usize,
    pub total_bytes: usize,
    pub max_file_bytes: usize,
}

impl JsonWriteStats {
    pub(crate) fn new() -> Self {
        Self {
            file_count: 0,
            total_bytes: 0,
            max_file_bytes: 0,
        }
    }

    pub(crate) fn record_all(&mut self, sizes: &[usize]) {
        for &size in sizes {
            self.file_count += 1;
            self.total_bytes += size;
            if size > self.max_file_bytes {
                self.max_file_bytes = size;
            }
        }
    }

    pub(crate) fn write(
        &mut self,
        out_root: &Path,
        rel_path: &str,
        bytes: &[u8],
        max_bytes: usize,
    ) -> Result<(), String> {
        let size = write_json_checked(out_root, rel_path, bytes, max_bytes)?;
        self.record_all(&[size]);
        Ok(())
    }
}

/// Computes `destination_count` for every non-featured GTFS station in parallel using
/// `LoadedShard::derived.patterns_by_stop` and `pattern_stop_pos` instead of scanning
/// all shard patterns per station.
pub(crate) fn populate_non_featured_destination_counts(
    registry: &mut [RegistryEntry],
    feed_shards: &HashMap<String, FeedScheduleShard>,
    loaded_shards: &HashMap<String, LoadedShard>,
) {
    registry.par_iter_mut().for_each(|entry| {
        if entry.is_featured || entry.feed_stops.is_empty() {
            return;
        }
        let mut reached = HashSet::<&str>::new();
        for (f_id, ids) in &entry.feed_stops {
            let (Some(sh), Some(loaded)) = (feed_shards.get(f_id), loaded_shards.get(f_id)) else {
                continue;
            };
            let d = &loaded.derived;
            let mut single_stop: Option<usize> = None;
            let mut orig_set: Option<HashSet<usize>> = None;
            for sid in ids {
                let Some(&s_idx) = d.stop_idx_by_id.get(sid) else {
                    continue;
                };
                if let Some(ref mut set) = orig_set {
                    set.insert(s_idx);
                } else if let Some(first) = single_stop {
                    if first != s_idx {
                        let mut set = HashSet::with_capacity(ids.len());
                        set.insert(first);
                        set.insert(s_idx);
                        orig_set = Some(set);
                    }
                } else {
                    single_stop = Some(s_idx);
                }
            }
            if let Some(orig_set) = orig_set {
                let mut seen_pats = HashSet::<usize>::new();
                for &s_idx in &orig_set {
                    for &p_idx in &d.patterns_by_stop[s_idx] {
                        if !seen_pats.insert(p_idx) {
                            continue;
                        }
                        let pat = &sh.patterns[p_idx];
                        if let Some(p) = pat.iter().position(|idx| orig_set.contains(idx)) {
                            for &d_idx in &pat[(p + 1)..] {
                                if !orig_set.contains(&d_idx) {
                                    if let Some(ds) = sh.stops.get(d_idx) {
                                        reached.insert(ds.slug.as_str());
                                    }
                                }
                            }
                        }
                    }
                }
            } else if let Some(s0) = single_stop {
                for &p_idx in &d.patterns_by_stop[s0] {
                    if let Some(&p) = d.pattern_stop_pos[p_idx].get(&s0) {
                        for &d_idx in &sh.patterns[p_idx][(p + 1)..] {
                            if d_idx != s0 {
                                if let Some(ds) = sh.stops.get(d_idx) {
                                    reached.insert(ds.slug.as_str());
                                }
                            }
                        }
                    }
                }
            }
        }
        entry.destination_count = reached.len();
    });
}

pub(crate) fn write_station_and_trip_snapshots(
    out_root: &Path,
    station_snapshots: &BTreeMap<String, StationHubSnapshot>,
    trip_snapshots: &BTreeMap<String, TripSnapshot>,
    write_stats: &mut JsonWriteStats,
) -> Result<(), String> {
    let station_entries: Vec<(&String, &StationHubSnapshot)> = station_snapshots.iter().collect();
    let station_sizes = station_entries
        .par_iter()
        .map(|(slug, st)| {
            let p = format!("stations/{slug}.json");
            let b = to_js_json_bytes(st)?;
            write_json_checked(out_root, &p, &b, STATION_SNAPSHOT_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&station_sizes);

    let trip_entries: Vec<(&String, &TripSnapshot)> = trip_snapshots.iter().collect();
    let trip_sizes = trip_entries
        .par_iter()
        .map(|(key, trip)| {
            let p = format!("trips/{key}.json");
            let b = to_js_json_bytes(trip)?;
            write_json_checked(out_root, &p, &b, TRIP_SNAPSHOT_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&trip_sizes);
    Ok(())
}

pub(crate) fn write_agency_and_line_reports(
    out_root: &Path,
    report_bundles: &[AgencyReportBundle],
    write_stats: &mut JsonWriteStats,
) -> Result<(), String> {
    for bundle in report_bundles {
        if !bundle.lines.is_empty() {
            let line_dir = out_root.join("lines").join(&bundle.agency.feed_id);
            fs::create_dir_all(&line_dir)
                .map_err(|e| format!("mkdir {}: {e}", line_dir.display()))?;
        }
    }
    let agency_sizes = report_bundles
        .par_iter()
        .map(|bundle| {
            let b = to_js_json_bytes(&bundle.agency)?;
            let p = format!("agencies/{}.json", bundle.agency.feed_id);
            write_json_checked(out_root, &p, &b, AGENCY_REPORT_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&agency_sizes);

    let line_jobs: Vec<(&str, &LineReportSnapshot)> = report_bundles
        .iter()
        .flat_map(|bundle| {
            bundle
                .lines
                .iter()
                .map(move |line| (bundle.agency.feed_id.as_str(), line))
        })
        .collect();
    let line_sizes = line_jobs
        .par_iter()
        .map(|(feed_id, line)| {
            let b = to_js_json_bytes(line)?;
            let p = format!("lines/{feed_id}/{}.json", line.line_slug);
            write_json_checked(out_root, &p, &b, LINE_REPORT_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&line_sizes);
    Ok(())
}
