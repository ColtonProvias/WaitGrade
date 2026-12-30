//! Deterministic JS-compatible JSON serialization, bounded parallel file writes,
//! and indexed non-featured station destination counting for snapshot assembly.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;

use rayon::prelude::*;
use serde::Serialize;
use waitgrade_core::line_eval::AgencyReportBundle;
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::FeedScheduleShard;

use crate::assemble::RegistryEntry;
use crate::config::RegionId;
use crate::id_buckets::{FeedMetaEntry, SiteIndexStationOut};
use crate::snapshot_caps::AGENCY_REPORT_MAX_BYTES;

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

pub(crate) fn write_agency_reports(
    out_root: &Path,
    report_bundles: &[AgencyReportBundle],
    write_stats: &mut JsonWriteStats,
) -> Result<(), String> {
    let agency_sizes = report_bundles
        .par_iter()
        .map(|bundle| {
            let b = to_js_json_bytes(&bundle.agency)?;
            let p = format!("agencies/{}.json", bundle.agency.entity_id);
            write_json_checked(out_root, &p, &b, AGENCY_REPORT_MAX_BYTES)
        })
        .collect::<Result<Vec<usize>, String>>()?;
    write_stats.record_all(&agency_sizes);
    Ok(())
}

/// Returns the latest non-empty representative ISO date (`YYYY-MM-DD`) for a feed.
pub(crate) fn feed_max_rep_date(meta: &FeedMetaEntry) -> Option<&str> {
    [
        meta.dates.weekday.as_str(),
        meta.dates.saturday.as_str(),
        meta.dates.sunday.as_str(),
    ]
    .into_iter()
    .filter(|d| !d.is_empty())
    .max()
}

fn format_rep_date_iso(rep_date: &str) -> String {
    format!("{rep_date}T00:00:00.000Z")
}

/// Derives global `generatedAt` from constituent feed `rep_dates`, falling back to
/// `target_date` only when no feed representative dates are available.
pub(crate) fn resolve_global_generated_at(
    feed_meta: &BTreeMap<String, FeedMetaEntry>,
    target_date: &str,
) -> String {
    let max_date = feed_meta
        .values()
        .filter_map(feed_max_rep_date)
        .max()
        .unwrap_or(target_date);
    format_rep_date_iso(max_date)
}

/// Builds a map of `RegionId -> generatedAt` derived strictly from each region's
/// constituent feeds' `rep_dates`, so single-feed updates do not churn unrelated
/// `regions/*.search.json` or `geo/*` files.
pub(crate) fn build_region_generated_at_map(
    feed_meta: &BTreeMap<String, FeedMetaEntry>,
    stations: &[SiteIndexStationOut],
    fallback_generated_at: &str,
) -> BTreeMap<RegionId, String> {
    let mut max_by_region = BTreeMap::<RegionId, &str>::new();
    for meta in feed_meta.values() {
        let (Some(reg), Some(d)) = (meta.region.as_ref(), feed_max_rep_date(meta)) else {
            continue;
        };
        max_by_region
            .entry(reg.clone())
            .and_modify(|cur| {
                if d > *cur {
                    *cur = d;
                }
            })
            .or_insert(d);
    }

    let mut fallback_station_dates = BTreeMap::<RegionId, &str>::new();
    for st in stations {
        let reg = st.region.clone().unwrap_or_else(RegionId::national);
        if max_by_region.contains_key(&reg) {
            continue;
        }
        for fid in &st.feeds {
            if let Some(d) = feed_meta.get(fid).and_then(feed_max_rep_date) {
                fallback_station_dates
                    .entry(reg.clone())
                    .and_modify(|cur| {
                        if d > *cur {
                            *cur = d;
                        }
                    })
                    .or_insert(d);
            }
        }
    }

    let mut out = BTreeMap::<RegionId, String>::new();
    for (reg, d) in max_by_region {
        out.insert(reg, format_rep_date_iso(d));
    }
    for (reg, d) in fallback_station_dates {
        out.entry(reg).or_insert_with(|| format_rep_date_iso(d));
    }
    for st in stations {
        let reg = st.region.clone().unwrap_or_else(RegionId::national);
        out.entry(reg)
            .or_insert_with(|| fallback_generated_at.to_string());
    }
    out
}

