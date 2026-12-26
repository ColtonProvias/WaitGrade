//! Systematic spatial + diacritic-normalized cross-feed rail station deduplication.
//!
//! Runs after auto-discovery (Step C) and before alias population / shard rebuilding (Step D),
//! merging duplicate rail stations from disjoint feeds within 150 m while keeping explicit
//! crosswalk/curated indices intact and preserving append-only UUID redirects.

use std::collections::{BTreeSet, HashMap, HashSet};

use rstar::{RTree, RTreeObject, AABB};
use waitgrade_core::headway::haversine_km;
use waitgrade_core::service_lines::is_valid_coord;
use waitgrade_core::types::ModeCode;

use crate::assemble::RegistryEntry;
use crate::config::FeedDataConfig;
use crate::crosswalk_match::StopCityLookup;
use crate::registry::EntityRegistry;
use crate::registry_guard::normalize_station_name_for_match;

/// Maximum Haversine distance (meters) between two disjoint-feed rail stations to auto-merge.
pub const CROSS_FEED_RAIL_DEDUP_MAX_METERS: f64 = 150.0;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CrossFeedDedupStats {
    pub merged_stations: usize,
    pub merged_clusters: usize,
}

/// Normalizes a station name for cross-feed rail deduplication.
///
/// Builds on [`normalize_station_name_for_match`] (preserving non-Latin scripts such as CJK,
/// folding Latin diacritics, and collapsing punctuation/hyphens) and additionally folds German
/// umlaut digraphs (`ae` -> `a`, `oe` -> `o`, `ue` -> `u`) so `Zürich HB`, `Zuerich HB`, and
/// `Zurich HB` normalize to the same key.
pub fn normalize_station_name_for_cross_feed(name: &str) -> String {
    let base = normalize_station_name_for_match(name);
    let mut out = String::with_capacity(base.len());
    let mut chars = base.chars().peekable();
    while let Some(ch) = chars.next() {
        match (ch, chars.peek().copied()) {
            ('a', Some('e')) => {
                chars.next();
                out.push('a');
            }
            ('o', Some('e')) => {
                chars.next();
                out.push('o');
            }
            ('u', Some('e')) => {
                chars.next();
                out.push('u');
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Returns `true` when two station names match under cross-feed normalization and are non-empty.
pub fn cross_feed_station_names_match(a: &str, b: &str) -> bool {
    let na = normalize_station_name_for_cross_feed(a);
    let nb = normalize_station_name_for_cross_feed(b);
    !na.is_empty() && na == nb
}

#[derive(Clone, Copy)]
struct SpatialStationNode {
    idx: usize,
    lat: f64,
    lon: f64,
}

impl RTreeObject for SpatialStationNode {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_point([self.lat, self.lon])
    }
}

fn is_rail_eligible(entry: &RegistryEntry) -> bool {
    entry.modes.iter().any(|m| {
        matches!(
            m,
            ModeCode::Rail | ModeCode::Hsr | ModeCode::Metro | ModeCode::Lrt
        )
    })
}

fn has_intercity_or_regional_rail(entry: &RegistryEntry) -> bool {
    entry
        .modes
        .iter()
        .any(|m| matches!(m, ModeCode::Rail | ModeCode::Hsr))
}

fn average_station_coords(
    entry: &RegistryEntry,
    stop_coords: &HashMap<(String, String), (f64, f64)>,
) -> Option<(f64, f64)> {
    let mut sum_lat = 0.0;
    let mut sum_lon = 0.0;
    let mut count = 0usize;
    for (fid, sids) in &entry.feed_stops {
        for sid in sids {
            if let Some(&(lat, lon)) = stop_coords.get(&(fid.clone(), sid.clone())) {
                if is_valid_coord(lat, lon) {
                    sum_lat += lat;
                    sum_lon += lon;
                    count += 1;
                }
            }
        }
    }
    if count == 0 {
        None
    } else {
        Some((sum_lat / count as f64, sum_lon / count as f64))
    }
}

fn infer_uic_country(stop_id: &str) -> Option<&'static str> {
    if stop_id.starts_with("Parentch:") {
        return Some("switzerland");
    }
    let rest = stop_id
        .strip_prefix("StopArea:OCE")
        .or_else(|| stop_id.strip_prefix("StopPoint:OCE"))
        .or_else(|| stop_id.strip_prefix("Parent"))
        .unwrap_or(stop_id);
    if rest.len() >= 2 && rest.as_bytes()[0].is_ascii_digit() && rest.as_bytes()[1].is_ascii_digit()
    {
        match &rest[..2] {
            "80" => return Some("germany"),
            "85" => return Some("switzerland"),
            "87" => return Some("france"),
            _ => {}
        }
    }
    None
}

fn entry_has_domestic_uic_match(entry: &RegistryEntry) -> bool {
    let region_str = entry.region.as_str();
    entry
        .feed_stops
        .values()
        .flat_map(|sids| sids.iter())
        .any(|sid| infer_uic_country(sid) == Some(region_str))
}

fn entry_is_us_national_only(entry: &RegistryEntry) -> bool {
    entry.region.as_str() == "us-national"
        || (!entry.feed_stops.is_empty() && entry.feed_stops.keys().all(|fid| fid == "amtrak"))
}

fn entry_has_explicit_stop_city(
    entry: &RegistryEntry,
    stop_city_lookups: &HashMap<&str, StopCityLookup<'_>>,
) -> bool {
    for (fid, sids) in &entry.feed_stops {
        let Some(lookup) = stop_city_lookups.get(fid.as_str()) else {
            continue;
        };
        for sid in sids {
            if lookup.resolve(sid, &entry.name, &entry.name).is_some() {
                return true;
            }
        }
    }
    false
}

struct UnionFind {
    parent: Vec<usize>,
    has_explicit: Vec<bool>,
    feeds: Vec<BTreeSet<String>>,
}

impl UnionFind {
    fn new(registry: &[RegistryEntry], explicit_station_count: usize) -> Self {
        let n = registry.len();
        let parent = (0..n).collect();
        let has_explicit = (0..n).map(|i| i < explicit_station_count).collect();
        let feeds = registry
            .iter()
            .map(|e| e.feed_stops.keys().cloned().collect())
            .collect();
        Self {
            parent,
            has_explicit,
            feeds,
        }
    }

    fn find(&mut self, mut x: usize) -> usize {
        while self.parent[x] != x {
            self.parent[x] = self.parent[self.parent[x]];
            x = self.parent[x];
        }
        x
    }

    fn try_union(&mut self, a: usize, b: usize) -> bool {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra == rb {
            return false;
        }
        if self.has_explicit[ra] && self.has_explicit[rb] {
            return false;
        }
        if !self.feeds[ra].is_disjoint(&self.feeds[rb]) {
            return false;
        }
        let (keep, drop) = if self.has_explicit[ra] {
            (ra, rb)
        } else if self.has_explicit[rb] {
            (rb, ra)
        } else if ra < rb {
            (ra, rb)
        } else {
            (rb, ra)
        };
        self.parent[drop] = keep;
        self.has_explicit[keep] |= self.has_explicit[drop];
        let moved = std::mem::take(&mut self.feeds[drop]);
        self.feeds[keep].extend(moved);
        true
    }
}

/// Deduplicates rail stations across disjoint feeds within [`CROSS_FEED_RAIL_DEDUP_MAX_METERS`]
/// whose names match under [`cross_feed_station_names_match`], updating `feed_stop_to_slug`,
/// `entity_registry` retired-UUID redirects, `idx_by_slug`, and `idx_by_code`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn deduplicate_cross_feed_rail_stations(
    registry: &mut Vec<RegistryEntry>,
    explicit_station_count: usize,
    feeds: &[FeedDataConfig],
    stop_coords: &HashMap<(String, String), (f64, f64)>,
    feed_stop_to_slug: &mut HashMap<String, String>,
    entity_registry: &mut EntityRegistry,
    idx_by_slug: &mut HashMap<String, usize>,
    idx_by_code: &mut HashMap<String, usize>,
) -> CrossFeedDedupStats {
    let mut nodes = Vec::new();
    let mut coords_by_idx: HashMap<usize, (f64, f64)> = HashMap::new();
    let mut norm_by_idx: HashMap<usize, String> = HashMap::new();
    for (idx, entry) in registry.iter().enumerate() {
        if !is_rail_eligible(entry) || entry.feed_stops.is_empty() {
            continue;
        }
        let Some((lat, lon)) = average_station_coords(entry, stop_coords) else {
            continue;
        };
        let norm = normalize_station_name_for_cross_feed(&entry.name);
        if norm.is_empty() {
            continue;
        }
        nodes.push(SpatialStationNode { idx, lat, lon });
        coords_by_idx.insert(idx, (lat, lon));
        norm_by_idx.insert(idx, norm);
    }

    if nodes.len() < 2 {
        return CrossFeedDedupStats::default();
    }

    let tree = RTree::bulk_load(nodes.clone());
    let mut candidates: Vec<(bool, u64, String, String, usize, usize)> = Vec::new();
    let mut seen_pairs: HashSet<(usize, usize)> = HashSet::new();
    let dlat = (CROSS_FEED_RAIL_DEDUP_MAX_METERS / 111_000.0) * 1.15;

    for node in &nodes {
        let cos_lat = node.lat.to_radians().cos().abs().max(0.05);
        let dlon = dlat / cos_lat;
        let envelope = AABB::from_corners(
            [node.lat - dlat, node.lon - dlon],
            [node.lat + dlat, node.lon + dlon],
        );
        let norm_i = &norm_by_idx[&node.idx];

        for other in tree.locate_in_envelope_intersecting(envelope) {
            if other.idx == node.idx {
                continue;
            }
            let (i, j) = if node.idx < other.idx {
                (node.idx, other.idx)
            } else {
                (other.idx, node.idx)
            };
            if i < explicit_station_count && j < explicit_station_count {
                continue;
            }
            if !seen_pairs.insert((i, j)) {
                continue;
            }
            if norm_by_idx.get(&other.idx) != Some(norm_i) {
                continue;
            }
            if !has_intercity_or_regional_rail(&registry[i])
                && !has_intercity_or_regional_rail(&registry[j])
            {
                continue;
            }
            let feeds_i: HashSet<&String> = registry[i].feed_stops.keys().collect();
            if registry[j].feed_stops.keys().any(|f| feeds_i.contains(f)) {
                continue;
            }
            let (lat_i, lon_i) = coords_by_idx[&i];
            let (lat_j, lon_j) = coords_by_idx[&j];
            let dist_m = haversine_km(lat_i, lon_i, lat_j, lon_j) * 1000.0;
            if dist_m > CROSS_FEED_RAIL_DEDUP_MAX_METERS {
                continue;
            }
            let has_explicit = i < explicit_station_count || j < explicit_station_count;
            let dist_mm = (dist_m * 1000.0).round() as u64;
            let (slug_a, slug_b) = if registry[i].slug <= registry[j].slug {
                (registry[i].slug.clone(), registry[j].slug.clone())
            } else {
                (registry[j].slug.clone(), registry[i].slug.clone())
            };
            candidates.push((!has_explicit, dist_mm, slug_a, slug_b, i, j));
        }
    }

    if candidates.is_empty() {
        return CrossFeedDedupStats::default();
    }

    candidates.sort();
    let mut uf = UnionFind::new(registry, explicit_station_count);
    for (_, _, _, _, i, j) in candidates {
        uf.try_union(i, j);
    }

    let mut clusters: HashMap<usize, Vec<usize>> = HashMap::new();
    for idx in 0..registry.len() {
        let root = uf.find(idx);
        clusters.entry(root).or_default().push(idx);
    }

    let stop_city_lookups: HashMap<&str, StopCityLookup<'_>> = feeds
        .iter()
        .filter_map(|cfg| {
            cfg.stop_cities
                .as_ref()
                .map(|m| (cfg.id.as_str(), StopCityLookup::from_map(m)))
        })
        .collect();

    let mut removed = vec![false; registry.len()];
    let mut stats = CrossFeedDedupStats::default();
    let mut cluster_roots: Vec<usize> = clusters
        .iter()
        .filter(|(_, members)| members.len() >= 2)
        .map(|(&root, _)| root)
        .collect();
    cluster_roots.sort();

    for root in cluster_roots {
        let mut members = clusters.remove(&root).unwrap_or_default();
        if members.len() < 2 {
            continue;
        }
        members.sort_by_key(|&idx| {
            let entry = &registry[idx];
            let explicit_rank = if idx < explicit_station_count {
                0u8
            } else {
                1u8
            };
            let city_rank = if entry_has_explicit_stop_city(entry, &stop_city_lookups) {
                0u8
            } else {
                1u8
            };
            let domestic_rank = if entry_has_domestic_uic_match(entry) {
                0u8
            } else {
                1u8
            };
            let national_rank = if entry_is_us_national_only(entry) {
                1u8
            } else {
                0u8
            };
            let first_feed = entry.feed_stops.keys().next().cloned().unwrap_or_default();
            (
                explicit_rank,
                city_rank,
                domestic_rank,
                national_rank,
                first_feed,
                entry.slug.clone(),
            )
        });

        let survivor_idx = members[0];
        let survivor_slug = registry[survivor_idx].slug.clone();
        let mut absorbed_indices = members[1..].to_vec();
        absorbed_indices.sort_by(|&a, &b| registry[a].slug.cmp(&registry[b].slug));

        for abs_idx in absorbed_indices {
            let absorbed = registry[abs_idx].clone();
            removed[abs_idx] = true;
            stats.merged_stations += 1;

            let survivor = &mut registry[survivor_idx];
            if survivor.city_slug.is_empty() && !absorbed.city_slug.is_empty() {
                survivor.city = absorbed.city.clone();
                survivor.city_slug = absorbed.city_slug.clone();
                survivor.location = match survivor.location.split_once(" · ") {
                    Some((_, suffix)) => format!("{} · {suffix}", survivor.city),
                    None => absorbed.location.clone(),
                };
            }
            for (fid, sids) in &absorbed.feed_stops {
                let target = survivor.feed_stops.entry(fid.clone()).or_default();
                for sid in sids {
                    if !target.contains(sid) {
                        target.push(sid.clone());
                    }
                    feed_stop_to_slug.insert(format!("{fid}:{sid}"), survivor_slug.clone());
                }
                target.sort();
            }
            survivor.services.extend(absorbed.services);
            survivor.modes.extend(absorbed.modes);
            entity_registry.record_merged_station_redirect(&survivor_slug, &absorbed.slug);
        }
        stats.merged_clusters += 1;
    }

    if stats.merged_stations > 0 {
        let mut kept_idx = 0usize;
        registry.retain(|_| {
            let keep = !removed[kept_idx];
            kept_idx += 1;
            keep
        });
        idx_by_slug.clear();
        idx_by_code.clear();
        for (idx, entry) in registry.iter().enumerate() {
            idx_by_slug.insert(entry.slug.clone(), idx);
            idx_by_code.entry(entry.code.clone()).or_insert(idx);
        }
        println!(
            "[dedup] Merged {} duplicate cross-feed rail station(s) into {} canonical station(s)",
            stats.merged_stations, stats.merged_clusters
        );
    }

    stats
}

/// Populates lookup aliases in strict priority order:
/// 1. Crosswalk & curated explicit legacy slugs / UN/LOCODEs / operator codes
/// 2. Auto-indexed legacy slugs / UN/LOCODEs / operator codes
/// 3. Name slugs (unclaimed only)
pub(crate) fn populate_registry_aliases(
    registry: &mut [RegistryEntry],
    explicit_station_count: usize,
    entity_registry: &EntityRegistry,
    claimed_aliases: &mut HashSet<String>,
) {
    use crate::registry::AliasNamespace;
    for (pass, slice) in [
        (0u8, 0..explicit_station_count),
        (1u8, explicit_station_count..registry.len()),
        (2u8, 0..registry.len()),
    ] {
        for idx in slice {
            let canonical_id = registry[idx].slug.clone();
            let rec_aliases: Vec<(AliasNamespace, String)> = entity_registry
                .record(&canonical_id)
                .map(|r| {
                    r.aliases
                        .iter()
                        .map(|a| (a.namespace, a.value.clone()))
                        .collect()
                })
                .unwrap_or_default();
            let entry = &mut registry[idx];
            for (ns, val) in rec_aliases {
                let include = match pass {
                    0 | 1 => matches!(
                        ns,
                        AliasNamespace::LegacySlug
                            | AliasNamespace::UnlocodeStation
                            | AliasNamespace::OperatorCode
                    ),
                    _ => ns == AliasNamespace::NameSlug,
                };
                if include {
                    let clean = val.trim().to_ascii_lowercase();
                    if !clean.is_empty()
                        && clean != entry.slug
                        && claimed_aliases.insert(clean.clone())
                    {
                        entry.aliases.insert(clean);
                    }
                }
            }
        }
    }
}
