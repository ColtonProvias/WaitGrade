//! Station reconciliation and append-only resolution methods on [`EntityRegistry`].

use std::collections::HashSet;

use rstar::{RTree, RTreeObject, AABB};
use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;

use crate::config::RegionId;
use crate::registry::{
    AliasNamespace, AutoStationRequest, EntityKind, EntityRegistry, RegistryRecord,
    MAX_STOP_RECONCILE_METERS,
};
use crate::registry_guard::normalize_station_name_for_match;

#[derive(Clone, Copy, Debug)]
struct SpatialStationPoint {
    idx: u32,
    lat: f64,
    lon: f64,
}

impl RTreeObject for SpatialStationPoint {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_point([self.lat, self.lon])
    }
}

/// R*-tree spatial index over station records with valid coordinates.
#[derive(Clone, Debug, Default)]
pub(crate) struct StationSpatialIndex {
    ids: Vec<String>,
    indexed_ids: HashSet<String>,
    tree: RTree<SpatialStationPoint>,
}

impl StationSpatialIndex {
    /// Inserts a station coordinate pair into the R*-tree, silently skipping invalid coordinates,
    /// already-indexed IDs, or indices exceeding `u32::MAX`.
    pub(crate) fn insert(&mut self, id: &str, lat: f64, lon: f64) {
        if !is_valid_coord(lat, lon) || self.indexed_ids.contains(id) {
            return;
        }
        let Ok(idx) = u32::try_from(self.ids.len()) else {
            return;
        };
        let owned = id.to_string();
        self.ids.push(owned.clone());
        self.indexed_ids.insert(owned);
        self.tree.insert(SpatialStationPoint { idx, lat, lon });
    }

    /// Rebuilds the R*-tree in bulk from station records, silently skipping non-stations,
    /// invalid/missing coordinates, duplicates, or indices exceeding `u32::MAX`.
    pub(crate) fn bulk_load_from_records<'a>(
        &mut self,
        records: impl Iterator<Item = &'a RegistryRecord>,
    ) {
        self.ids.clear();
        self.indexed_ids.clear();
        let mut points = Vec::new();
        for rec in records {
            if rec.kind != EntityKind::Station {
                continue;
            }
            let (Some(lat), Some(lon)) = (rec.lat, rec.lon) else {
                continue;
            };
            if !is_valid_coord(lat, lon) || self.indexed_ids.contains(&rec.id) {
                continue;
            }
            let Ok(idx) = u32::try_from(self.ids.len()) else {
                break;
            };
            self.ids.push(rec.id.clone());
            self.indexed_ids.insert(rec.id.clone());
            points.push(SpatialStationPoint { idx, lat, lon });
        }
        self.tree = RTree::bulk_load(points);
    }

    fn for_each_in_radius(
        &self,
        lat: f64,
        lon: f64,
        radius_meters: f64,
        mut f: impl FnMut(&str, f64, f64),
    ) {
        if !is_valid_coord(lat, lon) {
            return;
        }
        // Add a 50 m margin before converting km to degrees (110.574 km/deg lat,
        // 111.320 km/deg lon at equator); clamp cos(lat) at 0.01 to avoid pole division by zero.
        let search_km = (radius_meters / 1000.0) + 0.05;
        let dlat = search_km / 110.574;
        let dlon = search_km / (111.320 * lat.to_radians().cos().abs().max(0.01));
        let lat_min = (lat - dlat).max(-90.0);
        let lat_max = (lat + dlat).min(90.0);

        let mut visit = |env: AABB<[f64; 2]>| {
            for pt in self.tree.locate_in_envelope(env) {
                if let Some(rec_id) = self.ids.get(pt.idx as usize) {
                    f(rec_id.as_str(), pt.lat, pt.lon);
                }
            }
        };

        if dlon >= 180.0 {
            visit(AABB::from_corners([lat_min, -180.0], [lat_max, 180.0]));
            return;
        }
        let lo = lon - dlon;
        let hi = lon + dlon;
        if lo < -180.0 {
            visit(AABB::from_corners([lat_min, lo + 360.0], [lat_max, 180.0]));
            visit(AABB::from_corners([lat_min, -180.0], [lat_max, hi]));
        } else if hi > 180.0 {
            visit(AABB::from_corners([lat_min, lo], [lat_max, 180.0]));
            visit(AABB::from_corners([lat_min, -180.0], [lat_max, hi - 360.0]));
        } else {
            visit(AABB::from_corners([lat_min, lo], [lat_max, hi]));
        }
    }
}

