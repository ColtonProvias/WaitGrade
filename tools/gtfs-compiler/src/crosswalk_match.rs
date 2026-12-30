//! Deterministic stop-selector matching for regional crosswalks and `stopCities`.
//!
//! Most GTFS feeds expose stable `stop_id` values, which are matched literally.
//! Feeds whose upstream rebuilds rotate `stop_id` values (such as `de-fernverkehr`)
//! may declare explicit `name:<exact stop_name>` selectors in `feedStops` and
//! `stopCities`. Name selectors require an unambiguous 1-to-1 match on trimmed
//! stop names; when re-assembling a precompiled shard whose crosswalk stop names
//! were already replaced with canonical display names, `name:` selectors fall
//! back to matching stops stamped with that crosswalk's unique `code`.

use std::collections::{BTreeMap, HashMap, HashSet};

use indexmap::IndexMap;
use waitgrade_core::shard_io::LoadedShard;
use waitgrade_core::types::FeedScheduleShard;

use crate::config::{
    slugify_station_name, CrosswalkStationConfig, FeedDataConfig, FeedStopValue, LoadedDataConfig,
    RegionDataConfig,
};
use crate::gtfs::GtfsFeed;
use crate::registry::EntityRegistry;

/// Explicit prefix denoting a trimmed exact `stop_name` selector instead of a raw `stop_id`.
pub const NAME_SELECTOR_PREFIX: &str = "name:";

/// Parsed stop selector from CUE `feedStops` or `stopCities`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum StopSelector<'a> {
    StopId(&'a str),
    ExactName(&'a str),
}

impl<'a> StopSelector<'a> {
    pub fn parse(raw: &'a str) -> Self {
        match raw.strip_prefix(NAME_SELECTOR_PREFIX) {
            Some(name) => Self::ExactName(name.trim()),
            None => Self::StopId(raw),
        }
    }
}

/// Per-feed index of stops supporting literal `stop_id`, exact `stop_name`, and
/// precompiled-shard crosswalk `code` lookups.
#[derive(Clone, Debug, Default)]
pub struct FeedStopIndex {
    is_precompiled_shard: bool,
    stop_ids: HashSet<String>,
    ids_by_name: HashMap<String, Vec<String>>,
    ids_by_code: HashMap<String, Vec<String>>,
}

impl FeedStopIndex {
    pub fn from_shard(shard: &FeedScheduleShard) -> Self {
        let mut idx = Self {
            is_precompiled_shard: true,
            stop_ids: HashSet::with_capacity(shard.stops.len()),
            ids_by_name: HashMap::with_capacity(shard.stops.len()),
            ids_by_code: HashMap::new(),
        };
        for st in &shard.stops {
            idx.stop_ids.insert(st.id.clone());
            let trimmed_name = st.name.trim();
            if !trimmed_name.is_empty() {
                idx.ids_by_name
                    .entry(trimmed_name.to_string())
                    .or_default()
                    .push(st.id.clone());
            }
            if let Some(code) = &st.code {
                let norm_code = code.trim().to_ascii_uppercase();
                if !norm_code.is_empty() {
                    idx.ids_by_code
                        .entry(norm_code)
                        .or_default()
                        .push(st.id.clone());
                }
            }
        }
        idx.sort_and_dedup();
        idx
    }

    pub fn from_gtfs_feed(feed: &GtfsFeed) -> Self {
        let mut idx = Self {
            is_precompiled_shard: false,
            stop_ids: HashSet::with_capacity(feed.canonical_meta.len()),
            ids_by_name: HashMap::with_capacity(feed.canonical_meta.len()),
            ids_by_code: HashMap::new(),
        };
        for (cid, meta) in &feed.canonical_meta {
            idx.stop_ids.insert(cid.clone());
            let trimmed_name = meta.name.trim();
            if !trimmed_name.is_empty() {
                idx.ids_by_name
                    .entry(trimmed_name.to_string())
                    .or_default()
                    .push(cid.clone());
            }
        }
        idx.sort_and_dedup();
        idx
    }

    fn sort_and_dedup(&mut self) {
        for ids in self.ids_by_name.values_mut() {
            ids.sort();
            ids.dedup();
        }
        for ids in self.ids_by_code.values_mut() {
            ids.sort();
            ids.dedup();
        }
    }

    pub fn is_precompiled_shard(&self) -> bool {
        self.is_precompiled_shard
    }

    pub fn contains_id(&self, stop_id: &str) -> bool {
        self.stop_ids.contains(stop_id)
    }

    pub fn ids_for_name(&self, name: &str) -> &[String] {
        self.ids_by_name.get(name).map_or(&[], Vec::as_slice)
    }

    pub fn ids_for_code(&self, code_upper: &str) -> &[String] {
        self.ids_by_code.get(code_upper).map_or(&[], Vec::as_slice)
    }
}

/// Resolution result for a single `(crosswalk, feed)` pair.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CrosswalkResolveOutcome {
    pub stop_ids: Vec<String>,
    pub warnings: Vec<String>,
}

