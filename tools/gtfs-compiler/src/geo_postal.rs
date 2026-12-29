//! Postal prefix extraction and region index aggregation for geo lookup files.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use indexmap::IndexMap;

use crate::config::{RegionId, RegionMetaConfig};

/// Finalized postal lookup maps written to `geo/index.json`.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct GeoPostalMaps {
    pub zip3_to_region: BTreeMap<String, RegionId>,
    pub fsa1_to_regions: BTreeMap<String, Vec<RegionId>>,
    pub postal_prefix_to_regions: BTreeMap<String, Vec<RegionId>>,
}

/// Accumulates per-region postal entries before resolving winner maps.
#[derive(Debug, Default)]
pub struct GeoPostalIndex {
    zip3_counts: BTreeMap<String, HashMap<RegionId, usize>>,
    fsa1_sets: BTreeMap<String, BTreeSet<RegionId>>,
    postal_prefix_sets: BTreeMap<String, BTreeSet<RegionId>>,
}

impl GeoPostalIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a single place entry into the appropriate postal lookup table.
    ///
    /// Only US 5-digit `zip` rows contribute to `zip3_counts`; non-US `zip` rows
    /// are routed to `postal_prefix_sets` as defense-in-depth so international
    /// postal codes never shadow US ZIP3 buckets.
    pub fn record_place(&mut self, kind: &str, key: &str, region: &RegionId, is_us: bool) {
        match kind {
            "zip" => {
                if is_us && key.len() == 5 && key.bytes().all(|b| b.is_ascii_digit()) {
                    let zip3 = key[..3].to_string();
                    *self
                        .zip3_counts
                        .entry(zip3)
                        .or_default()
                        .entry(region.clone())
                        .or_insert(0) += 1;
                } else if !is_us {
                    if let Some(prefix) = extract_postal_prefix(key) {
                        self.postal_prefix_sets
                            .entry(prefix)
                            .or_default()
                            .insert(region.clone());
                    }
                }
            }
            "fsa" => {
                if let Some(first) = key.chars().next() {
                    if first.is_ascii_alphabetic() {
                        self.fsa1_sets
                            .entry(first.to_ascii_uppercase().to_string())
                            .or_default()
                            .insert(region.clone());
                    }
                }
            }
            "postal" => {
                if let Some(prefix) = extract_postal_prefix(key) {
                    self.postal_prefix_sets
                        .entry(prefix)
                        .or_default()
                        .insert(region.clone());
                }
            }
            _ => {}
        }
    }

    /// Resolves accumulated counts and sets into sorted lookup maps.
    pub fn finish(self) -> GeoPostalMaps {
        let mut zip3_to_region = BTreeMap::new();
        for (zip3, counts) in self.zip3_counts {
            if let Some((winner, _)) = counts.iter().max_by(|(ra, ca), (rb, cb)| {
                ca.cmp(cb)
                    .then_with(|| rb.is_national().cmp(&ra.is_national()))
                    .then_with(|| rb.as_str().cmp(ra.as_str()))
            }) {
                zip3_to_region.insert(zip3, winner.clone());
            }
        }

        let fsa1_to_regions = self
            .fsa1_sets
            .into_iter()
            .map(|(fsa1, set)| (fsa1, set.into_iter().collect()))
            .collect();

        let postal_prefix_to_regions = self
            .postal_prefix_sets
            .into_iter()
            .map(|(prefix, set)| (prefix, set.into_iter().collect()))
            .collect();

        GeoPostalMaps {
            zip3_to_region,
            fsa1_to_regions,
            postal_prefix_to_regions,
        }
    }
}

/// Returns `true` when `region` is configured as US (or absent from `region_meta`).
pub fn is_us_region(region: &RegionId, region_meta: &IndexMap<RegionId, RegionMetaConfig>) -> bool {
    region_meta
        .get(region)
        .map(|m| m.country.eq_ignore_ascii_case("US"))
        .unwrap_or(true)
}

