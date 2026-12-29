//! Deserializable data pipeline configuration matching CUE-exported `exportedConfig` JSON.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use waitgrade_core::types::{DefaultServiceClass, ModeCode, StationServiceLine};

#[inline]
fn default_true() -> bool {
    true
}

/// Validated kebab-case geographic region identifier (`^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$`).
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(transparent)]
pub struct RegionId(String);

impl RegionId {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_national(&self) -> bool {
        self.0 == "national"
    }

    pub fn national() -> Self {
        Self("national".to_string())
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        let s = raw.trim();
        let bytes = s.as_bytes();
        let valid = !bytes.is_empty()
            && bytes.len() <= 48
            && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
            && (bytes[bytes.len() - 1].is_ascii_lowercase()
                || bytes[bytes.len() - 1].is_ascii_digit())
            && bytes
                .iter()
                .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if valid {
            Ok(Self(s.to_string()))
        } else {
            Err(format!("invalid region id '{raw}'"))
        }
    }
}

impl std::fmt::Display for RegionId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl AsRef<str> for RegionId {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl std::borrow::Borrow<str> for RegionId {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl<'de> Deserialize<'de> for RegionId {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).map_err(serde::de::Error::custom)
    }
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

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BrandingKeyMode {
    #[default]
    RouteId,
    RouteIdLower,
    ShortNameLower,
    LongNameLower,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteBrandingMatch {
    #[serde(default)]
    pub route_ids: Option<Vec<String>>,
    #[serde(default)]
    pub route_short_names: Option<Vec<String>>,
    #[serde(default)]
    pub long_name_contains: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteBrandingRule {
    pub r#match: RouteBrandingMatch,
    pub key: Option<String>,
    pub short_name: Option<String>,
    pub long_name: Option<String>,
    pub color: Option<String>,
    pub text_color: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedBrandingConfig {
    pub key_mode: Option<BrandingKeyMode>,
    pub collapse_key: Option<String>,
    pub default_short_name: Option<String>,
    pub default_long_name: Option<String>,
    pub prefer_long_name: Option<bool>,
    pub short_name_suffix: Option<String>,
    pub strip_short_name_suffixes: Option<Vec<String>>,
    pub strip_long_name_suffixes: Option<Vec<String>>,
    pub title_case_long_name: Option<bool>,
    pub default_color: Option<String>,
    pub default_text_color: Option<String>,
    pub short_name_order: Option<Vec<String>>,
    pub rules: Option<Vec<RouteBrandingRule>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteTierConfig {
    pub slug: String,
    pub name: String,
    pub tagline: String,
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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionMetaConfig {
    pub label: String,
    pub country: String,
    pub order: i32,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageSummaryConfig {
    pub included_summary: String,
    pub excluded_summary: String,
    #[serde(default = "default_true")]
    pub excludes_local_bus: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FrequentBusConfig {
    pub enabled: bool,
    pub min_weekday_trips_per_dir: usize,
    pub max_daytime_headway_min: f64,
    pub daytime_start_min: f64,
    pub daytime_end_min: f64,
    pub opposite_side_pair_max_meters: f64,
}

impl Default for FrequentBusConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            min_weekday_trips_per_dir: 45,
            max_daytime_headway_min: 15.0,
            daytime_start_min: 420.0,
            daytime_end_min: 1140.0,
            opposite_side_pair_max_meters: 75.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedLicense {
    pub name: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spdx: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgencyDataConfig {
    pub id: String,
    pub name: String,
    pub region: RegionId,
    pub website_url: String,
    pub agency_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub public_comment_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub public_comment_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_url: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedDataConfig {
    pub id: String,
    pub agency: String,
    pub file: String,
    pub url: Option<String>,
    pub name: String,
    pub mode: ModeCode,
    pub region: RegionId,
    pub default_city: String,
    pub default_locode: String,
    pub tz_offset_min: i16,
    pub code_prefix: Option<String>,
    #[serde(default = "default_true")]
    pub rail_only: bool,
    pub exclude_route_types: Option<Vec<String>>,
    #[serde(default)]
    pub include_route_ids: Option<Vec<String>>,
    #[serde(default)]
    pub include_route_short_names: Option<Vec<String>>,
    #[serde(default)]
    pub brt_route_ids: Option<Vec<String>>,
    #[serde(default)]
    pub brt_route_id_prefixes: Option<Vec<String>>,
    #[serde(default)]
    pub brt_route_short_names: Option<Vec<String>>,
    #[serde(default)]
    pub frequent_buses: Option<FrequentBusConfig>,
    #[serde(default)]
    #[allow(dead_code)]
    pub auth: Option<FeedAuthConfig>,
    pub merge_transfers: Option<bool>,
    pub merge_directional_stops: Option<bool>,
    pub stop_merges: Option<Vec<StopMergeConfig>>,
    #[serde(default = "default_true")]
    pub auto_index_rail: bool,
    pub default_allow_transfers: bool,
    #[serde(default)]
    pub is_multi_timezone: Option<bool>,
    #[serde(default)]
    pub default_service_class: Option<DefaultServiceClass>,
    #[serde(default)]
    pub transfer_class: Option<waitgrade_core::types::TransferClass>,
    #[serde(default)]
    pub min_guaranteed_conn_min: Option<u16>,
    #[serde(default)]
    pub directional_slash_tokens: Option<Vec<String>>,
    #[serde(default)]
    pub strip_name_suffixes: Option<Vec<String>>,
    #[serde(default)]
    pub branding: Option<FeedBrandingConfig>,
    #[serde(default)]
    pub website_url: Option<String>,
    pub terms_url: String,
    pub license_name: String,
    pub attribution_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<FeedLicense>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
    pub required_disclaimer: Option<String>,
    pub host_provider: Option<String>,
    pub feed_kind: String,
    pub coverage: CoverageSummaryConfig,
    pub route_tiers: Option<Vec<RouteTierConfig>>,
    pub stop_cities: Option<IndexMap<String, String>>,
    pub stop_locodes: Option<IndexMap<String, String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrosswalkStationConfig {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub city: Option<String>,
    pub subtitle: Option<String>,
    pub region: Option<RegionId>,
    pub aliases: Option<Vec<String>>,
    pub is_featured: Option<bool>,
    pub feed_stops: IndexMap<String, FeedStopValue>,
}

/// Per-stop display and featured overrides for single-feed stations without a crosswalk stub.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationOverrideConfig {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub short_name: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub is_featured: Option<bool>,
}

/// Trip or comparison endpoint referencing either a crosswalk code or a `(feed, stop)` selector.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TripEndpoint {
    Code(String),
    FeedStop { feed: String, stop: String },
}

impl std::fmt::Display for TripEndpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Code(code) => f.write_str(code),
            Self::FeedStop { feed, stop } => write!(f, "{feed}:{stop}"),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeaturedTripObject {
    pub origin: TripEndpoint,
    pub dest: TripEndpoint,
    pub comparisons: Option<Vec<[TripEndpoint; 2]>>,
}

pub type FeaturedTripItem = FeaturedTripObject;

impl FeaturedTripObject {
    pub fn origin(&self) -> &TripEndpoint {
        &self.origin
    }

    pub fn dest(&self) -> &TripEndpoint {
        &self.dest
    }

    pub fn comparisons(&self) -> Option<&Vec<[TripEndpoint; 2]>> {
        self.comparisons.as_ref()
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionDataConfig {
    pub region: RegionId,
    pub crosswalks: Vec<CrosswalkStationConfig>,
    #[serde(default)]
    pub station_overrides: Option<IndexMap<String, IndexMap<String, StationOverrideConfig>>>,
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
pub struct CuratedDataConfig {
    pub id: String,
    pub dataset_name: String,
    pub agency_name: String,
    #[serde(default)]
    pub operator_group: Option<String>,
    #[serde(default)]
    pub website_url: Option<String>,
    pub source_kind: String,
    pub timetable_edition: String,
    pub source_url: String,
    pub scope_note: String,
    pub disclaimer: String,
    pub coverage: CoverageSummaryConfig,
    pub region: RegionId,
    pub stations: Option<Vec<CuratedStationConfig>>,
    pub trips: Option<Vec<CuratedTripConfig>>,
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
    #[serde(default)]
    pub transfer_type: Option<u8>,
    #[serde(default)]
    pub guaranteed: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedDataConfig {
    pub target_date: String,
    pub region_meta: IndexMap<RegionId, RegionMetaConfig>,
    #[serde(default)]
    pub city_locode_map: IndexMap<String, String>,
    #[serde(default)]
    pub city_rollup_rules:
        std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>>,
    #[serde(default)]
    pub country_fallback_cities: Vec<String>,
    #[serde(default)]
    pub agencies: Vec<AgencyDataConfig>,
    pub feeds: Vec<FeedDataConfig>,
    pub regions: Vec<RegionDataConfig>,
    pub curated: Vec<CuratedDataConfig>,
    #[serde(default)]
    pub transfers: Vec<TransferOverrideConfig>,
}

impl LoadedDataConfig {
    /// Looks up the owning agency record referenced by `feed.agency`.
    pub fn agency_for_feed(&self, feed: &FeedDataConfig) -> Option<&AgencyDataConfig> {
        self.agencies.iter().find(|a| a.id == feed.agency)
    }
}

pub use waitgrade_core::tiers::{slugify_city, slugify_with_fallback};

pub fn slugify_station_name(name: &str) -> String {
    slugify_with_fallback(name, "station")
}