/// Resolves a crosswalk's `feedStops[feed_id]` selectors against `index`.
///
/// - Literal selectors match `stop_id` exactly.
/// - `name:<stop_name>` selectors require a unique trimmed `stop_name` match;
///   multiple matches are rejected with an explicit ambiguity warning.
/// - On precompiled shards (`compile-feed` / prior `assemble` outputs), if a
///   `name:` selector finds zero raw-name matches (because `stop.name` was
///   replaced by the crosswalk display name), stops already stamped with
///   `stop.code == crosswalk_code` are resolved deterministically.
pub fn resolve_crosswalk_feed_stops(
    index: &FeedStopIndex,
    feed_id: &str,
    crosswalk_code: &str,
    raw_val: &FeedStopValue,
) -> CrosswalkResolveOutcome {
    let selectors = raw_val.as_vec();
    let mut stop_ids = Vec::new();
    let mut seen = HashSet::new();
    let mut warnings = Vec::new();
    let mut has_name_selector = false;
    let mut had_ambiguous = false;

    for sel in &selectors {
        match StopSelector::parse(sel) {
            StopSelector::StopId(id) => {
                if index.contains_id(id) && seen.insert(id.to_string()) {
                    stop_ids.push(id.to_string());
                }
            }
            StopSelector::ExactName(name) => {
                has_name_selector = true;
                if name.is_empty() {
                    warnings.push(format!(
                        "[warn] Crosswalk {crosswalk_code} has empty name: selector in {feed_id}"
                    ));
                    continue;
                }
                let matches = index.ids_for_name(name);
                match matches {
                    [single] => {
                        if seen.insert(single.clone()) {
                            stop_ids.push(single.clone());
                        }
                    }
                    many if many.len() > 1 => {
                        had_ambiguous = true;
                        warnings.push(format!(
                            "[warn] Crosswalk {crosswalk_code} selector '{sel}' matched {} stops ({}) in {feed_id}; skipping ambiguous match",
                            many.len(),
                            many.join(",")
                        ));
                    }
                    _ => {}
                }
            }
        }
    }

    if stop_ids.is_empty() && has_name_selector && !had_ambiguous && index.is_precompiled_shard {
        let code_upper = crosswalk_code.trim().to_ascii_uppercase();
        for sid in index.ids_for_code(&code_upper) {
            if seen.insert(sid.clone()) {
                stop_ids.push(sid.clone());
            }
        }
    }

    if stop_ids.is_empty() && warnings.is_empty() {
        warnings.push(format!(
            "[warn] Crosswalk {crosswalk_code} stop(s) {} not found in {feed_id}",
            selectors.join(",")
        ));
    }

    CrosswalkResolveOutcome { stop_ids, warnings }
}

/// Aggregated feed-stop matches for a single regional crosswalk across all loaded feeds.
pub struct ResolvedCrosswalkFeeds<'a> {
    pub resolved_feed_stops: Vec<(String, Vec<String>, &'a FeedDataConfig)>,
    pub flat_pairs: Vec<(String, String)>,
    pub loaded_feed_ids: Vec<String>,
}

