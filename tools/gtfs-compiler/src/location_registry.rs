//! Canonical UUIDv4 location entity resolution, Layer 2 alias attachment, and
//! deterministic station-to-location assignment for `tools/gtfs-compiler`.

use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use waitgrade_core::tiers::slugify_city;

use crate::assemble::RegistryEntry;
use crate::city_assignment::is_country_fallback_city;
use crate::config::RegionId;
use crate::id_buckets::EntityIndexLocationEntryOut;
use crate::registry::{AliasNamespace, EntityKind, EntityRegistry};

/// Per-kind entity counts stored in an [`EntityRegistry`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct RegistryCounts {
    pub metros: usize,
    pub agencies: usize,
    pub lines: usize,
    pub stations: usize,
    pub locations: usize,
}

impl RegistryCounts {
    pub fn total(&self) -> usize {
        self.metros + self.agencies + self.lines + self.stations + self.locations
    }
}

/// Legacy non-diacritic-folding city slugifier retained solely as a Layer 2 alias.
///
/// Lowercases ASCII, strips `'` and `’`, replaces runs of non-`[a-z0-9]` with `-`,
/// trims leading/trailing `-`, and falls back to `"location"` when empty.
pub fn legacy_ascii_slugify_city(city: &str) -> String {
    let mut out = String::with_capacity(city.len());
    let mut prev_dash = false;
    for ch in city.chars() {
        if ch == '\'' || ch == '’' {
            continue;
        }
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_lowercase() || low.is_ascii_digit() {
            out.push(low);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "location".to_string()
    } else {
        out
    }
}

pub fn seed_locode_for_city(city: &str) -> Option<String> {
    let trimmed = city.trim();
    let folded = slugify_city(trimmed);
    crate::registry_seed::SEED_CITY_LOCODES
        .iter()
        .find(|(seed_city, _)| *seed_city == trimmed || slugify_city(seed_city) == folded)
        .map(|(_, code)| code.trim().to_ascii_lowercase())
        .filter(|code| !code.is_empty())
}

impl EntityRegistry {
    fn lookup_location_by_display_name(&self, city: &str) -> Option<String> {
        let needle = city.trim();
        if needle.is_empty() {
            return None;
        }
        self.records.values().find_map(|rec| {
            if rec.kind != EntityKind::Location {
                return None;
            }
            rec.aliases
                .iter()
                .any(|al| al.namespace == AliasNamespace::DisplayName && al.value.trim() == needle)
                .then(|| rec.id.clone())
        })
    }

    /// Resolves an existing canonical Location UUIDv4 or mints a new one.
    ///
    /// Resolution order:
    /// 1. `wof_id` (if provided) in `(EntityKind::Location, AliasNamespace::WofId)`
    /// 2. `locode` (if non-empty) in `(EntityKind::Location, AliasNamespace::Unlocode)`
    /// 3. `slugify_city(city)` in `(EntityKind::Location, AliasNamespace::LegacySlug)`
    /// 4. `legacy_ascii_slugify_city(city)` in `(EntityKind::Location, AliasNamespace::LegacySlug)`
    /// 5. `city` in `(EntityKind::Location, AliasNamespace::DisplayName)`
    /// 6. Mint a new 26-char lowercase Crockford Base32 UUIDv4 (`EntityKind::Location`).
    pub fn resolve_or_mint_location_with_wof(
        &mut self,
        city: &str,
        wof_id: Option<u64>,
        locode: Option<&str>,
        region: Option<RegionId>,
    ) -> String {
        let wof_str = wof_id.map(|w| w.to_string());
        let locode_lower = locode
            .map(|c| c.trim().to_ascii_lowercase())
            .filter(|c| !c.is_empty());
        let folded_slug = slugify_city(city);
        let legacy_ascii_slug = legacy_ascii_slugify_city(city);

        let id = wof_str
            .as_deref()
            .and_then(|w| self.lookup(EntityKind::Location, AliasNamespace::WofId, w))
            .or_else(|| {
                locode_lower.as_deref().and_then(|code| {
                    self.lookup(EntityKind::Location, AliasNamespace::Unlocode, code)
                })
            })
            .or_else(|| {
                self.lookup(
                    EntityKind::Location,
                    AliasNamespace::LegacySlug,
                    &folded_slug,
                )
            })
            .or_else(|| {
                self.lookup(
                    EntityKind::Location,
                    AliasNamespace::LegacySlug,
                    &legacy_ascii_slug,
                )
            })
            .or_else(|| self.lookup_location_by_display_name(city))
            .unwrap_or_else(|| self.create_record(EntityKind::Location, city, region, None));

        if let Some(w) = wof_str.as_deref() {
            self.add_alias_if_available(&id, AliasNamespace::WofId, w);
        }
        if let Some(code) = locode_lower.as_deref() {
            self.add_alias_if_available(&id, AliasNamespace::Unlocode, code);
        }
        self.add_alias_if_available(&id, AliasNamespace::LegacySlug, &folded_slug);
        if legacy_ascii_slug != folded_slug {
            self.add_alias_if_available(&id, AliasNamespace::LegacySlug, &legacy_ascii_slug);
        }
        self.add_alias_if_available(&id, AliasNamespace::DisplayName, city);
        id
    }

    /// Resolves an existing canonical Location UUIDv4 or mints a new one without a WOF id.
    pub fn resolve_or_mint_location(
        &mut self,
        city: &str,
        locode: Option<&str>,
        region: Option<RegionId>,
    ) -> String {
        self.resolve_or_mint_location_with_wof(city, None, locode, region)
    }
}

pub(crate) type LocationIndexAssignment = (
    BTreeMap<String, EntityIndexLocationEntryOut>,
    BTreeMap<String, String>,
);

/// Deterministically resolves/mints canonical Location UUIDv4s for all surviving
/// non-country-fallback station cities, rewrites each station's `city_slug` to
/// its Location UUIDv4 (or `""` for country fallbacks), and builds the
/// `entity-index.json` `locations` and `locationAliases` maps.
pub(crate) fn assign_location_ids_to_stations(
    registry: &mut [RegistryEntry],
    entity_registry: &mut EntityRegistry,
    city_locode_map: &IndexMap<String, String>,
    country_fallback_cities: &[String],
) -> Result<LocationIndexAssignment, String> {
    let mut city_regions = BTreeMap::<String, RegionId>::new();
    for entry in registry.iter() {
        let city = entry.city.trim();
        if city.is_empty() || is_country_fallback_city(city, country_fallback_cities) {
            continue;
        }
        city_regions
            .entry(city.to_string())
            .and_modify(|cur| {
                if entry.region.as_str() < cur.as_str() {
                    *cur = entry.region.clone();
                }
            })
            .or_insert_with(|| entry.region.clone());
    }

    let mut city_to_id = BTreeMap::<String, String>::new();
    let mut locations = BTreeMap::<String, EntityIndexLocationEntryOut>::new();
    let mut location_aliases = BTreeMap::<String, String>::new();

    for (city, region) in city_regions {
        let locode = if city_locode_map.is_empty() {
            seed_locode_for_city(&city)
        } else {
            let code = city_locode_map
                .get(&city)
                .ok_or_else(|| format!("City \"{city}\" is missing from cityLocodeMap"))?;
            let clean = code.trim().to_ascii_lowercase();
            if clean.is_empty() {
                None
            } else {
                Some(clean)
            }
        };

        let location_id = entity_registry.resolve_or_mint_location_with_wof(
            &city,
            None,
            locode.as_deref(),
            Some(region.clone()),
        );

        let mut alias_set = BTreeSet::<String>::new();
        if let Some(ref code) = locode {
            alias_set.insert(code.clone());
        }
        alias_set.insert(slugify_city(&city));
        alias_set.insert(legacy_ascii_slugify_city(&city));
        if let Some(rec) = entity_registry.record(&location_id) {
            for al in &rec.aliases {
                if matches!(
                    al.namespace,
                    AliasNamespace::Unlocode | AliasNamespace::LegacySlug
                ) {
                    let clean = al.value.trim().to_ascii_lowercase();
                    if !clean.is_empty() {
                        alias_set.insert(clean);
                    }
                }
            }
        }
        let aliases: Vec<String> = alias_set.into_iter().collect();
        for al in &aliases {
            location_aliases
                .entry(al.clone())
                .or_insert_with(|| location_id.clone());
        }

        locations.insert(
            location_id.clone(),
            EntityIndexLocationEntryOut {
                city: city.clone(),
                locode,
                region: Some(region),
                aliases,
            },
        );
        city_to_id.insert(city, location_id);
    }

    for entry in registry.iter_mut() {
        let city = entry.city.trim();
        if city.is_empty() || is_country_fallback_city(city, country_fallback_cities) {
            entry.city_slug.clear();
        } else if let Some(loc_id) = city_to_id.get(city) {
            entry.city_slug = loc_id.clone();
        } else {
            entry.city_slug.clear();
        }
    }

    Ok((locations, location_aliases))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use waitgrade_core::types::{ModeCode, SourceKind};

    #[test]
    fn assign_location_ids_attaches_legacy_unlocode_when_city_locode_map_is_empty() {
        let mut reg = EntityRegistry::new();
        let mut stations = vec![RegistryEntry {
            code: "ZRH".to_string(),
            slug: "zrh-1".to_string(),
            name: "Zurich HB".to_string(),
            city: "Zürich, Switzerland".to_string(),
            city_slug: String::new(),
            location: "Zürich, Switzerland · SBB".to_string(),
            region: RegionId::parse("switzerland").unwrap(),
            source_kind: SourceKind::Gtfs,
            services: BTreeSet::new(),
            modes: BTreeSet::from([ModeCode::Rail]),
            feed_stops: BTreeMap::new(),
            is_featured: false,
            destination_count: 0,
            weekday_trips: 0,
            weekend_trips: 0,
            lat: None,
            lon: None,
            wd_grade: None,
            wd_247: false,
            we_grade: None,
            we_247: false,
            wd_h_eff: None,
            we_h_eff: None,
            aliases: BTreeSet::new(),
        }];

        let (locations, aliases) = assign_location_ids_to_stations(
            &mut stations,
            &mut reg,
            &IndexMap::new(),
            &["Switzerland".to_string()],
        )
        .expect("assign with empty cityLocodeMap");

        let loc_id = stations[0].city_slug.clone();
        assert_eq!(locations[&loc_id].locode.as_deref(), Some("chzrh"));
        assert_eq!(
            aliases.get("chzrh").map(String::as_str),
            Some(loc_id.as_str())
        );
        let rec = reg.record(&loc_id).expect("record exists");
        assert!(rec
            .aliases
            .iter()
            .any(|a| a.namespace == AliasNamespace::Unlocode && a.value == "chzrh"));
    }
}
