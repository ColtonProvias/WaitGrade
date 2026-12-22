//! Append-only Layer 1 / Layer 2 transit entity registry (ADR 0010 / ADR 0012).
//!
//! Human-authored metros and agencies are loaded from CUE (`exportedConfig`),
//! while compiler-owned lines and stations are stored as Cap'n Proto binary
//! (`schemas/registry.capnp` -> `v1/registry.capnp.bin`) with strict append-only
//! monotonicity verification.
//!
//! UUIDv4 minting lives exclusively in this module (enforced by placing `uuid`
//! only in `tools/gtfs-compiler/Cargo.toml`).

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;

use uuid::Uuid;
use waitgrade_core::entity_id::{decode_entity_id, encode_entity_id, is_canonical_entity_id};
use waitgrade_core::headway::{haversine_km, round_to};
use waitgrade_core::registry_io::{
    read_registry_capnp_with_version, write_registry_capnp, RegistryEntryRecord,
};

pub use waitgrade_core::registry_io::{
    AliasNamespace, EntityKind, RegistryAlias as EntityAlias, REGISTRY_SCHEMA_VERSION,
};

use crate::config::{LoadedDataConfig, RegionId, RegistryEntityConfig};
use crate::registry_guard::normalize_alias_key;
pub use crate::registry_guard::{
    diff_registries, is_unique_namespace, normalize_station_name_for_match,
    verify_monotonic_extension, write_bytes_atomic, RegistryDiff,
};

/// Maximum spatial distance (meters) for upstream `stop_id` rotation reconciliation.
pub const MAX_STOP_RECONCILE_METERS: f64 = 250.0;

#[derive(Clone, Debug, PartialEq)]
pub struct RegistryRecord {
    pub id: String,
    pub kind: EntityKind,
    pub name: String,
    pub aliases: Vec<EntityAlias>,
    pub region: Option<RegionId>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
}

/// Inputs for resolving or minting an auto-indexed GTFS station in [`EntityRegistry`].
pub struct AutoStationRequest<'a> {
    pub feed_id: &'a str,
    pub stop_id: &'a str,
    pub name: &'a str,
    pub region: RegionId,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub legacy_code: Option<&'a str>,
    pub legacy_slug: Option<&'a str>,
    pub name_slug: Option<&'a str>,
}

#[derive(Clone, Debug, Default)]
pub struct EntityRegistry {
    records: BTreeMap<String, RegistryRecord>,
    alias_index: HashMap<(EntityKind, AliasNamespace, String), String>,
    station_norm_names: HashMap<String, String>,
    station_feed_stops: HashMap<String, HashMap<String, Vec<String>>>,
}

#[inline]
fn is_valid_coord(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && lon.is_finite()
        && (-90.0..=90.0).contains(&lat)
        && (-180.0..=180.0).contains(&lon)
        && !(lat.abs() < 1e-6 && lon.abs() < 1e-6)
}

impl EntityRegistry {
    /// Creates an empty in-memory registry (used by synthetic tests and initial seeding).
    pub fn new() -> Self {
        Self::default()
    }

    /// Loads and validates entries from a Cap'n Proto `.capnp.bin` registry file.
    pub fn load_capnp_file(path: &Path) -> Result<(u16, Self), String> {
        let bytes =
            fs::read(path).map_err(|e| format!("failed reading {}: {e}", path.display()))?;
        Self::from_capnp_bytes(&bytes, &path.display().to_string())
    }

    /// Decodes and validates entries from raw Cap'n Proto registry bytes.
    pub fn from_capnp_bytes(bytes: &[u8], label: &str) -> Result<(u16, Self), String> {
        let decoded =
            read_registry_capnp_with_version(bytes).map_err(|e| format!("{label}: {e}"))?;
        let mut reg = Self::new();
        for entry in decoded.entries {
            let region = match entry.region {
                Some(raw) => Some(
                    RegionId::parse(&raw)
                        .map_err(|e| format!("{label}: record {}: {e}", entry.id))?,
                ),
                None => None,
            };
            let rec = RegistryRecord {
                id: entry.id,
                kind: entry.kind,
                name: entry.name,
                aliases: entry.aliases,
                region,
                lat: entry.lat,
                lon: entry.lon,
            };
            reg.insert_loaded_record(rec, label)?;
        }
        reg.validate()?;
        Ok((decoded.schema_version, reg))
    }