/// Populates each feed's sorted `regions` list from the stations served by that feed.
/// Feeds with no stations retain `None`.
pub(crate) fn populate_feed_meta_regions(
    feed_meta: &mut BTreeMap<String, FeedMetaEntry>,
    stations: &[SiteIndexStationOut],
) {
    let mut by_feed = BTreeMap::<&str, BTreeSet<RegionId>>::new();
    for st in stations {
        let reg = st.region.clone().unwrap_or_else(RegionId::national);
        for fid in &st.feeds {
            by_feed.entry(fid.as_str()).or_default().insert(reg.clone());
        }
    }
    for (fid, meta) in feed_meta.iter_mut() {
        meta.regions = by_feed
            .remove(fid.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.into_iter().collect());
    }
}

/// Derives a location page's `generatedAt` from the constituent feeds serving its
/// stations, falling back to `fallback_generated_at` only if no feed `rep_dates` exist.
pub(crate) fn resolve_location_generated_at(
    loc_stations: &[SiteIndexStationOut],
    feed_meta: &BTreeMap<String, FeedMetaEntry>,
    fallback_generated_at: &str,
) -> String {
    let mut max_date: Option<&str> = None;
    for st in loc_stations {
        for fid in &st.feeds {
            if let Some(d) = feed_meta.get(fid).and_then(feed_max_rep_date) {
                if max_date.is_none_or(|cur| d > cur) {
                    max_date = Some(d);
                }
            }
        }
    }
    max_date
        .map(format_rep_date_iso)
        .unwrap_or_else(|| fallback_generated_at.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use waitgrade_core::types::{ModeCode, ServiceDates, SourceKind};

    fn make_feed_meta(region: &str, wd: &str, sat: &str, sun: &str) -> FeedMetaEntry {
        FeedMetaEntry {
            name: region.to_string(),
            dates: ServiceDates {
                weekday: wd.to_string(),
                saturday: sat.to_string(),
                sunday: sun.to_string(),
            },
            stop_count: 10,
            trip_count: 100,
            region: Some(RegionId::parse(region).unwrap()),
            regions: None,
            mode: Some(ModeCode::Rail),
            agency_name: None,
            source_url: None,
            agency_url: None,
            terms_url: None,
            license_name: None,
            attribution_text: None,
            license: None,
            attribution: None,
            required_disclaimer: None,
            host_provider: None,
            public_comment_url: None,
            public_comment_label: None,
            rider_advocacy_url: None,
            rider_advocacy_label: None,
            feed_kind: None,
            default_service_class: None,
            transfer_class: None,
        }
    }

    fn make_station(slug: &str, region: &str, feeds: &[&str]) -> SiteIndexStationOut {
        SiteIndexStationOut {
            id: None,
            code: slug.to_ascii_uppercase(),
            slug: slug.to_string(),
            name: slug.to_string(),
            city: slug.to_string(),
            city_slug: slug.to_string(),
            location: slug.to_string(),
            region: Some(RegionId::parse(region).unwrap()),
            services: Vec::new(),
            source_kind: SourceKind::Gtfs,
            modes: vec![ModeCode::Rail],
            destination_count: 1,
            weekday_trips: 10,
            weekend_trips: 10,
            feeds: feeds.iter().map(|s| (*s).to_string()).collect(),
            feed_stops: None,
            aliases: None,
            is_featured: false,
            wd_grade: None,
            wd_247: false,
            we_grade: None,
            we_247: false,
        }
    }

    #[test]
    fn region_and_location_generated_at_isolate_single_feed_updates() {
        let mut feed_meta = BTreeMap::new();
        feed_meta.insert(
            "caltrain".to_string(),
            make_feed_meta("bay-area", "2026-12-10", "2026-12-12", "2026-12-13"),
        );
        feed_meta.insert(
            "ttc".to_string(),
            make_feed_meta("toronto", "2027-01-15", "2027-01-16", "2027-01-17"),
        );

        let sf = make_station("ussfo-sf", "bay-area", &["caltrain"]);
        let tor = make_station("cator-un", "toronto", &["ttc"]);
        let cur = make_station("jptyo-tyo", "japan", &["curated"]);
        let stations = vec![sf.clone(), tor.clone(), cur.clone()];

        // Even when target_date advances under --auto-date, global & per-region timestamps
        // follow actual constituent feed rep_dates (no churn for untouched regions).
        let global_a = resolve_global_generated_at(&feed_meta, "2026-12-09");
        let global_b = resolve_global_generated_at(&feed_meta, "2027-02-01");
        assert_eq!(global_a, "2027-01-17T00:00:00.000Z");
        assert_eq!(global_b, "2027-01-17T00:00:00.000Z");

        let reg_map = build_region_generated_at_map(&feed_meta, &stations, &global_a);
        assert_eq!(
            reg_map[&RegionId::parse("bay-area").unwrap()],
            "2026-12-13T00:00:00.000Z"
        );
        assert_eq!(
            reg_map[&RegionId::parse("toronto").unwrap()],
            "2027-01-17T00:00:00.000Z"
        );
        // Curated-only region with no constituent feed rep_dates falls back cleanly.
        assert_eq!(
            reg_map[&RegionId::parse("japan").unwrap()],
            "2027-01-17T00:00:00.000Z"
        );

        assert_eq!(
            resolve_location_generated_at(&[sf], &feed_meta, &global_a),
            "2026-12-13T00:00:00.000Z"
        );
        assert_eq!(
            resolve_location_generated_at(&[tor], &feed_meta, &global_a),
            "2027-01-17T00:00:00.000Z"
        );
        assert_eq!(
            resolve_location_generated_at(&[cur], &feed_meta, &global_a),
            "2027-01-17T00:00:00.000Z"
        );

        // Empty feed_meta falls back cleanly to target_date.
        let empty = BTreeMap::new();
        assert_eq!(
            resolve_global_generated_at(&empty, "2026-12-09"),
            "2026-12-09T00:00:00.000Z"
        );
    }

    #[test]
    fn populate_feed_meta_regions_sorts_and_preserves_empty_feeds() {
        let mut feed_meta = BTreeMap::new();
        feed_meta.insert(
            "caltrain".to_string(),
            make_feed_meta("bay-area", "2026-12-10", "2026-12-12", "2026-12-13"),
        );
        feed_meta.insert(
            "njt-rail".to_string(),
            make_feed_meta("nyc", "2026-12-10", "2026-12-12", "2026-12-13"),
        );
        feed_meta.insert(
            "empty-feed".to_string(),
            make_feed_meta("chicago", "2026-12-10", "2026-12-12", "2026-12-13"),
        );

        let stations = vec![
            make_station("ussfo-sf", "bay-area", &["caltrain"]),
            make_station("usphl-30th", "philadelphia", &["njt-rail"]),
            make_station("usnyc-penn", "nyc", &["njt-rail"]),
            make_station("usnwk-penn", "nyc", &["njt-rail"]),
        ];

        populate_feed_meta_regions(&mut feed_meta, &stations);

        assert_eq!(
            feed_meta["caltrain"].regions,
            Some(vec![RegionId::parse("bay-area").unwrap()])
        );
        assert_eq!(
            feed_meta["njt-rail"].regions,
            Some(vec![
                RegionId::parse("nyc").unwrap(),
                RegionId::parse("philadelphia").unwrap(),
            ])
        );
        assert_eq!(feed_meta["empty-feed"].regions, None);
    }
}