/// Resolves every feed entry on `cw` in deterministic feed-ID order, logging warnings for misses.
pub fn resolve_crosswalk_across_feeds<'a>(
    cw: &CrosswalkStationConfig,
    code: &str,
    feed_cfg_map: &HashMap<&str, &'a FeedDataConfig>,
    stop_indices_by_feed: &HashMap<String, FeedStopIndex>,
) -> ResolvedCrosswalkFeeds<'a> {
    let mut fs_keys: Vec<&String> = cw.feed_stops.keys().collect();
    fs_keys.sort();
    let mut resolved_feed_stops = Vec::new();
    let mut flat_pairs = Vec::new();
    let mut loaded_feed_ids = Vec::new();
    for f_id in fs_keys {
        let raw_val = &cw.feed_stops[f_id];
        let (Some(&f_cfg), Some(stop_idx)) = (
            feed_cfg_map.get(f_id.as_str()),
            stop_indices_by_feed.get(f_id.as_str()),
        ) else {
            continue;
        };
        loaded_feed_ids.push(f_id.clone());
        let outcome = resolve_crosswalk_feed_stops(stop_idx, f_id, code, raw_val);
        for w in outcome.warnings {
            eprintln!("{w}");
        }
        if outcome.stop_ids.is_empty() {
            continue;
        }
        for sid in &outcome.stop_ids {
            flat_pairs.push((f_id.clone(), sid.clone()));
        }
        resolved_feed_stops.push((f_id.clone(), outcome.stop_ids, f_cfg));
    }
    ResolvedCrosswalkFeeds {
        resolved_feed_stops,
        flat_pairs,
        loaded_feed_ids,
    }
}

/// Stop-level crosswalk lookup maps populated during single-feed shard compilation.
pub struct SingleFeedCrosswalkMaps {
    pub stop_slug_by_id: HashMap<String, String>,
    pub stop_code_by_id: HashMap<String, String>,
    pub stop_name_by_id: HashMap<String, String>,
    pub claimed_station_ids: HashSet<String>,
}

/// Resolves all regional crosswalk entries referencing `feed_id` against `feed` and
/// registers their resolved stop IDs in `entity_registry`.
pub fn register_single_feed_crosswalks(
    config: &LoadedDataConfig,
    feed_id: &str,
    feed: &GtfsFeed,
    entity_registry: &mut EntityRegistry,
) -> SingleFeedCrosswalkMaps {
    let feed_stop_index = FeedStopIndex::from_gtfs_feed(feed);
    let mut stop_slug_by_id = HashMap::new();
    let mut stop_code_by_id = HashMap::new();
    let mut stop_name_by_id = HashMap::new();
    let mut claimed_station_ids = HashSet::new();
    for reg in &config.regions {
        for cw in &reg.crosswalks {
            let Some(val) = cw.feed_stops.get(feed_id) else {
                continue;
            };
            let code = cw.code.trim().to_ascii_uppercase();
            let outcome = resolve_crosswalk_feed_stops(&feed_stop_index, feed_id, &code, val);
            for w in outcome.warnings {
                eprintln!("{w}");
            }
            if outcome.stop_ids.is_empty() {
                continue;
            }
            let pairs: Vec<(String, String)> = outcome
                .stop_ids
                .into_iter()
                .map(|sid| (feed_id.to_string(), sid))
                .collect();
            let extra_aliases = cw.aliases.as_deref().unwrap_or(&[]);
            let name_slug = slugify_station_name(&cw.name);
            let canonical_id = entity_registry.resolve_or_mint_crosswalk_station(
                &code,
                &cw.name,
                cw.region.clone().unwrap_or_else(|| reg.region.clone()),
                &pairs,
                extra_aliases,
                Some(&name_slug),
            );
            claimed_station_ids.insert(canonical_id.clone());
            for (_, sid) in pairs {
                stop_slug_by_id.insert(sid.clone(), canonical_id.clone());
                stop_code_by_id.insert(sid.clone(), code.clone());
                stop_name_by_id.insert(sid, cw.name.clone());
            }
        }
    }
    SingleFeedCrosswalkMaps {
        stop_slug_by_id,
        stop_code_by_id,
        stop_name_by_id,
        claimed_station_ids,
    }
}

/// Fast per-feed `stopCities` resolver supporting literal `stop_id` keys and `name:<stop_name>` keys.
#[derive(Clone, Debug, Default)]
pub struct StopCityLookup<'a> {
    by_id: HashMap<&'a str, &'a str>,
    by_name: HashMap<&'a str, &'a str>,
}

impl<'a> StopCityLookup<'a> {
    pub fn from_map(map: &'a IndexMap<String, String>) -> Self {
        let mut by_id = HashMap::new();
        let mut by_name = HashMap::new();
        for (raw_key, city) in map {
            match StopSelector::parse(raw_key) {
                StopSelector::StopId(id) => {
                    by_id.insert(id, city.as_str());
                }
                StopSelector::ExactName(name) if !name.is_empty() => {
                    by_name.insert(name, city.as_str());
                }
                StopSelector::ExactName(_) => {}
            }
        }
        Self { by_id, by_name }
    }

