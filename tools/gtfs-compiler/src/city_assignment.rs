//! Spatial city assignment and country-fallback resolution for auto-discovered rail stops.
//!
//! Ensures national/regional feeds never attribute distant stops to an unrelated hub city
//! (e.g., Lyon -> Paris, Basel -> Zurich, Frankfurt -> Berlin, New Haven -> New York City)
//! while preserving exact assignments for explicit crosswalks, `stopCities`, and in-city stops.

use std::collections::{BTreeMap, HashMap};

use indexmap::IndexMap;
use rstar::{RTree, RTreeObject, AABB};
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;

use crate::assemble::{GeoPlaceEntryOut, GeoPlaceKind};
use crate::config::{slugify_city, FeedDataConfig, RegionId, RegionMetaConfig};
use crate::geo_polygon::{apply_city_rollup, AdminBoundaryIndex};

/// Maximum distance (km) from a feed's concrete `default_city` anchor before falling back
/// to spatial matching or a country-level fallback.
pub const DEFAULT_CITY_MAX_RADIUS_KM: f64 = 35.0;

/// Maximum distance (km) from a `cityLocodeMap` city anchor for spatial auto-assignment.
pub const SPATIAL_CITY_MATCH_RADIUS_KM: f64 = 15.0;

/// Maximum distance (km) from an unmatched `places.tsv` municipality to trigger a veto.
pub const DISTINCT_MUNICIPALITY_VETO_MAX_KM: f64 = 5.0;

/// Ratio threshold: veto a locode city match when `VETO_RATIO * dist_unmatched < dist_locode`.
pub const DISTINCT_MUNICIPALITY_VETO_RATIO: f64 = 2.0;

/// NYC outer boroughs that exist in `places.tsv` as separate `city` rows but belong under
/// `New York, NY` (`usnyc`).
const NYC_BOROUGHS: &[&str] = &[
    "Brooklyn, NY",
    "Queens, NY",
    "The Bronx, NY",
    "Staten Island, NY",
];

/// Returns `true` if `city` is a country-level fallback sentinel label.
pub fn is_country_fallback_city(city: &str, configured: &[String]) -> bool {
    city == "United States" || configured.iter().any(|c| c == city)
}

/// Returns the country-level fallback label for `region` based on its ISO country code.
pub fn country_fallback_for_region(
    region: &RegionId,
    region_meta: &IndexMap<RegionId, RegionMetaConfig>,
    configured: &[String],
) -> String {
    let candidate = region_meta
        .get(region)
        .and_then(|meta| match meta.country.as_str() {
            "US" => Some("United States"),
            "CA" => Some("Canada"),
            "JP" => Some("Japan"),
            "CH" => Some("Switzerland"),
            "FR" => Some("France"),
            "DE" => Some("Germany"),
            _ => None,
        });
    if let Some(label) = candidate {
        return label.to_string();
    }
    configured
        .first()
        .cloned()
        .unwrap_or_else(|| "United States".to_string())
}

/// Resolves a station display city to its canonical `/location/<slug>` identifier.
///
/// - Country-fallback labels return `Ok("")` so they never emit a `/location/` page.
/// - When `city_locode_map` is empty (synthetic unit-test configs), falls back to `slugify_city`.
/// - Otherwise resolves to the lowercase UN/LOCODE or returns an error if missing.
pub fn resolve_city_slug(
    city: &str,
    city_locode_map: &IndexMap<String, String>,
    country_fallback_cities: &[String],
) -> Result<String, String> {
    if is_country_fallback_city(city, country_fallback_cities) {
        return Ok(String::new());
    }
    if city_locode_map.is_empty() {
        return Ok(slugify_city(city));
    }
    city_locode_map
        .get(city)
        .map(|code| code.to_ascii_lowercase())
        .ok_or_else(|| format!("City \"{city}\" is missing from cityLocodeMap"))
}

#[derive(Clone, Debug)]
struct CityNode {
    label: String,
    lat: f64,
    lon: f64,
}

impl RTreeObject for CityNode {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_point([self.lat, self.lon])
    }
}

