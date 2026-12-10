//! Deserializable data pipeline configuration matching CUE-exported `exportedConfig` JSON.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use waitgrade_core::types::{ModeCode, StationServiceLine};

/// Geographic region identifier serialized as kebab-case matching `RegionSpec` in TS.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum RegionId {
    #[serde(rename = "bay-area")]
    BayArea,
    #[serde(rename = "nyc")]
    Nyc,
    #[serde(rename = "chicago")]
    Chicago,
    #[serde(rename = "boston")]
    Boston,
    #[serde(rename = "dc-baltimore")]
    DcBaltimore,
    #[serde(rename = "philadelphia")]
    Philadelphia,
    #[serde(rename = "los-angeles")]
    LosAngeles,
    #[serde(rename = "toronto")]
    Toronto,
    #[serde(rename = "seattle")]
    Seattle,
    #[serde(rename = "montreal")]
    Montreal,
    #[serde(rename = "national")]
    National,
    #[serde(rename = "japan")]
    Japan,
}

/// Station stop mapping supporting either a single GTFS `stop_id` or a list of platform IDs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FeedStopValue {
    One(String),
    Many(Vec<String>),
}

impl FeedStopValue {
    /// Expands either variant into an owned list of raw GTFS stop IDs.
    pub fn as_vec(&self) -> Vec<String> {
        match self {
            Self::One(s) => vec![s.clone()],
            Self::Many(v) => v.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopMergeConfig {
    pub target: String,
    pub aliases: Vec<String>,
    pub name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteTierConfig {
    pub slug: String,
    pub name: String,
    pub tagline: String,
    #[allow(dead_code)]
    pub badge_note: Option<String>,
    pub route_ids: Vec<String>,
    #[serde(default)]
    pub route_names: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedAuthConfig {
    #[allow(dead_code)]
    pub env_var: String,
    #[allow(dead_code)]
    pub header: Option<String>,
    #[allow(dead_code)]
    pub query_param: Option<String>,
    #[allow(dead_code)]
    pub prefix: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedDataConfig {
    pub id: String,
    pub file: String,
    pub url: Option<String>,
    pub name: String,
    pub mode: ModeCode,
    pub region: RegionId,
    pub default_city: String,
    pub default_locode: String,
    pub tz_offset_min: i16,
    pub code_prefix: Option<String>,
    pub rail_only: bool,
    pub exclude_route_types: Option<Vec<String>>,
    #[serde(default)]
    pub include_route_ids: Option<Vec<String>>,
    #[serde(default)]
    pub include_route_short_names: Option<Vec<String>>,
    #[serde(default)]
    pub brt_route_ids: Option<Vec<String>>,
    #[serde(default)]
    pub brt_route_short_names: Option<Vec<String>>,
    #[serde(default)]
    #[allow(dead_code)]
    pub auth: Option<FeedAuthConfig>,
    pub merge_transfers: Option<bool>,
    pub merge_directional_stops: Option<bool>,
    pub stop_merges: Option<Vec<StopMergeConfig>>,
    pub auto_index_rail: Option<bool>,
    pub default_allow_transfers: bool,
    pub agency_name: Option<String>,
    pub agency_url: Option<String>,
    pub terms_url: Option<String>,
    pub license_name: Option<String>,
    pub attribution_text: Option<String>,
    pub required_disclaimer: Option<String>,
    pub host_provider: Option<String>,
    pub feed_kind: Option<String>,
    pub route_tiers: Option<Vec<RouteTierConfig>>,
    pub stop_cities: Option<IndexMap<String, String>>,
    pub stop_locodes: Option<IndexMap<String, String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrosswalkStationConfig {
    pub code: String,
    pub name: String,
    pub city: String,
    pub subtitle: Option<String>,
    pub region: Option<RegionId>,
    pub aliases: Option<Vec<String>>,
    pub is_featured: Option<bool>,
    pub feed_stops: IndexMap<String, FeedStopValue>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeaturedTripObject {
    pub origin: String,
    pub dest: String,
    pub comparisons: Option<Vec<[String; 2]>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum FeaturedTripItem {
    Pair([String; 2]),
    Obj(FeaturedTripObject),
}

impl FeaturedTripItem {
    pub fn origin(&self) -> &str {
        match self {
            Self::Pair([o, _]) => o,
            Self::Obj(o) => &o.origin,
        }
    }

    pub fn dest(&self) -> &str {
        match self {
            Self::Pair([_, d]) => d,
            Self::Obj(o) => &o.dest,
        }
    }

    pub fn comparisons(&self) -> Option<&Vec<[String; 2]>> {
        match self {
            Self::Pair(_) => None,
            Self::Obj(o) => o.comparisons.as_ref(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionDataConfig {
    pub region: RegionId,
    pub crosswalks: Vec<CrosswalkStationConfig>,
    pub featured_trips: Vec<FeaturedTripItem>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiecewiseDepSpec {
    pub start_hm: Option<[f64; 2]>,
    pub end_hm: Option<[f64; 2]>,
    pub blocks: Option<Vec<[f64; 2]>>,
    pub explicit_min: Option<Vec<f64>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedDestinationSpec {
    pub dest_code: Option<String>,
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    pub t_fast_min: f64,
    pub mode: ModeCode,
    pub operator: String,
    pub operator_slug: String,
    pub route_label: String,
    pub note: Option<String>,
    pub is_part_week: Option<bool>,
    pub wd_deps: PiecewiseDepSpec,
    pub wk_deps: PiecewiseDepSpec,
    pub dir_wd_deps: Option<PiecewiseDepSpec>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedStationTripRef {
    pub dest_code: String,
    #[allow(dead_code)]
    pub dest_name: String,
    pub distance_km: f64,
    pub t_fast_min: f64,
    pub mode: ModeCode,
    pub operator: String,
    pub operator_slug: String,
    pub route_label: String,
    pub note: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedStationService {
    pub slug: String,
    pub name: String,
    pub mode: ModeCode,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedStationConfig {
    pub code: String,
    pub name: String,
    pub short_name: Option<String>,
    pub city: String,
    pub subtitle: Option<String>,
    pub region: RegionId,
    pub aliases: Option<Vec<String>>,
    pub is_featured: bool,
    pub weekday_trips: usize,
    pub sample_dates: IndexMap<String, String>,
    pub services: Vec<CuratedStationService>,
    pub service_lines: Option<Vec<StationServiceLine>>,
    pub destinations: Vec<CuratedDestinationSpec>,
    pub trip_refs: Option<Vec<CuratedStationTripRef>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedTripTierSpec {
    pub slug: String,
    pub name: String,
    pub tagline: String,
    pub dur_min: f64,
    pub wd_deps: PiecewiseDepSpec,
    pub wk_deps: PiecewiseDepSpec,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedTripConfig {
    pub origin_code: String,
    pub dest_code: String,
    pub distance_km: f64,
    pub distance_source: String,
    pub operators: Vec<String>,
    pub modes: Vec<ModeCode>,
    pub region: RegionId,
    pub dates: waitgrade_core::types::ServiceDates,
    pub source: String,
    pub tiers: Vec<CuratedTripTierSpec>,
    pub comparisons: Option<Vec<[String; 2]>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedSupplementalDestConfig {
    pub station_code: String,
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    pub dur_min: f64,
    pub operator: String,
    pub operator_slug: String,
    pub mode: ModeCode,
    pub route_label: String,
    pub note: Option<String>,
    pub is_part_week: Option<bool>,
    pub wd_deps: PiecewiseDepSpec,
    pub wk_deps: PiecewiseDepSpec,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedDataConfig {
    pub id: Option<String>,
    pub dataset_name: Option<String>,
    pub source_kind: Option<String>,
    pub timetable_edition: Option<String>,
    pub source_url: Option<String>,
    pub scope_note: Option<String>,
    pub disclaimer: Option<String>,
    pub region: RegionId,
    pub stations: Option<Vec<CuratedStationConfig>>,
    pub trips: Option<Vec<CuratedTripConfig>>,
    pub supplemental_destinations: Option<Vec<CuratedSupplementalDestConfig>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferOverrideConfig {
    pub from_feed: String,
    pub from_stop_id: String,
    pub to_feed: String,
    pub to_stop_id: String,
    pub walk_min: u8,
    pub kind: waitgrade_core::types::TransferKind,
    pub label: Option<String>,
    pub bidirectional: Option<bool>,
    pub blocked: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedDataConfig {
    pub target_date: String,
    pub city_locode_map: IndexMap<String, String>,
    pub feeds: Vec<FeedDataConfig>,
    pub regions: Vec<RegionDataConfig>,
    pub curated: Vec<CuratedDataConfig>,
    #[serde(default)]
    pub transfers: Vec<TransferOverrideConfig>,
}

pub fn slugify_with_fallback(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.chars() {
        let low = ch.to_ascii_lowercase();
        if low == '\'' || low == '’' {
            continue;
        }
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
        fallback.to_string()
    } else {
        out
    }
}

pub fn slugify_city(city: &str) -> String {
    slugify_with_fallback(city, "location")
}

pub fn slugify_station_name(name: &str) -> String {
    slugify_with_fallback(name, "station")
}