impl EntityRegistry {
    pub fn resolve_or_mint_crosswalk_station(
        &mut self,
        code: &str,
        name: &str,
        region: RegionId,
        feed_stops: &[(String, String)],
        extra_aliases: &[String],
        name_slug: Option<&str>,
    ) -> String {
        let code_upper = code.trim().to_ascii_uppercase();
        let code_lower = code_upper.to_ascii_lowercase();
        let mut found = self
            .lookup(
                EntityKind::Station,
                AliasNamespace::UnlocodeStation,
                &code_upper,
            )
            .or_else(|| self.lookup(EntityKind::Station, AliasNamespace::LegacySlug, &code_lower));
        if found.is_none() {
            for (fid, sid) in feed_stops {
                let key = format!("{fid}:{sid}");
                if let Some(id) = self.lookup(EntityKind::Station, AliasNamespace::GtfsStop, &key) {
                    found = Some(id);
                    break;
                }
            }
        }
        if found.is_none() {
            for al in extra_aliases {
                if let Some(id) = self.lookup(EntityKind::Station, AliasNamespace::LegacySlug, al) {
                    found = Some(id);
                    break;
                }
            }
        }

        let id = found
            .unwrap_or_else(|| self.create_record(EntityKind::Station, name, Some(region), None));
        self.add_alias_if_available(&id, AliasNamespace::UnlocodeStation, &code_upper);
        self.add_alias_if_available(&id, AliasNamespace::LegacySlug, &code_lower);
        for (fid, sid) in feed_stops {
            let stop_key = format!("{fid}:{sid}");
            if let Some(retired_id) =
                self.lookup(EntityKind::Station, AliasNamespace::GtfsStop, &stop_key)
            {
                if retired_id != id {
                    self.record_merged_station_redirect(&id, &retired_id);
                    continue;
                }
            }
            self.add_alias_if_available(&id, AliasNamespace::GtfsStop, &stop_key);
        }
        for al in extra_aliases {
            let clean = al.trim().to_ascii_lowercase();
            if !clean.is_empty() {
                self.add_alias_if_available(&id, AliasNamespace::LegacySlug, &clean);
            }
        }
        if let Some(ns) = name_slug {
            if !ns.is_empty() {
                self.add_alias_if_available(&id, AliasNamespace::NameSlug, ns);
            }
        }
        id
    }

    /// Attaches `retired_id` as a `LegacySlug` alias on `survivor_id` so merged station UUIDs
    /// emit permanent redirects in `v1/ids/<bb>.json` without mutating the baseline record.
    pub fn record_merged_station_redirect(&mut self, survivor_id: &str, retired_id: &str) {
        if survivor_id != retired_id {
            self.add_alias_if_available(survivor_id, AliasNamespace::LegacySlug, retired_id);
        }
    }