/// Cosine-adjusted bounding box around `(lat, lon)` covering `radius_km`.
fn bbox_envelope(lat: f64, lon: f64, radius_km: f64) -> AABB<[f64; 2]> {
    let dlat = (radius_km / 111.0) * 1.15;
    let cos_lat = lat.to_radians().cos().abs().max(0.05);
    let dlon = dlat / cos_lat;
    AABB::from_corners([lat - dlat, lon - dlon], [lat + dlat, lon + dlon])
}

/// Extracts the regional/country suffix after the last `", "`, if present.
fn label_suffix(label: &str) -> Option<&str> {
    label.rsplit_once(", ").map(|(_, suffix)| suffix.trim())
}

/// Matches a `places.tsv` city row against non-fallback `cityLocodeMap` keys.
///
/// Order: exact label match, diacritic-folded `slugify_city` match, then `<alias>, <suffix>`
/// using the place's own suffix after the last `", "` to avoid cross-region homonyms
/// (e.g., `Berlin, CT` vs `Berlin, Germany` or `Newark, CA` vs `Newark, NJ`).
fn match_place_to_locode_city<'a>(
    place: &GeoPlaceEntryOut,
    exact_keys: &HashMap<&str, &'a str>,
    slug_keys: &HashMap<String, &'a str>,
) -> Option<&'a str> {
    if let Some(&key) = exact_keys.get(place.label.as_str()) {
        return Some(key);
    }
    let place_slug = slugify_city(&place.label);
    if let Some(&key) = slug_keys.get(&place_slug) {
        return Some(key);
    }
    let suffix = label_suffix(&place.label)?;
    if let Some(aliases) = &place.aliases {
        for alias in aliases {
            let candidate = format!("{}, {suffix}", alias.trim());
            if let Some(&key) = exact_keys.get(candidate.as_str()) {
                return Some(key);
            }
            let cand_slug = slugify_city(&candidate);
            if let Some(&key) = slug_keys.get(&cand_slug) {
                return Some(key);
            }
        }
    }
    None
}

/// Spatial index mapping non-fallback `cityLocodeMap` cities to coordinates and
/// tracking unmatched `places.tsv` municipalities for distinct-municipality vetoing.
pub struct CitySpatialIndex {
    city_anchors: HashMap<String, (f64, f64)>,
    locode_city_tree: RTree<CityNode>,
    unmatched_city_tree: RTree<CityNode>,
    boundary_index: Option<AdminBoundaryIndex>,
    city_rollup_rules: BTreeMap<String, BTreeMap<String, String>>,
}