    /// Builds a `StopCityLookup` for `cfg` when `cfg.stop_cities` is set, also indexing any
    /// `stationOverrides` display names targeting `name:` keys so `--from-shards` re-assembly
    /// preserves explicit city overrides after pass 1 rewrites `stop.name` in the shard.
    pub fn for_feed(cfg: &'a FeedDataConfig, regions: &'a [RegionDataConfig]) -> Option<Self> {
        let mut lookup = Self::from_map(cfg.stop_cities.as_ref()?);
        for reg in regions {
            let Some(by_stop) = reg
                .station_overrides
                .as_ref()
                .and_then(|by_feed| by_feed.get(&cfg.id))
            else {
                continue;
            };
            for (selector, ov) in by_stop {
                if let StopSelector::ExactName(raw_name) = StopSelector::parse(selector) {
                    if let Some(&city) = lookup.by_name.get(raw_name) {
                        if let Some(override_name) =
                            ov.name.as_deref().map(str::trim).filter(|s| !s.is_empty())
                        {
                            lookup.by_name.entry(override_name).or_insert(city);
                        }
                    }
                }
            }
        }
        Some(lookup)
    }

    pub fn resolve(
        &self,
        stop_id: &str,
        raw_stop_name: &str,
        clean_stop_name: &str,
    ) -> Option<&'a str> {
        self.by_id
            .get(stop_id)
            .copied()
            .or_else(|| self.by_name.get(raw_stop_name.trim()).copied())
            .or_else(|| self.by_name.get(clean_stop_name.trim()).copied())
    }
}

