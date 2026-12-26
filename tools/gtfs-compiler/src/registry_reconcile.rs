//! Station reconciliation and append-only resolution methods on [`EntityRegistry`].

use std::collections::HashSet;

use waitgrade_core::entity_id::is_canonical_entity_id;
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;

use crate::config::RegionId;
use crate::registry::{
    AliasNamespace, AutoStationRequest, EntityKind, EntityRegistry, MAX_STOP_RECONCILE_METERS,
};
use crate::registry_guard::normalize_station_name_for_match;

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
        let mut best: Option<(f64, &str)> = None;
        for (rec_id, feed_map) in &self.station_feed_stops {
            if claimed_station_ids.contains(rec_id) {
                continue;
            }
            let Some(prev_stop_ids) = feed_map.get(feed_id) else {
                continue;
            };
            if prev_stop_ids.iter().any(|s| active_feed_stops.contains(s)) {
                continue;
            }
            let Some(rec_norm) = self.station_norm_names.get(rec_id) else {
                continue;
            };
            if rec_norm != &target_norm {
                continue;
            }
            let Some(rec) = self.records.get(rec_id) else {
                continue;
            };
            let (Some(rlat), Some(rlon)) = (rec.lat, rec.lon) else {
                continue;
            };
            let dist_m = haversine_km(lat, lon, rlat, rlon) * 1000.0;
            if dist_m <= MAX_STOP_RECONCILE_METERS {
                let replace = match best {
                    None => true,
                    Some((best_d, best_id)) => {
                        dist_m < best_d - 1e-6
                            || ((dist_m - best_d).abs() <= 1e-6 && rec_id.as_str() < best_id)
                    }
                };
                if replace {
                    best = Some((dist_m, rec_id.as_str()));
                }
            }
        }
        best.map(|(_, id)| id.to_string())
    }
}