impl CitySpatialIndex {
    /// Builds a spatial city index from `city_locode_map`, optional `places.tsv` entries,
    /// and fallback coordinate centroids gathered from explicit crosswalk / `stopCities` stops.
    pub(crate) fn build(
        city_locode_map: &IndexMap<String, String>,
        country_fallback_cities: &[String],
        places_input: Option<&[GeoPlaceEntryOut]>,
        explicit_city_coords: &HashMap<String, Vec<(f64, f64)>>,
    ) -> Self {
        let mut exact_keys: HashMap<&str, &str> = HashMap::new();
        let mut slug_keys: HashMap<String, &str> = HashMap::new();
        let candidate_keys: Vec<&str> = if city_locode_map.is_empty() {
            // ADR 0021 removed cityLocodeMap from config.cue; seed historical city anchors
            // so DEFAULT_CITY_MAX_RADIUS_KM still guards non-polygon fallbacks in live builds.
            if places_input.is_some() || !explicit_city_coords.is_empty() {
                crate::registry_seed::SEED_CITY_LOCODES
                    .iter()
                    .map(|&(key, _)| key)
                    .collect()
            } else {
                Vec::new()
            }
        } else {
            city_locode_map.keys().map(String::as_str).collect()
        };
        for key in candidate_keys {
            if !is_country_fallback_city(key, country_fallback_cities) {
                exact_keys.insert(key, key);
                slug_keys.entry(slugify_city(key)).or_insert(key);
            }
        }

        let mut city_anchors: HashMap<String, (f64, f64)> = HashMap::new();
        let mut unmatched_nodes: Vec<CityNode> = Vec::new();

        if let Some(places) = places_input {
            for place in places {
                if place.kind != GeoPlaceKind::City || !is_valid_coord(place.lat, place.lon) {
                    continue;
                }
                if let Some(matched_key) =
                    match_place_to_locode_city(place, &exact_keys, &slug_keys)
                {
                    city_anchors
                        .entry(matched_key.to_string())
                        .or_insert((place.lat, place.lon));
                } else {
                    unmatched_nodes.push(CityNode {
                        label: place.label.clone(),
                        lat: place.lat,
                        lon: place.lon,
                    });
                }
            }
        }

        // Fallback anchors from explicit crosswalks / stopCities centroids for cities
        // not matched in places.tsv.
        let mut sorted_cities: BTreeMap<&String, &Vec<(f64, f64)>> = BTreeMap::new();
        for (city, pts) in explicit_city_coords {
            if !is_country_fallback_city(city, country_fallback_cities)
                && exact_keys.contains_key(city.as_str())
                && !city_anchors.contains_key(city)
            {
                sorted_cities.insert(city, pts);
            }
        }
        for (city, pts) in sorted_cities {
            let mut sum_lat = 0.0;
            let mut sum_lon = 0.0;
            let mut count = 0usize;
            for &(lat, lon) in pts {
                if is_valid_coord(lat, lon) {
                    sum_lat += lat;
                    sum_lon += lon;
                    count += 1;
                }
            }
            if count > 0 {
                city_anchors.insert(
                    city.clone(),
                    (sum_lat / count as f64, sum_lon / count as f64),
                );
            }
        }

        let locode_nodes: Vec<CityNode> = city_anchors
            .iter()
            .map(|(label, &(lat, lon))| CityNode {
                label: label.clone(),
                lat,
                lon,
            })
            .collect();

        Self {
            city_anchors,
            locode_city_tree: RTree::bulk_load(locode_nodes),
            unmatched_city_tree: RTree::bulk_load(unmatched_nodes),
            boundary_index: None,
            city_rollup_rules: BTreeMap::new(),
        }
    }

    /// Builds a spatial city index from explicit coordinate centroids only (no `places.tsv`).
    pub fn from_explicit_coords(
        city_locode_map: &IndexMap<String, String>,
        country_fallback_cities: &[String],
        explicit_city_coords: &HashMap<String, Vec<(f64, f64)>>,
    ) -> Self {
        Self::build(
            city_locode_map,
            country_fallback_cities,
            None,
            explicit_city_coords,
        )
    }

    /// Attaches exact WOF administrative polygons and country borough-to-locality rollup rules.
    pub fn with_boundaries(
        mut self,
        boundary_index: AdminBoundaryIndex,
        city_rollup_rules: BTreeMap<String, BTreeMap<String, String>>,
    ) -> Self {
        self.boundary_index = Some(boundary_index);
        self.city_rollup_rules = city_rollup_rules;
        self
    }

    pub fn anchor(&self, city: &str) -> Option<(f64, f64)> {
        self.city_anchors.get(city).copied()
    }