/// Extracts a collision-free lookup key for international `postal` entries.
///
/// - Japan `NNN-NNNN` emits `NNN-` (matches `JP_EMBEDDED_RE` lookup).
/// - 4-digit and 5-digit numeric codes emit the full code so they never shadow US ZIP3.
/// - Netherlands `NNNN AA` emits the 4-digit prefix.
/// - Leading-alpha codes (e.g. UK) emit up to 2 uppercase ASCII letters.
/// - Other numeric codes emit up to 3 leading digits when length >= 2.
pub fn extract_postal_prefix(raw_key: &str) -> Option<String> {
    let trimmed = raw_key.trim();
    if trimmed.is_empty() {
        return None;
    }

    let bytes = trimmed.as_bytes();
    // Japan NNN-NNNN -> "NNN-"
    if bytes.len() == 8
        && bytes[..3].iter().all(u8::is_ascii_digit)
        && bytes[3] == b'-'
        && bytes[4..].iter().all(u8::is_ascii_digit)
    {
        return Some(format!("{}-", &trimmed[..3]));
    }

    // Full 4-digit (e.g. CH) or 5-digit (e.g. FR, DE) numeric postal codes
    if (bytes.len() == 4 || bytes.len() == 5) && bytes.iter().all(u8::is_ascii_digit) {
        return Some(trimmed.to_string());
    }

    // Netherlands NNNN AA (optional single space) -> "NNNN"
    if bytes.len() >= 6 && bytes[..4].iter().all(u8::is_ascii_digit) {
        let rest = &bytes[4..];
        let letters = if rest.first() == Some(&b' ') {
            &rest[1..]
        } else {
            rest
        };
        if letters.len() == 2 && letters.iter().all(u8::is_ascii_alphabetic) {
            return Some(trimmed[..4].to_string());
        }
    }

    let clean: String = trimmed
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let first = clean.chars().next()?;
    if first.is_ascii_alphabetic() {
        let prefix: String = clean
            .chars()
            .take_while(char::is_ascii_alphabetic)
            .take(2)
            .collect();
        (!prefix.is_empty()).then_some(prefix)
    } else if first.is_ascii_digit() {
        let prefix: String = clean
            .chars()
            .take_while(char::is_ascii_digit)
            .take(3)
            .collect();
        (prefix.len() >= 2).then_some(prefix)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rid(s: &str) -> RegionId {
        RegionId::parse(s).unwrap()
    }

    #[test]
    fn extracts_collision_free_international_prefixes() {
        assert_eq!(extract_postal_prefix("100-0005").as_deref(), Some("100-"));
        assert_eq!(extract_postal_prefix("1003").as_deref(), Some("1003"));
        assert_eq!(extract_postal_prefix("8001").as_deref(), Some("8001"));
        assert_eq!(extract_postal_prefix("75001").as_deref(), Some("75001"));
        assert_eq!(extract_postal_prefix("10117").as_deref(), Some("10117"));
        assert_eq!(extract_postal_prefix("1012 AB").as_deref(), Some("1012"));
        assert_eq!(extract_postal_prefix("1012AB").as_deref(), Some("1012"));
        assert_eq!(extract_postal_prefix("SW1A 1AA").as_deref(), Some("SW"));
        assert_eq!(extract_postal_prefix("EC1A").as_deref(), Some("EC"));
        assert_eq!(extract_postal_prefix("E1 6AN").as_deref(), Some("E"));
        assert_eq!(extract_postal_prefix("123456").as_deref(), Some("123"));
        assert_eq!(extract_postal_prefix("12").as_deref(), Some("12"));
        assert_eq!(extract_postal_prefix("1"), None);
        assert_eq!(extract_postal_prefix("   "), None);
    }

    #[test]
    fn routes_non_us_zip_rows_away_from_zip3() {
        let mut idx = GeoPostalIndex::new();
        idx.record_place("zip", "10001", &rid("nyc"), true);
        idx.record_place("zip", "1003", &rid("switzerland"), false);
        idx.record_place("zip", "100-0005", &rid("japan"), false);
        idx.record_place("postal", "10117", &rid("germany"), false);
        idx.record_place("postal", "75001", &rid("france"), false);
        idx.record_place("fsa", "M5V", &rid("toronto"), false);

        let maps = idx.finish();
        assert_eq!(maps.zip3_to_region.get("100"), Some(&rid("nyc")));
        assert_eq!(maps.zip3_to_region.get("101"), None);
        assert_eq!(
            maps.postal_prefix_to_regions.get("1003"),
            Some(&vec![rid("switzerland")])
        );
        assert_eq!(
            maps.postal_prefix_to_regions.get("100-"),
            Some(&vec![rid("japan")])
        );
        assert_eq!(
            maps.postal_prefix_to_regions.get("10117"),
            Some(&vec![rid("germany")])
        );
        assert_eq!(
            maps.postal_prefix_to_regions.get("75001"),
            Some(&vec![rid("france")])
        );
        assert_eq!(maps.fsa1_to_regions.get("M"), Some(&vec![rid("toronto")]));
    }
}