    /// Loads metros & agencies from CUE `LoadedDataConfig` and lines & stations from
    /// an optional Cap'n Proto `registry_bin` file (treated as empty if absent).
    ///
    /// Returns `(combined_registry, optional_baseline_bin)` where `optional_baseline_bin`
    /// captures the exact baseline loaded from `registry_bin` for monotonicity checks.
    pub fn load_from_config_and_bin(
        config: &LoadedDataConfig,
        registry_bin: Option<&Path>,
    ) -> Result<(Self, Option<Self>), String> {
        let mut reg = Self::new();
        reg.load_config_entries(&config.registry_metros, EntityKind::Metro, "registryMetros")?;
        reg.load_config_entries(
            &config.registry_agencies,
            EntityKind::Agency,
            "registryAgencies",
        )?;

        let baseline_bin = match registry_bin {
            Some(path) if path.is_file() => {
                let (_, loaded) = Self::load_capnp_file(path)?;
                for rec in loaded.records.values() {
                    if !matches!(rec.kind, EntityKind::Line | EntityKind::Station) {
                        return Err(format!(
                            "{}: unexpected {:?} record {} (binary registry only owns lines and stations)",
                            path.display(),
                            rec.kind,
                            rec.id
                        ));
                    }
                    reg.insert_loaded_record(rec.clone(), &path.display().to_string())?;
                }
                Some(loaded)
            }
            _ => None,
        };
        reg.validate()?;
        Ok((reg, baseline_bin))
    }

    fn load_config_entries(
        &mut self,
        entries: &[RegistryEntityConfig],
        expected_kind: EntityKind,
        label: &str,
    ) -> Result<(), String> {
        for item in entries {
            if item.kind != expected_kind {
                return Err(format!(
                    "{label}: record {} has kind {:?}, expected {:?}",
                    item.id, item.kind, expected_kind
                ));
            }
            let rec = RegistryRecord {
                id: item.id.clone(),
                kind: item.kind,
                name: item.name.clone(),
                aliases: item.aliases.clone(),
                region: item.region,
                lat: item.lat,
                lon: item.lon,
            };
            self.insert_loaded_record(rec, label)?;
        }
        Ok(())
    }

    /// Inserts a pre-validated record directly (used by conversion and tests).
    pub fn insert_record(&mut self, rec: RegistryRecord) -> Result<(), String> {
        self.insert_loaded_record(rec, "in-memory")
    }

    fn insert_loaded_record(&mut self, mut rec: RegistryRecord, label: &str) -> Result<(), String> {
        decode_entity_id(&rec.id).map_err(|e| format!("{label}: {e}"))?;
        if self.records.contains_key(&rec.id) {
            return Err(format!("{label}: duplicate canonical entity ID {}", rec.id));
        }
        if let (Some(lat), Some(lon)) = (rec.lat, rec.lon) {
            if !is_valid_coord(lat, lon) {
                return Err(format!(
                    "{label}: record {} has invalid coords ({lat}, {lon})",
                    rec.id
                ));
            }
        }
        let dedup: BTreeSet<EntityAlias> = rec.aliases.into_iter().collect();
        rec.aliases = dedup.into_iter().collect();
        self.index_record(&rec)?;
        self.records.insert(rec.id.clone(), rec);
        Ok(())
    }

    fn index_record(&mut self, rec: &RegistryRecord) -> Result<(), String> {
        if rec.kind == EntityKind::Station {
            self.station_norm_names
                .insert(rec.id.clone(), normalize_station_name_for_match(&rec.name));
        }
        for al in &rec.aliases {
            let key = (
                rec.kind,
                al.namespace,
                normalize_alias_key(al.namespace, &al.value),
            );
            if is_unique_namespace(al.namespace) {
                if let Some(prev) = self.alias_index.get(&key) {
                    if prev != &rec.id {
                        return Err(format!(
                            "alias collision for {:?} ({:?}, {:?}): {} vs {}",
                            rec.kind, al.namespace, al.value, prev, rec.id
                        ));
                    }
                }
                self.alias_index.insert(key, rec.id.clone());
            }
            if rec.kind == EntityKind::Station && al.namespace == AliasNamespace::GtfsStop {
                if let Some((feed_id, stop_id)) = al.value.split_once(':') {
                    let list = self
                        .station_feed_stops
                        .entry(rec.id.clone())
                        .or_default()
                        .entry(feed_id.to_string())
                        .or_default();
                    if !list.iter().any(|s| s == stop_id) {
                        list.push(stop_id.to_string());
                    }
                }
            }
        }
        Ok(())
    }