    /// Resolves the city label for an auto-discovered stop.
    ///
    /// 1. Explicit `stopCities` override wins unconditionally.
    /// 2. Exact WOF polygon containment (with country borough-to-locality rollup) when `--boundaries` is loaded.
    /// 3. Concrete `cfg.default_city` is kept if coords are invalid, unanchored, or within 35 km.
    /// 4. Spatial match to nearest non-fallback `cityLocodeMap` city within 15 km unless vetoed
    ///    by a significantly closer unmatched municipality within 5 km.
    /// 5. Country-level fallback (preserving `cfg.default_city` if it is already one).
    pub fn resolve_auto_stop_city(
        &self,
        cfg: &FeedDataConfig,
        explicit_city: Option<&str>,
        lat: f64,
        lon: f64,
        region_meta: &IndexMap<RegionId, RegionMetaConfig>,
        country_fallback_cities: &[String],
    ) -> String {
        if let Some(c) = explicit_city {
            return c.to_string();
        }
        let valid_coord = is_valid_coord(lat, lon);
        if valid_coord {
            if let Some(ref boundaries) = self.boundary_index {
                if let Some(matched) = boundaries.locate(lat, lon) {
                    return apply_city_rollup(matched, &self.city_rollup_rules).to_string();
                }
            }
        }
        if !is_country_fallback_city(&cfg.default_city, country_fallback_cities) {
            if !valid_coord {
                return cfg.default_city.clone();
            }
            match self.city_anchors.get(&cfg.default_city) {
                Some(&(clat, clon)) => {
                    if haversine_km(lat, lon, clat, clon) <= DEFAULT_CITY_MAX_RADIUS_KM {
                        return cfg.default_city.clone();
                    }
                }
                None => return cfg.default_city.clone(),
            }
        }

        if valid_coord {
            if let Some(matched) = self.spatial_match_city(lat, lon) {
                return matched;
            }
        }

        if is_country_fallback_city(&cfg.default_city, country_fallback_cities) {
            cfg.default_city.clone()
        } else {
            country_fallback_for_region(&cfg.region, region_meta, country_fallback_cities)
        }
    }

