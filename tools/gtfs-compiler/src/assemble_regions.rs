//! Regional crosswalk registration, `stationOverrides` application, spatial city fallback
//! for crosswalks omitting `city`, and unified `TripEndpoint` resolution.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::types::SourceKind;

use crate::assemble::RegistryEntry;
use crate::city_assignment::CitySpatialIndex;
use crate::config::{
    slugify_station_name, FeedDataConfig, FeedStopValue, LoadedDataConfig, StationOverrideConfig,
    TripEndpoint,
};
use crate::crosswalk_match::{
    resolve_crosswalk_across_feeds, resolve_crosswalk_feed_stops, FeedStopIndex,
};
use crate::registry::{AliasNamespace, EntityKind, EntityRegistry};

/// Formats a station display location string from resolved city and optional subtitle.
pub(crate) fn format_station_location(city: &str, subtitle: Option<&str>) -> String {
    match subtitle {
        Some(sub) if !sub.is_empty() => {
            if city.is_empty() {
                sub.to_string()
            } else {
                format!("{city} · {sub}")
            }
        }
        _ => city.to_string(),
    }
}

/// Inserts or appends resolved feed stop IDs on a registry entry and updates the reverse lookup map.
pub(crate) fn assign_feed_stop(
    entry: &mut RegistryEntry,
    feed_id: &str,
    incoming: &[String],
    feed_stop_to_slug: &mut HashMap<String, String>,
) {
    let existing = entry.feed_stops.entry(feed_id.to_string()).or_default();
    for sid in incoming {
        if !existing.contains(sid) {
            existing.push(sid.clone());
        }
    }
    for sid in existing.iter() {
        feed_stop_to_slug.insert(format!("{feed_id}:{sid}"), entry.slug.clone());
    }
}

/// Coalesces an auto-indexed stop into an existing station sharing its canonical UUID.
/// Pre-compiled `--from-shards` inputs can still emit separate stop IDs that map to the same
/// UUID (e.g. when a multi-stop crosswalk moves to feed-level `stopMerges`).
pub(crate) fn coalesce_auto_station(
    entry: &mut RegistryEntry,
    cfg: &FeedDataConfig,
    stop_id: &str,
    feed_stop_to_slug: &mut HashMap<String, String>,
) {
    entry.services.insert(cfg.name.clone());
    entry.modes.insert(cfg.mode);
    assign_feed_stop(entry, &cfg.id, &[stop_id.to_string()], feed_stop_to_slug);
    if let Some(stops) = entry.feed_stops.get_mut(&cfg.id) {
        stops.sort();
    }
}

/// Crosswalk entry whose `city` was omitted and must be resolved via spatial city assignment.
pub(crate) struct PendingCrosswalkCity {
    pub(crate) entry_idx: usize,
    pub(crate) subtitle: Option<String>,
}

/// Mutable station-registry state updated during regional crosswalk registration.
pub(crate) struct RegionalRegistryState<'a> {
    pub(crate) entity_registry: &'a mut EntityRegistry,
    pub(crate) claimed_station_ids: &'a mut HashSet<String>,
    pub(crate) registry: &'a mut Vec<RegistryEntry>,
    pub(crate) idx_by_id: &'a mut HashMap<String, usize>,
    pub(crate) feed_stop_to_slug: &'a mut HashMap<String, String>,
}