    /// Resolves an auto-indexed GTFS stop using the 3-step ADR 0010 resolution order:
    /// 1. Exact `(gtfs_stop, "<feed_id>:<stop_id>")` or unclaimed legacy code/slug hint.
    /// 2. Spatial (`<= 250m` Haversine) + script-preserving normalized name match on retired stops
    ///    within the same feed (handles upstream `stop_id` rotations without merging distinct operators).
    /// 3. Append-only UUIDv4 minting.
    pub fn resolve_or_mint_auto_station(
        &mut self,
        req: AutoStationRequest<'_>,
        active_feed_stops: &HashSet<String>,
        claimed_station_ids: &HashSet<String>,
    ) -> String {
        let stop_key = format!("{}:{}", req.feed_id, req.stop_id);
        let mut found = self.lookup(EntityKind::Station, AliasNamespace::GtfsStop, &stop_key);

        if found.is_none() {
            if let Some(lc) = req.legacy_code {
                if let Some(cand) =
                    self.lookup(EntityKind::Station, AliasNamespace::UnlocodeStation, lc)
                {
                    if !claimed_station_ids.contains(&cand) {
                        found = Some(cand);
                    }
                }
            }
        }
        if found.is_none() {
            if let Some(ls) = req.legacy_slug {
                if let Some(cand) = self.lookup(EntityKind::Station, AliasNamespace::LegacySlug, ls)
                {
                    if !claimed_station_ids.contains(&cand) {
                        found = Some(cand);
                    }
                }
            }
        }
        if found.is_none() {
            if let (Some(lat), Some(lon)) = (req.lat, req.lon) {
                if is_valid_coord(lat, lon) {
                    found = self.reconcile_rotated_stop(
                        req.feed_id,
                        req.name,
                        lat,
                        lon,
                        active_feed_stops,
                        claimed_station_ids,
                    );
                }
            }
        }

        let coords = req.lat.zip(req.lon);
        let id = found.unwrap_or_else(|| {
            self.create_record(EntityKind::Station, req.name, Some(req.region), coords)
        });
        self.add_alias_if_available(&id, AliasNamespace::GtfsStop, &stop_key);
        if let Some(lc) = req.legacy_code {
            let clean_upper = lc.trim().to_ascii_uppercase();
            if !clean_upper.is_empty() && !is_canonical_entity_id(&clean_upper.to_ascii_lowercase())
            {
                self.add_alias_if_available(&id, AliasNamespace::UnlocodeStation, &clean_upper);
            }
        }
        if let Some(ls) = req.legacy_slug {
            let clean_lower = ls.trim().to_ascii_lowercase();
            if !clean_lower.is_empty() && !is_canonical_entity_id(&clean_lower) {
                self.add_alias_if_available(&id, AliasNamespace::LegacySlug, &clean_lower);
            }
        }
        if let Some(ns) = req.name_slug {
            if !ns.is_empty() {
                self.add_alias_if_available(&id, AliasNamespace::NameSlug, ns);
            }
        }
        if let Some((la, lo)) = coords {
            self.update_station_coords(&id, la, lo);
        }
        id
    }

    fn reconcile_rotated_stop(
        &self,
        feed_id: &str,
        name: &str,
        lat: f64,
        lon: f64,
        active_feed_stops: &HashSet<String>,
        claimed_station_ids: &HashSet<String>,
    ) -> Option<String> {
        let target_norm = normalize_station_name_for_match(name);
        if target_norm.is_empty() {
            return None;
        }
        let mut best: Option<(f64, String)> = None;
        self.station_spatial_index.for_each_in_radius(
            lat,
            lon,
            MAX_STOP_RECONCILE_METERS,
            |rec_id, rlat, rlon| {
                if claimed_station_ids.contains(rec_id) {
                    return;
                }
                let Some(feed_map) = self.station_feed_stops.get(rec_id) else {
                    return;
                };
                let Some(prev_stop_ids) = feed_map.get(feed_id) else {
                    return;
                };
                if prev_stop_ids.iter().any(|s| active_feed_stops.contains(s)) {
                    return;
                }
                if self.station_norm_names.get(rec_id) != Some(&target_norm) {
                    return;
                }
                let dist_m = haversine_km(lat, lon, rlat, rlon) * 1000.0;
                if dist_m <= MAX_STOP_RECONCILE_METERS {
                    let replace = match best.as_ref() {
                        None => true,
                        Some((best_d, best_id)) => {
                            dist_m < *best_d - 1e-6
                                || ((dist_m - *best_d).abs() <= 1e-6 && rec_id < best_id.as_str())
                        }
                    };
                    if replace {
                        best = Some((dist_m, rec_id.to_string()));
                    }
                }
            },
        );
        best.map(|(_, id)| id)
    }
}
