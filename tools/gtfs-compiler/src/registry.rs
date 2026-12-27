//! Append-only Layer 1 / Layer 2 transit entity registry (ADR 0010 / ADR 0012).
//!
//! Human-authored metros and agencies are loaded from CUE (`exportedConfig`),
//! while compiler-owned lines and stations are stored as Cap'n Proto binary
//! (`schemas/registry.capnp` -> `v1/registry.capnp.bin`) with strict append-only
//! monotonicity verification.
//!
//! UUIDv4 minting lives exclusively in this module (enforced by placing `uuid`
//! only in `tools/gtfs-compiler/Cargo.toml`).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::Path;

use uuid::Uuid;
use waitgrade_core::entity_id::{decode_entity_id, encode_entity_id, is_canonical_entity_id};
use waitgrade_core::headway::round_to;
use waitgrade_core::registry_io::{
    read_registry_capnp_with_version, write_registry_capnp, RegistryEntryRecord,
};
use waitgrade_core::service_lines::is_valid_coord;

pub use waitgrade_core::registry_io::{
    AliasNamespace, EntityKind, RegistryAlias as EntityAlias, REGISTRY_SCHEMA_VERSION,
};

use crate::config::{LoadedDataConfig, RegionId, RegistryEntityConfig};
pub use crate::location_registry::RegistryCounts;
use crate::registry_guard::normalize_alias_key;
pub use crate::registry_guard::{
    diff_registries, is_unique_namespace, normalize_station_name_for_match,
    verify_monotonic_extension, write_bytes_atomic, RegistryDiff,
};
use crate::registry_reconcile::StationSpatialIndex;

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
    pub(crate) records: BTreeMap<String, RegistryRecord>,
    alias_index: HashMap<(EntityKind, AliasNamespace, String), String>,
    pub(crate) station_norm_names: HashMap<String, String>,
    pub(crate) station_feed_stops: HashMap<String, HashMap<String, Vec<String>>>,
    pub(crate) station_spatial_index: StationSpatialIndex,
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
            reg.insert_loaded_record(rec, label, false)?;
        }
        reg.station_spatial_index
            .bulk_load_from_records(reg.records.values());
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
                    if !matches!(
                        rec.kind,
                        EntityKind::Line | EntityKind::Station | EntityKind::Location
                    ) {
                        return Err(format!(
                            "{}: unexpected {:?} record {} (binary registry only owns lines, stations, and locations)",
                            path.display(),
                            rec.kind,
                            rec.id
                        ));
                    }
                    reg.insert_loaded_record(rec.clone(), &path.display().to_string(), false)?;
                }
                Some(loaded)
            }
            _ => None,
        };
        reg.station_spatial_index
            .bulk_load_from_records(reg.records.values());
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
                region: item.region.clone(),
                lat: item.lat,
                lon: item.lon,
            };
            self.insert_loaded_record(rec, label, false)?;
        }
        Ok(())
    }

    /// Inserts a pre-validated record directly (used by conversion and tests).
    pub fn insert_record(&mut self, rec: RegistryRecord) -> Result<(), String> {
        self.insert_loaded_record(rec, "in-memory", true)
    }

    fn insert_loaded_record(
        &mut self,
        mut rec: RegistryRecord,
        label: &str,
        index_spatial: bool,
    ) -> Result<(), String> {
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
        if index_spatial && rec.kind == EntityKind::Station {
            if let (Some(lat), Some(lon)) = (rec.lat, rec.lon) {
                self.station_spatial_index.insert(&rec.id, lat, lon);
            }
        }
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

    /// Serializes compiler-owned line, station, and location entries deterministically as Cap'n Proto bytes.
    pub fn to_capnp_bytes(&self) -> Result<Vec<u8>, String> {
        let entries: Vec<RegistryEntryRecord> = self
            .records
            .values()
            .filter(|r| {
                matches!(
                    r.kind,
                    EntityKind::Line | EntityKind::Station | EntityKind::Location
                )
            })
            .map(|r| RegistryEntryRecord {
                id: r.id.clone(),
                kind: r.kind,
                name: r.name.clone(),
                region: r.region.as_ref().map(|reg| reg.as_str().to_string()),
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

    pub(crate) fn lookup(
        &self,
        kind: EntityKind,
        ns: AliasNamespace,
        value: &str,
    ) -> Option<String> {
        let key = (kind, ns, normalize_alias_key(ns, value));
        self.alias_index.get(&key).cloned()
    }

    pub(crate) fn add_alias_if_available(&mut self, id: &str, ns: AliasNamespace, raw_value: &str) {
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

    pub(crate) fn create_record(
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
            if let (Some(la), Some(lo)) = (lat, lon) {
                self.station_spatial_index.insert(&id, la, lo);
            }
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

    pub fn update_station_coords(&mut self, id: &str, lat: f64, lon: f64) {
        if !is_valid_coord(lat, lon) {
            return;
        }
        let mut indexed_coords = None;
        if let Some(rec) = self.records.get_mut(id) {
            if rec.lat.is_none() || rec.lon.is_none() {
                let rlat = round_to(lat, 5);
                let rlon = round_to(lon, 5);
                rec.lat = Some(rlat);
                rec.lon = Some(rlon);
                if rec.kind == EntityKind::Station {
                    indexed_coords = Some((rlat, rlon));
                }
            }
        }
        if let Some((rlat, rlon)) = indexed_coords {
            self.station_spatial_index.insert(id, rlat, rlon);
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

    /// Returns per-kind entity counts currently stored in the registry.
    pub fn counts(&self) -> RegistryCounts {
        let mut counts = RegistryCounts::default();
        for rec in self.records.values() {
            match rec.kind {
                EntityKind::Metro => counts.metros += 1,
                EntityKind::Agency => counts.agencies += 1,
                EntityKind::Line => counts.lines += 1,
                EntityKind::Station => counts.stations += 1,
                EntityKind::Location => counts.locations += 1,
            }
        }
        counts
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