/// Registers all regional crosswalk hubs into `state.registry` and returns entries needing spatial city fallback.
pub(crate) fn register_regional_crosswalks(
    config: &LoadedDataConfig,
    feed_cfg_map: &HashMap<&str, &FeedDataConfig>,
    stop_indices_by_feed: &HashMap<String, FeedStopIndex>,
    state: &mut RegionalRegistryState<'_>,
) -> Result<Vec<PendingCrosswalkCity>, String> {
    let mut unmatched_featured = Vec::<String>::new();
    let mut pending_cities = Vec::<PendingCrosswalkCity>::new();
    for reg in &config.regions {
        for cw in &reg.crosswalks {
            let code = cw.code.trim().to_ascii_uppercase();
            let explicit_city = cw
                .city
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let city_str = explicit_city.clone().unwrap_or_default();
            let location = format_station_location(&city_str, cw.subtitle.as_deref());
            let resolved =
                resolve_crosswalk_across_feeds(cw, &code, feed_cfg_map, stop_indices_by_feed);
            if resolved.resolved_feed_stops.is_empty() {
                let is_featured = cw.is_featured.unwrap_or(false);
                if is_featured && !resolved.loaded_feed_ids.is_empty() {
                    unmatched_featured.push(format!(
                        "{code} ({}) in [{}]",
                        cw.name,
                        resolved.loaded_feed_ids.join(", ")
                    ));
                } else if !resolved.loaded_feed_ids.is_empty() {
                    eprintln!(
                        "[warn] Skipping unmatched crosswalk {code} ({}): zero stops matched across [{}]",
                        cw.name,
                        resolved.loaded_feed_ids.join(", ")
                    );
                }
                continue;
            }

            let extra_aliases = cw.aliases.as_deref().unwrap_or(&[]);
            let name_slug = slugify_station_name(&cw.name);
            let cw_region = cw.region.clone().unwrap_or_else(|| reg.region.clone());
            let canonical_id = state.entity_registry.resolve_or_mint_crosswalk_station(
                &code,
                &cw.name,
                cw_region.clone(),
                &resolved.flat_pairs,
                extra_aliases,
                Some(&name_slug),
            );
            state.claimed_station_ids.insert(canonical_id.clone());

            let mut entry = RegistryEntry {
                code,
                slug: canonical_id.clone(),
                name: cw.name.clone(),
                city: city_str,
                city_slug: String::new(),
                location,
                region: cw_region,
                source_kind: SourceKind::Gtfs,
                services: BTreeSet::new(),
                modes: BTreeSet::new(),
                feed_stops: BTreeMap::new(),
                is_featured: cw.is_featured.unwrap_or(false),
                destination_count: 0,
                weekday_trips: 0,
                weekend_trips: 0,
                lat: None,
                lon: None,
                wd_grade: None,
                we_grade: None,
                wd_h_eff: None,
                we_h_eff: None,
                aliases: BTreeSet::new(),
            };

            for (f_id, valid_ids, f_cfg) in resolved.resolved_feed_stops {
                entry.services.insert(f_cfg.name.clone());
                entry.modes.insert(f_cfg.mode);
                assign_feed_stop(&mut entry, &f_id, &valid_ids, state.feed_stop_to_slug);
            }

            let idx = state.registry.len();
            state.idx_by_id.insert(canonical_id, idx);
            state.registry.push(entry);
            if explicit_city.is_none() {
                pending_cities.push(PendingCrosswalkCity {
                    entry_idx: idx,
                    subtitle: cw.subtitle.clone(),
                });
            }
        }
    }
    if !unmatched_featured.is_empty() {
        return Err(format!(
            "Featured GTFS crosswalk(s) resolved zero feed stops: {}",
            unmatched_featured.join("; ")
        ));
    }
    Ok(pending_cities)
}

/// Fills in `entry.city` and `entry.location` for crosswalks that omitted `city`
/// using the spatial city index and the first valid coordinate among their resolved stops.
pub(crate) fn resolve_missing_crosswalk_cities(
    pending: &[PendingCrosswalkCity],
    registry: &mut [RegistryEntry],
    feed_cfg_map: &HashMap<&str, &FeedDataConfig>,
    stop_coords: &HashMap<(String, String), (f64, f64)>,
    city_spatial_index: &CitySpatialIndex,
    config: &LoadedDataConfig,
) {
    for item in pending {
        let entry = &mut registry[item.entry_idx];
        let mut anchor: Option<(&FeedDataConfig, f64, f64)> = None;
        let mut fallback_cfg: Option<&FeedDataConfig> = None;
        for (fid, sids) in &entry.feed_stops {
            let Some(&f_cfg) = feed_cfg_map.get(fid.as_str()) else {
                continue;
            };
            if fallback_cfg.is_none() {
                fallback_cfg = Some(f_cfg);
            }
            for sid in sids {
                if let Some(&(lat, lon)) = stop_coords.get(&(fid.clone(), sid.clone())) {
                    if is_valid_coord(lat, lon) {
                        anchor = Some((f_cfg, lat, lon));
                        break;
                    }
                }
            }
            if anchor.is_some() {
                break;
            }
        }
        let city = match anchor {
            Some((f_cfg, lat, lon)) => city_spatial_index.resolve_auto_stop_city(
                f_cfg,
                None,
                lat,
                lon,
                &config.region_meta,
                &config.country_fallback_cities,
            ),
            None => fallback_cfg
                .map(|f_cfg| f_cfg.default_city.clone())
                .unwrap_or_default(),
        };
        entry.location = format_station_location(&city, item.subtitle.as_deref());
        entry.city = city;
    }
}

