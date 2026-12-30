//! Exact point-in-polygon admin-boundary indexing using `rstar` AABB pruning
//! and even-odd ray-casting over GeoJSON `[lon, lat]` MultiPolygon rings.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use rstar::{RTree, RTreeObject, AABB};
use serde::{Deserialize, Serialize};

/// Top-level JSON schema for `.cache/geo/admin-boundaries.json`.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminBoundariesFile {
    pub version: u32,
    pub boundaries: Vec<AdminBoundary>,
}

/// One Who's On First administrative polygon entry.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminBoundary {
    pub wof_id: u64,
    pub label: String,
    pub country: String,
    #[serde(default)]
    pub parent_label: Option<String>,
    /// Bounding box in `[min_lat, min_lon, max_lat, max_lon]` order.
    pub bbox: [f64; 4],
    /// MultiPolygon rings in GeoJSON `[lon, lat]` order (`rings[poly][ring][pt]`).
    /// `ring 0` is the exterior ring; `ring 1..` are interior holes.
    pub rings: Vec<Vec<Vec<[f64; 2]>>>,
}

/// Loads and parses an `admin-boundaries.json` file.
pub fn parse_admin_boundaries_file(path: &Path) -> Result<AdminBoundariesFile, String> {
    let raw = fs::read(path).map_err(|e| format!("read boundaries {}: {e}", path.display()))?;
    serde_json::from_slice(&raw).map_err(|e| format!("parse boundaries {}: {e}", path.display()))
}

/// Returns `true` if `(lat, lon)` lies inside a GeoJSON `[lon, lat]` ring using
/// even-odd ray-casting.
pub fn point_in_ring(lat: f64, lon: f64, ring: &[[f64; 2]]) -> bool {
    let n = ring.len();
    if n < 3 {
        return false;
    }
    let (px, py) = (lon, lat);
    let mut inside = false;
    let mut j = n - 1;
    for i in 0..n {
        let [xi, yi] = ring[i];
        let [xj, yj] = ring[j];
        let crosses = ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi);
        if crosses {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Returns `true` if `(lat, lon)` lies inside at least one polygon's exterior
/// ring and outside all of that polygon's interior hole rings.
pub fn point_in_multipolygon(lat: f64, lon: f64, rings: &[Vec<Vec<[f64; 2]>>]) -> bool {
    rings.iter().any(|poly| {
        let Some(outer) = poly.first() else {
            return false;
        };
        if !point_in_ring(lat, lon, outer) {
            return false;
        }
        !poly[1..].iter().any(|hole| point_in_ring(lat, lon, hole))
    })
}

/// Applies country-scoped borough-to-locality rollup and canonical exonym rules.
///
/// Precedence:
/// 1. Explicit `rules[country][boundary.label]` override.
/// 2. WOF `boundary.parent_label` (automatic borough-to-locality rollup across all
///    countries, disambiguating shared borough names such as French arrondissements
///    or German `Mitte`), passed through `rules[country]` if present.
/// 3. `boundary.label`.
pub fn apply_city_rollup<'a>(
    boundary: &'a AdminBoundary,
    rules: &'a BTreeMap<String, BTreeMap<String, String>>,
) -> &'a str {
    let country_rules = rules.get(&boundary.country);
    if let Some(mapped) = country_rules.and_then(|r| r.get(&boundary.label)) {
        return mapped.as_str();
    }
    if let Some(parent) = boundary
        .parent_label
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        return country_rules
            .and_then(|r| r.get(parent))
            .map(String::as_str)
            .unwrap_or(parent);
    }
    boundary.label.as_str()
}

#[derive(Clone, Debug)]
struct BoundaryNode {
    boundary: AdminBoundary,
    bbox_area: f64,
}

impl RTreeObject for BoundaryNode {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        let [min_lat, min_lon, max_lat, max_lon] = self.boundary.bbox;
        AABB::from_corners([min_lat, min_lon], [max_lat, max_lon])
    }
}

/// `rstar` spatial index over administrative polygons.
#[derive(Clone, Debug)]
pub struct AdminBoundaryIndex {
    tree: RTree<BoundaryNode>,
}

impl AdminBoundaryIndex {
    /// Builds an R-tree index over the provided administrative boundaries.
    pub fn from_boundaries(boundaries: Vec<AdminBoundary>) -> Self {
        let nodes = boundaries
            .into_iter()
            .filter(|b| !b.rings.is_empty())
            .map(|boundary| {
                let [min_lat, min_lon, max_lat, max_lon] = boundary.bbox;
                let bbox_area = ((max_lat - min_lat).max(0.0)) * ((max_lon - min_lon).max(0.0));
                BoundaryNode {
                    boundary,
                    bbox_area,
                }
            })
            .collect();
        Self {
            tree: RTree::bulk_load(nodes),
        }
    }

    /// Loads an `admin-boundaries.json` file and builds its R-tree index.
    pub fn load(path: &Path) -> Result<Self, String> {
        let parsed = parse_admin_boundaries_file(path)?;
        Ok(Self::from_boundaries(parsed.boundaries))
    }

    /// Returns the smallest-bbox matching boundary containing `(lat, lon)`.
    /// Ties are broken deterministically by `wof_id`.
    pub fn locate(&self, lat: f64, lon: f64) -> Option<&AdminBoundary> {
        let query = AABB::from_point([lat, lon]);
        self.tree
            .locate_in_envelope_intersecting(query)
            .filter(|node| {
                let [min_lat, min_lon, max_lat, max_lon] = node.boundary.bbox;
                lat >= min_lat
                    && lat <= max_lat
                    && lon >= min_lon
                    && lon <= max_lon
                    && point_in_multipolygon(lat, lon, &node.boundary.rings)
            })
            .min_by(|a, b| {
                a.bbox_area
                    .total_cmp(&b.bbox_area)
                    .then_with(|| a.boundary.wof_id.cmp(&b.boundary.wof_id))
            })
            .map(|node| &node.boundary)
    }
}