    /// Validates all loaded records (strict UUIDv4 format, non-empty names/aliases, unique IDs).
    pub fn validate(&self) -> Result<(), String> {
        for (id, rec) in &self.records {
            if id != &rec.id || !is_canonical_entity_id(&rec.id) {
                return Err(format!("invalid canonical entity ID: {}", rec.id));
            }
            if rec.name.trim().is_empty() {
                return Err(format!("entity {} has empty name", rec.id));
            }
            for al in &rec.aliases {
                if al.value.trim().is_empty() {
                    return Err(format!(
                        "entity {} has empty {:?} alias",
                        rec.id, al.namespace
                    ));
                }
            }
        }
        Ok(())
    }

    /// Serializes compiler-owned line and station entries deterministically as Cap'n Proto bytes.
    pub fn to_capnp_bytes(&self) -> Result<Vec<u8>, String> {
        let entries: Vec<RegistryEntryRecord> = self
            .records
            .values()
            .filter(|r| matches!(r.kind, EntityKind::Line | EntityKind::Station))
            .map(|r| RegistryEntryRecord {
                id: r.id.clone(),
                kind: r.kind,
                name: r.name.clone(),
                region: r.region.map(|reg| reg.as_str().to_string()),
                lat: r.lat,
                lon: r.lon,
                aliases: r.aliases.clone(),
            })
            .collect();
        write_registry_capnp(&entries)
    }

    /// Atomically writes serialized Cap'n Proto bytes (`lines + stations`) to `path`.
    pub fn save_capnp_atomic(&self, path: &Path) -> Result<Vec<u8>, String> {
        let bytes = self.to_capnp_bytes()?;
        write_bytes_atomic(path, &bytes)?;
        Ok(bytes)
    }

    fn mint_id(&self) -> String {
        loop {
            let candidate = encode_entity_id(*Uuid::new_v4().as_bytes());
            if !self.records.contains_key(&candidate) {
                return candidate;
            }
        }
    }

    fn lookup(&self, kind: EntityKind, ns: AliasNamespace, value: &str) -> Option<String> {
        let key = (kind, ns, normalize_alias_key(ns, value));
        self.alias_index.get(&key).cloned()
    }

    fn add_alias_if_available(&mut self, id: &str, ns: AliasNamespace, raw_value: &str) {
        let value = raw_value.trim();
        if value.is_empty() {
            return;
        }
        let Some(kind) = self.records.get(id).map(|r| r.kind) else {
            return;
        };
        let norm_key = normalize_alias_key(ns, value);
        if is_unique_namespace(ns) {
            if let Some(owner) = self.alias_index.get(&(kind, ns, norm_key.clone())) {
                if owner != id {
                    return;
                }
            } else {
                self.alias_index
                    .insert((kind, ns, norm_key), id.to_string());
            }
        }
        if kind == EntityKind::Station && ns == AliasNamespace::GtfsStop {
            if let Some((feed_id, stop_id)) = value.split_once(':') {
                let list = self
                    .station_feed_stops
                    .entry(id.to_string())
                    .or_default()
                    .entry(feed_id.to_string())
                    .or_default();
                if !list.iter().any(|s| s == stop_id) {
                    list.push(stop_id.to_string());
                }
            }
        }
        if let Some(rec) = self.records.get_mut(id) {
            let entry = EntityAlias {
                namespace: ns,
                value: value.to_string(),
            };
            if !rec.aliases.contains(&entry) {
                rec.aliases.push(entry);
                rec.aliases.sort();
            }
        }
    }

    fn create_record(
        &mut self,
        kind: EntityKind,
        name: &str,
        region: Option<RegionId>,
        coords: Option<(f64, f64)>,
    ) -> String {
        let id = self.mint_id();
        let (lat, lon) = match coords {
            Some((la, lo)) if is_valid_coord(la, lo) => {
                (Some(round_to(la, 5)), Some(round_to(lo, 5)))
            }
            _ => (None, None),
        };
        let rec = RegistryRecord {
            id: id.clone(),
            kind,
            name: name.to_string(),
            aliases: Vec::new(),
            region,
            lat,
            lon,
        };
        if kind == EntityKind::Station {
            self.station_norm_names
                .insert(id.clone(), normalize_station_name_for_match(name));
        }
        self.records.insert(id.clone(), rec);
        id
    }