/// Resolves all regional `stationOverrides` stop selectors against loaded feed stop indices.
pub(crate) fn resolve_station_overrides<'a>(
    config: &'a LoadedDataConfig,
    stop_indices_by_feed: &HashMap<String, FeedStopIndex>,
) -> HashMap<(String, String), &'a StationOverrideConfig> {
    let mut resolved = HashMap::new();
    for reg in &config.regions {
        let Some(by_feed) = reg.station_overrides.as_ref() else {
            continue;
        };
        for (feed_id, by_stop) in by_feed {
            let Some(stop_idx) = stop_indices_by_feed.get(feed_id.as_str()) else {
                continue;
            };
            for (selector, ov) in by_stop {
                let raw = FeedStopValue::One(selector.clone());
                let outcome =
                    resolve_crosswalk_feed_stops(stop_idx, feed_id, "stationOverrides", &raw);
                for w in outcome.warnings {
                    eprintln!("{w}");
                }
                for sid in outcome.stop_ids {
                    resolved.insert((feed_id.clone(), sid), ov);
                }
            }
        }
    }
    resolved
}

/// Applies resolved `stationOverrides` metadata (`name`, `subtitle`, `isFeatured`) to matching registry entries.
pub(crate) fn apply_station_overrides(
    registry: &mut [RegistryEntry],
    overrides: &HashMap<(String, String), &StationOverrideConfig>,
) {
    if overrides.is_empty() {
        return;
    }
    for entry in registry {
        let matched = entry.feed_stops.iter().find_map(|(fid, sids)| {
            sids.iter()
                .find_map(|sid| overrides.get(&(fid.clone(), sid.clone())).copied())
        });
        let Some(ov) = matched else {
            continue;
        };
        if let Some(name) = ov.name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            entry.name = name.to_string();
        }
        if let Some(is_featured) = ov.is_featured {
            entry.is_featured = is_featured;
        }
        if let Some(sub) = ov
            .subtitle
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            entry.location = format_station_location(&entry.city, Some(sub));
        }
    }
}

/// Resolves a `TripEndpoint` (crosswalk code or `(feed, stop)` selector) to a `registry` index.
pub(crate) fn resolve_trip_endpoint_idx(
    endpoint: &TripEndpoint,
    entity_registry: &EntityRegistry,
    idx_by_id: &HashMap<String, usize>,
    stop_indices_by_feed: &HashMap<String, FeedStopIndex>,
    feed_stop_to_slug: &HashMap<String, String>,
) -> Option<usize> {
    match endpoint {
        TripEndpoint::Code(code) => entity_registry
            .lookup(EntityKind::Station, AliasNamespace::UnlocodeStation, code)
            .and_then(|id| idx_by_id.get(&id).copied()),
        TripEndpoint::FeedStop { feed, stop } => {
            let stop_idx = stop_indices_by_feed.get(feed.as_str())?;
            let raw = FeedStopValue::One(stop.clone());
            let outcome = resolve_crosswalk_feed_stops(stop_idx, feed, "tripEndpoint", &raw);
            outcome.stop_ids.iter().find_map(|sid| {
                let key = format!("{feed}:{sid}");
                feed_stop_to_slug
                    .get(&key)
                    .and_then(|slug| idx_by_id.get(slug).copied())
            })
        }
    }
}