/// Verifies that every featured station in `index.json` has non-empty `feed_stops`
/// and at least one `(feed_id, stop_id)` resolving to a stop in its compiled shard.
pub fn verify_featured_station_feed_stops<'a>(
    featured: impl IntoIterator<
        Item = (
            &'a str,
            &'a str,
            &'a str,
            Option<&'a BTreeMap<String, FeedStopValue>>,
        ),
    >,
    loaded_shards: &HashMap<String, LoadedShard>,
) -> Result<(), String> {
    let missing: Vec<String> = featured
        .into_iter()
        .filter(|(_, _, _, feed_stops)| {
            !feed_stops.is_some_and(|map| {
                map.iter().any(|(fid, val)| {
                    loaded_shards.get(fid).is_some_and(|sh| {
                        val.as_vec()
                            .iter()
                            .any(|sid| sh.derived.stop_idx_by_id.contains_key(sid))
                    })
                })
            })
        })
        .map(|(code, name, slug, _)| format!("{code} ({name}, slug={slug})"))
        .collect();
    if missing.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "Invariant violation: featured station(s) missing valid feed_stops in compiled shards: {}",
            missing.join("; ")
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use waitgrade_core::types::{DefaultServiceClass, FeedStopRecord, ModeCode, ServiceDates};

    fn make_shard(stops: Vec<FeedStopRecord>) -> FeedScheduleShard {
        FeedScheduleShard {
            feed_id: "de-fernverkehr".to_string(),
            name: "DB Fernverkehr".to_string(),
            default_mode: ModeCode::Hsr,
            allow_transfers: true,
            tz_offset_min: 60,
            is_multi_timezone: false,
            default_service_class: DefaultServiceClass::Intercity,
            transfer_class: Default::default(),
            min_guaranteed_conn_min: 30,
            dates: ServiceDates {
                weekday: "2026-12-09".to_string(),
                saturday: "2026-12-12".to_string(),
                sunday: "2026-12-13".to_string(),
            },
            calendar_end_date: None,
            stops,
            routes: Vec::new(),
            patterns: Vec::new(),
            pattern_flags: None,
            offsets: Vec::new(),
            weekday: Vec::new(),
            saturday: Vec::new(),
            sunday: Vec::new(),
            transfers: Vec::new(),
        }
    }

    fn make_stop(id: &str, name: &str, code: Option<&str>) -> FeedStopRecord {
        FeedStopRecord {
            id: id.to_string(),
            slug: id.to_string(),
            code: code.map(str::to_string),
            name: name.to_string(),
            lat: 52.52,
            lon: 13.36,
            tz_offset_min: None,
        }
    }

    #[test]
    fn exact_name_selector_resolves_across_rotated_stop_ids() {
        let shard = make_shard(vec![
            make_stop("9z9z", "S+U Berlin Hauptbahnhof", None),
            make_stop("abcd", "Hamburg Hbf Fernbahn", None),
        ]);
        let idx = FeedStopIndex::from_shard(&shard);
        let out = resolve_crosswalk_feed_stops(
            &idx,
            "de-fernverkehr",
            "DEBER-HBF",
            &FeedStopValue::One("name:S+U Berlin Hauptbahnhof".to_string()),
        );
        assert_eq!(out.stop_ids, vec!["9z9z"]);
        assert!(out.warnings.is_empty());
    }

    #[test]
    fn ambiguous_name_selector_is_rejected_with_warning() {
        let shard = make_shard(vec![
            make_stop("s1", "Ostbahnhof", None),
            make_stop("s2", "Ostbahnhof", None),
        ]);
        let idx = FeedStopIndex::from_shard(&shard);
        let out = resolve_crosswalk_feed_stops(
            &idx,
            "de-fernverkehr",
            "DEBER-OST",
            &FeedStopValue::One("name:Ostbahnhof".to_string()),
        );
        assert!(out.stop_ids.is_empty());
        assert_eq!(out.warnings.len(), 1);
        assert!(out.warnings[0].contains("matched 2 stops"));
    }

    #[test]
    fn precompiled_shard_falls_back_to_stamped_crosswalk_code_for_name_selectors() {
        let shard = make_shard(vec![make_stop(
            "4030",
            "Berlin Hauptbahnhof",
            Some("DEBER-HBF"),
        )]);
        let idx = FeedStopIndex::from_shard(&shard);
        let out = resolve_crosswalk_feed_stops(
            &idx,
            "de-fernverkehr",
            "DEBER-HBF",
            &FeedStopValue::One("name:S+U Berlin Hauptbahnhof".to_string()),
        );
        assert_eq!(out.stop_ids, vec!["4030"]);
        assert!(out.warnings.is_empty());
    }

    #[test]
    fn literal_stop_id_does_not_fallback_to_crosswalk_code() {
        let shard = make_shard(vec![make_stop(
            "9999",
            "Berlin Hauptbahnhof",
            Some("DEBER-HBF"),
        )]);
        let idx = FeedStopIndex::from_shard(&shard);
        let out = resolve_crosswalk_feed_stops(
            &idx,
            "de-fernverkehr",
            "DEBER-HBF",
            &FeedStopValue::One("4030".to_string()),
        );
        assert!(out.stop_ids.is_empty());
        assert_eq!(out.warnings.len(), 1);
    }

    #[test]
    fn stop_city_lookup_matches_id_and_name_selectors() {
        let mut map = IndexMap::new();
        map.insert("ST1".to_string(), "Berlin, Germany".to_string());
        map.insert(
            "name:Hamburg Hbf Fernbahn".to_string(),
            "Hamburg, Germany".to_string(),
        );
        let lookup = StopCityLookup::from_map(&map);
        assert_eq!(
            lookup.resolve("ST1", "Other", "Other"),
            Some("Berlin, Germany")
        );
        assert_eq!(
            lookup.resolve("rotated42", "Hamburg Hbf Fernbahn", "Hamburg Hbf Fernbahn"),
            Some("Hamburg, Germany")
        );
        assert_eq!(lookup.resolve("unknown", "Unknown", "Unknown"), None);
    }

    #[test]
    fn verify_featured_station_feed_stops_checks_compiled_shards() {
        let shard = make_shard(vec![make_stop("s-ok", "Berlin Hbf", None)]);
        let loaded = HashMap::from([(
            "de-fernverkehr".into(),
            LoadedShard::from_json_shard(&shard).expect("valid shard"),
        )]);
        let stops =
            |id: &str| BTreeMap::from([("de-fernverkehr".into(), FeedStopValue::One(id.into()))]);
        let (ok, bad) = (stops("s-ok"), stops("s-missing"));
        verify_featured_station_feed_stops([("DEBER", "Berlin", "ok", Some(&ok))], &loaded)
            .expect("valid shard stop should pass");
        let err = verify_featured_station_feed_stops(
            [
                ("DEBER", "Berlin", "ok", Some(&ok)),
                ("DEMUC", "München", "bad", Some(&bad)),
                ("DEHAM", "Hamburg", "empty", None),
            ],
            &loaded,
        )
        .expect_err("missing/unmatched feed_stops should fail");
        assert!(err.contains("DEMUC") && err.contains("DEHAM") && !err.contains("DEBER"));
    }
}
