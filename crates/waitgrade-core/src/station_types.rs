use indexmap::IndexMap;
use serde::{Deserialize, Deserializer, Serialize};

use crate::types::{DisplayGrade, DistanceTier, ModeCode, SourceKind};

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationDestinationRow {
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    pub tier: DistanceTier,
    pub dur_min: Option<i64>,
    pub operator: String,
    pub operator_slug: String,
    pub mode: ModeCode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub wd_grade: DisplayGrade,
    #[serde(rename = "wdHEff")]
    pub wd_h_eff: Option<f64>,
    pub we_grade: DisplayGrade,
    #[serde(rename = "weHEff")]
    pub we_h_eff: Option<f64>,
    #[serde(default, rename = "satHEff")]
    pub sat_h_eff: Option<f64>,
    #[serde(default, rename = "sunHEff")]
    pub sun_h_eff: Option<f64>,
    pub wd_count: usize,
    pub we_count: usize,
    pub is_part_week: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_wd_grade: Option<DisplayGrade>,
    #[serde(
        default,
        rename = "directWdHEff",
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub direct_wd_h_eff: Option<Option<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_we_grade: Option<DisplayGrade>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TierWinner {
    pub route: String,
    pub destination: String,
    pub mode: ModeCode,
    pub wd_grade: DisplayGrade,
    #[serde(rename = "wdHEff")]
    pub wd_h_eff: Option<f64>,
    pub we_grade: DisplayGrade,
    #[serde(rename = "weHEff")]
    pub we_h_eff: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BestByTier {
    #[serde(rename = "Urban")]
    pub urban: Option<TierWinner>,
    #[serde(rename = "Regional")]
    pub regional: Option<TierWinner>,
    #[serde(rename = "Inter-City")]
    pub inter_city: Option<TierWinner>,
    #[serde(rename = "Long-Distance")]
    pub long_distance: Option<TierWinner>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BranchPosition {
    Before,
    After,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationServiceBranch {
    pub direction_label: String,
    pub dest_slugs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<BranchPosition>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationServiceLine {
    pub id: String,
    pub operator_slug: String,
    pub operator: String,
    pub mode: ModeCode,
    pub short_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long_name: Option<String>,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    pub wd_trips: usize,
    pub branches: Vec<StationServiceBranch>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationServiceSummary {
    pub slug: String,
    pub name: String,
    pub mode: ModeCode,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationHubSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub code: String,
    pub slug: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short_name: Option<String>,
    pub city: String,
    pub city_slug: String,
    pub location: String,
    #[serde(default)]
    pub source_kind: SourceKind,
    pub services: Vec<StationServiceSummary>,
    pub sample_dates: IndexMap<String, String>,
    pub best_by_tier: BestByTier,
    pub destinations: Vec<StationDestinationRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_lines: Option<Vec<StationServiceLine>>,
}