    fn spatial_match_city(&self, lat: f64, lon: f64) -> Option<String> {
        let envelope = bbox_envelope(lat, lon, SPATIAL_CITY_MATCH_RADIUS_KM);
        let mut best: Option<(f64, &str)> = None;
        for node in self
            .locode_city_tree
            .locate_in_envelope_intersecting(envelope)
        {
            let d = haversine_km(lat, lon, node.lat, node.lon);
            if d > SPATIAL_CITY_MATCH_RADIUS_KM {
                continue;
            }
            let replace = match best {
                None => true,
                Some((bd, bl)) => d < bd || ((d - bd).abs() < 1e-9 && node.label.as_str() < bl),
            };
            if replace {
                best = Some((d, node.label.as_str()));
            }
        }
        let (best_dist, best_city) = best?;

        let veto_env = bbox_envelope(lat, lon, DISTINCT_MUNICIPALITY_VETO_MAX_KM);
        for other in self
            .unmatched_city_tree
            .locate_in_envelope_intersecting(veto_env)
        {
            if best_city == "New York, NY" && NYC_BOROUGHS.contains(&other.label.as_str()) {
                continue;
            }
            let d = haversine_km(lat, lon, other.lat, other.lon);
            if d <= DISTINCT_MUNICIPALITY_VETO_MAX_KM
                && DISTINCT_MUNICIPALITY_VETO_RATIO * d < best_dist
            {
                return None;
            }
        }

        Some(best_city.to_string())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn make_place(
        label: &str,
        region: &str,
        lat: f64,
        lon: f64,
        aliases: &[&str],
    ) -> GeoPlaceEntryOut {
        GeoPlaceEntryOut {
            kind: GeoPlaceKind::City,
            key: slugify_city(label),
            label: label.to_string(),
            region: RegionId::parse(region).unwrap(),
            lat,
            lon,
            aliases: (!aliases.is_empty()).then(|| aliases.iter().map(|s| s.to_string()).collect()),
            population: None,
        }
    }

    fn make_feed(id: &str, region: &str, default_city: &str) -> FeedDataConfig {
        serde_json::from_value(serde_json::json!({
            "id": id,
            "agency": id,
            "file": format!("{id}.zip"),
            "name": id,
            "mode": "RAIL",
            "region": region,
            "defaultCity": default_city,
            "tzOffsetMin": 0,
            "defaultAllowTransfers": true,
            "license": { "name": "Open Data", "url": "https://example.org/terms" },

            "attributionText": "Test",
            "feedKind": "gtfs-static-regular",
            "coverage": { "includedSummary": "", "excludedSummary": "" }
        }))
        .unwrap()
    }

    fn test_fallbacks() -> Vec<String> {
        [
            "United States",
            "Canada",
            "Japan",
            "Switzerland",
            "France",
            "Germany",
        ]
        .into_iter()
        .map(String::from)
        .collect()
    }

    fn test_region_meta() -> IndexMap<RegionId, RegionMetaConfig> {
        let mut m = IndexMap::new();
        for (id, country) in [
            ("nyc", "US"),
            ("switzerland", "CH"),
            ("france", "FR"),
            ("germany", "DE"),
        ] {
            m.insert(
                RegionId::parse(id).unwrap(),
                RegionMetaConfig {
                    label: id.to_string(),
                    country: country.to_string(),
                    order: 1,
                },
            );
        }
        m
    }

    fn test_locodes() -> IndexMap<String, String> {
        let mut m = IndexMap::new();
        for (city, code) in [
            ("United States", "USAMR"),
            ("Switzerland", "CHXXX"),
            ("France", "FRXXX"),
            ("Germany", "DEXXX"),
            ("Zurich, Switzerland", "CHZRH"),
            ("Basel, Switzerland", "CHBSL"),
            ("Geneva, Switzerland", "CHGVA"),
            ("Lausanne, Switzerland", "CHQLS"),
            ("Paris, France", "FRPAR"),
            ("Lyon, France", "FRLYO"),
            ("Berlin, Germany", "DEBER"),
            ("Frankfurt, Germany", "DEFRA"),
            ("Berlin, CT", "USBER"),
            ("New York, NY", "USNYC"),
            ("New Haven, CT", "USNHV"),
            ("Newark, CA", "USNWK"),
            ("Newark, NJ", "USNWK"),
        ] {
            m.insert(city.to_string(), code.to_string());
        }
        m
    }

    fn test_places() -> Vec<GeoPlaceEntryOut> {
        vec![
            make_place(
                "Zürich, Switzerland",
                "switzerland",
                47.3769,
                8.5417,
                &["Zurich"],
            ),
            make_place("Basel, Switzerland", "switzerland", 47.5596, 7.5886, &[]),
            make_place(
                "Genève, Switzerland",
                "switzerland",
                46.2044,
                6.1432,
                &["Geneva"],
            ),
            make_place("Lausanne, Switzerland", "switzerland", 46.5197, 6.6323, &[]),
            make_place("Olten, Switzerland", "switzerland", 47.3500, 7.9039, &[]),
            make_place("Paris, France", "france", 48.8566, 2.3522, &[]),
            make_place("Lyon, France", "france", 45.7640, 4.8357, &[]),
            make_place("Berlin, Germany", "germany", 52.5200, 13.4050, &[]),
            make_place(
                "Frankfurt am Main, Germany",
                "germany",
                50.1109,
                8.6821,
                &["Frankfurt"],
            ),
            make_place("Berlin, CT", "nyc", 41.6215, -72.7457, &[]),
            make_place("New York, NY", "nyc", 40.7128, -74.0060, &[]),
            make_place("Brooklyn, NY", "nyc", 40.6782, -73.9442, &[]),
            make_place("New Haven, CT", "nyc", 41.3083, -72.9279, &[]),
            make_place("West Haven, CT", "nyc", 41.2707, -72.9470, &[]),
            make_place("Newark, CA", "bay-area", 37.5297, -122.0402, &[]),
            make_place("Newark, NJ", "nyc", 40.7357, -74.1724, &[]),
        ]
    }

    #[test]
    fn resolve_city_slug_handles_all_country_fallbacks() {
        let map = test_locodes();
        let fb = test_fallbacks();
        assert_eq!(resolve_city_slug("United States", &map, &fb).unwrap(), "");
        assert_eq!(resolve_city_slug("Switzerland", &map, &fb).unwrap(), "");
        assert_eq!(resolve_city_slug("France", &map, &fb).unwrap(), "");
        assert_eq!(resolve_city_slug("Germany", &map, &fb).unwrap(), "");
        assert_eq!(
            resolve_city_slug("Basel, Switzerland", &map, &fb).unwrap(),
            "chbsl"
        );
        assert!(resolve_city_slug("Unknown, CH", &map, &fb).is_err());
        let empty = IndexMap::new();
        assert_eq!(resolve_city_slug("France", &empty, &fb).unwrap(), "");
        assert_eq!(
            resolve_city_slug("Lyon, France", &empty, &fb).unwrap(),
            "lyon-france"
        );
    }

    #[test]
    fn assigns_european_cities_and_fallbacks_accurately() {
        let fb = test_fallbacks();
        let meta = test_region_meta();
        let idx =
            CitySpatialIndex::build(&test_locodes(), &fb, Some(&test_places()), &HashMap::new());
        let ch = make_feed("ch-sbb", "switzerland", "Switzerland");
        let fr = make_feed("fr-sncf", "france", "France");
        let de = make_feed("de-fernverkehr", "germany", "Germany");

        assert_eq!(
            idx.resolve_auto_stop_city(&ch, None, 47.5546, 7.5956, &meta, &fb),
            "Basel, Switzerland"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&ch, None, 46.2041, 6.1430, &meta, &fb),
            "Geneva, Switzerland"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&ch, None, 46.5206, 6.6305, &meta, &fb),
            "Lausanne, Switzerland"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&ch, None, 47.3519, 7.9077, &meta, &fb),
            "Switzerland"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&fr, None, 45.7485, 4.8258, &meta, &fb),
            "Lyon, France"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&de, None, 50.0531, 8.5702, &meta, &fb),
            "Frankfurt, Germany"
        );
    }

    #[test]
    fn handles_mnr_nyc_radius_and_homonym_isolation() {
        let fb = test_fallbacks();
        let meta = test_region_meta();
        let idx =
            CitySpatialIndex::build(&test_locodes(), &fb, Some(&test_places()), &HashMap::new());
        let mnr = make_feed("mnr", "nyc", "New York, NY");

        // Brooklyn within 35 km of NYC stays NYC (and borough isn't vetoed)
        assert_eq!(
            idx.resolve_auto_stop_city(&mnr, None, 40.6782, -73.9442, &meta, &fb),
            "New York, NY"
        );
        // New Haven-State St (>35 km from NYC) matches New Haven, CT
        assert_eq!(
            idx.resolve_auto_stop_city(&mnr, None, 41.3054, -72.9222, &meta, &fb),
            "New Haven, CT"
        );
        // West Haven is closer to unmatched West Haven, CT than New Haven, CT -> vetoed to US fallback
        assert_eq!(
            idx.resolve_auto_stop_city(&mnr, None, 41.2712, -72.9631, &meta, &fb),
            "United States"
        );

        // Homonym isolation: Berlin, CT and Berlin, Germany stay distinct; Newark, CA and NJ stay distinct
        let berlin_ct = idx.anchor("Berlin, CT").unwrap();
        let berlin_de = idx.anchor("Berlin, Germany").unwrap();
        assert!(haversine_km(berlin_ct.0, berlin_ct.1, berlin_de.0, berlin_de.1) > 5000.0);
        let newark_ca = idx.anchor("Newark, CA").unwrap();
        let newark_nj = idx.anchor("Newark, NJ").unwrap();
        assert!(haversine_km(newark_ca.0, newark_ca.1, newark_nj.0, newark_nj.1) > 3000.0);
    }

    #[test]
    fn empty_city_locode_map_seeds_places_anchors_for_default_city_radius_guard() {
        let fb = test_fallbacks();
        let meta = test_region_meta();
        let idx =
            CitySpatialIndex::build(&IndexMap::new(), &fb, Some(&test_places()), &HashMap::new());
        let vbb = make_feed("de-vbb", "germany", "Berlin, Germany");

        assert!(idx.anchor("Berlin, Germany").is_some());
        assert_eq!(
            idx.resolve_auto_stop_city(&vbb, None, 51.214, 16.169, &meta, &fb),
            "Germany"
        );
        assert_eq!(
            idx.resolve_auto_stop_city(&vbb, None, 52.520, 13.405, &meta, &fb),
            "Berlin, Germany"
        );
    }
}