    pub fn resolve_or_mint_metro(&mut self, region: RegionId, slug: &str, label: &str) -> String {
        let id = self
            .lookup(EntityKind::Metro, AliasNamespace::LegacySlug, slug)
            .unwrap_or_else(|| self.create_record(EntityKind::Metro, label, Some(region), None));
        self.add_alias_if_available(&id, AliasNamespace::LegacySlug, slug);
        id
    }

    pub fn resolve_or_mint_agency(
        &mut self,
        agency_slug: &str,
        name: &str,
        region: RegionId,
        is_gtfs_feed: bool,
    ) -> String {
        let id = self
            .lookup(EntityKind::Agency, AliasNamespace::GtfsFeed, agency_slug)
            .or_else(|| self.lookup(EntityKind::Agency, AliasNamespace::LegacySlug, agency_slug))
            .unwrap_or_else(|| self.create_record(EntityKind::Agency, name, Some(region), None));
        if is_gtfs_feed {
            self.add_alias_if_available(&id, AliasNamespace::GtfsFeed, agency_slug);
        }
        self.add_alias_if_available(&id, AliasNamespace::LegacySlug, agency_slug);
        id
    }

    pub fn resolve_or_mint_line(
        &mut self,
        feed_id: &str,
        line_slug: &str,
        name: &str,
        region: RegionId,
    ) -> String {
        let key = format!("{feed_id}/{line_slug}");
        let id = self
            .lookup(EntityKind::Line, AliasNamespace::GtfsLine, &key)
            .or_else(|| self.lookup(EntityKind::Line, AliasNamespace::LegacySlug, &key))
            .unwrap_or_else(|| self.create_record(EntityKind::Line, name, Some(region), None));
        self.add_alias_if_available(&id, AliasNamespace::GtfsLine, &key);
        id
    }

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
            self.add_alias_if_available(&id, AliasNamespace::GtfsStop, &format!("{fid}:{sid}"));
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

    pub fn update_station_coords(&mut self, id: &str, lat: f64, lon: f64) {
        if !is_valid_coord(lat, lon) {
            return;
        }
        if let Some(rec) = self.records.get_mut(id) {
            if rec.lat.is_none() || rec.lon.is_none() {
                rec.lat = Some(round_to(lat, 5));
                rec.lon = Some(round_to(lon, 5));
            }
        }
    }

    pub fn record(&self, id: &str) -> Option<&RegistryRecord> {
        self.records.get(id)
    }

    pub fn records(&self) -> impl Iterator<Item = &RegistryRecord> {
        self.records.values()
    }

    /// Returns a backwards-compatible station code (legacy UN/LOCODE, operator code, or ID prefix).
    pub fn display_code_for_station(&self, id: &str) -> String {
        if let Some(rec) = self.records.get(id) {
            if let Some(al) = rec
                .aliases
                .iter()
                .find(|a| a.namespace == AliasNamespace::UnlocodeStation)
            {
                return al.value.to_ascii_uppercase();
            }
            if let Some(al) = rec
                .aliases
                .iter()
                .find(|a| a.namespace == AliasNamespace::OperatorCode)
            {
                return al.value.to_ascii_uppercase();
            }
        }
        id.chars().take(8).collect::<String>().to_ascii_uppercase()
    }

    pub fn counts(&self) -> (usize, usize, usize, usize) {
        let mut m = 0;
        let mut a = 0;
        let mut l = 0;
        let mut s = 0;
        for rec in self.records.values() {
            match rec.kind {
                EntityKind::Metro => m += 1,
                EntityKind::Agency => a += 1,
                EntityKind::Line => l += 1,
                EntityKind::Station => s += 1,
            }
        }
        (m, a, l, s)
    }

    pub fn alias_counts_by_namespace(&self) -> BTreeMap<AliasNamespace, usize> {
        let mut counts = BTreeMap::new();
        for rec in self.records.values() {
            for al in &rec.aliases {
                *counts.entry(al.namespace).or_insert(0) += 1;
            }
        }
        counts
    }
}
