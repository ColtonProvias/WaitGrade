//! DTO types for Spec §2 Level 3 agency and line report card evaluation.

use serde::{Deserialize, Serialize};

use crate::types::{DisplayGrade, DistanceTier, ModeCode, ServiceDates};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct GradeDistribution {
    #[serde(rename = "A")]
    pub a: usize,
    #[serde(rename = "B")]
    pub b: usize,
    #[serde(rename = "C")]
    pub c: usize,
    #[serde(rename = "D")]
    pub d: usize,
    #[serde(rename = "F")]
    pub f: usize,
    pub dash: usize,
}

impl GradeDistribution {
    pub fn tally(&mut self, grade: DisplayGrade) {
        match grade {
            DisplayGrade::A => self.a += 1,
            DisplayGrade::B => self.b += 1,
            DisplayGrade::C => self.c += 1,
            DisplayGrade::D => self.d += 1,
            DisplayGrade::F => self.f += 1,
            DisplayGrade::Dash => self.dash += 1,
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum DirectionRule {
    Primary,
    Worse,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineStopGradeRow {
    pub order: usize,
    pub stop_slug: String,
    pub stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub stop_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub skip_before: Option<usize>,
    pub wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "wd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub wd_247: bool,
    #[serde(rename = "wdHEff")]
    pub wd_h_eff: Option<f64>,
    pub we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "we247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub we_247: bool,
    #[serde(rename = "weHEff")]
    pub we_h_eff: Option<f64>,
    pub sat_grade: DisplayGrade,
    #[serde(
        default,
        rename = "sat247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub sat_247: bool,
    #[serde(rename = "satHEff")]
    pub sat_h_eff: Option<f64>,
    pub sun_grade: DisplayGrade,
    #[serde(
        default,
        rename = "sun247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub sun_247: bool,
    #[serde(rename = "sunHEff")]
    pub sun_h_eff: Option<f64>,
    pub wd_trips_dir_a: usize,
    pub wd_trips_dir_b: usize,
    pub we_trips: usize,
    pub sat_trips: usize,
    pub sun_trips: usize,
    pub direction_rule: DirectionRule,
    pub is_terminus: bool,
    pub is_major_hub: bool,
    pub is_floor_stop: bool,
    pub excluded_from_floor: bool,
    pub excluded_from_wd_floor: bool,
    pub is_part_week: bool,
    pub is_weekend_cliff: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineDirectionStops {
    pub id: String,
    pub label: String,
    pub terminus_slug: String,
    pub terminus_name: String,
    pub wd_trips: usize,
    pub we_trips: usize,
    pub stop_slugs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineReportSnapshot {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(optional = false))]
    pub entity_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(optional = false))]
    pub agency_entity_id: String,
    pub feed_id: String,
    pub name: String,
    pub agency_name: String,
    pub region: String,
    pub line_slug: String,
    pub short_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub long_name: Option<String>,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text_color: Option<String>,
    pub mode: ModeCode,
    pub feed_kind: String,
    pub dates: ServiceDates,
    pub tier: DistanceTier,
    pub route_length_km: f64,
    pub tier_distance_km: f64,
    pub stop_count: usize,
    pub regular_stop_count: usize,
    pub excluded_stop_count: usize,
    pub wd_excluded_stop_count: usize,
    pub part_week_stop_count: usize,
    pub hubs_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "hubsWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub hubs_wd_247: bool,
    #[serde(rename = "hubsWdHEff")]
    pub hubs_wd_h_eff: Option<f64>,
    pub hubs_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "hubsWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub hubs_we_247: bool,
    #[serde(rename = "hubsWeHEff")]
    pub hubs_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hubs_label: Option<String>,
    pub floor_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "floorWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub floor_wd_247: bool,
    #[serde(rename = "floorWdHEff")]
    pub floor_wd_h_eff: Option<f64>,
    pub floor_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "floorWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub floor_we_247: bool,
    #[serde(rename = "floorWeHEff")]
    pub floor_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub floor_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub floor_stop_slug: Option<String>,
    pub equity_spread: u8,
    pub peak_midday_skew: Option<f64>,
    pub peak_wd_grade: DisplayGrade,
    pub midday_wd_grade: DisplayGrade,
    pub is_weekend_cliff: bool,
    pub station_distribution: GradeDistribution,
    pub directions: Vec<LineDirectionStops>,
    pub stops: Vec<LineStopGradeRow>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgencyLineSummary {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(optional = false))]
    pub entity_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub feed_id: String,
    pub line_slug: String,
    pub short_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub long_name: Option<String>,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text_color: Option<String>,
    pub mode: ModeCode,
    pub sort_rank: u16,
    pub tier: DistanceTier,
    pub route_length_km: f64,
    pub tier_distance_km: f64,
    pub stop_count: usize,
    pub regular_stop_count: usize,
    pub excluded_stop_count: usize,
    pub part_week_stop_count: usize,
    pub hubs_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "hubsWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub hubs_wd_247: bool,
    #[serde(rename = "hubsWdHEff")]
    pub hubs_wd_h_eff: Option<f64>,
    pub hubs_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "hubsWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub hubs_we_247: bool,
    #[serde(rename = "hubsWeHEff")]
    pub hubs_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub hubs_label: Option<String>,
    pub floor_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "floorWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub floor_wd_247: bool,
    #[serde(rename = "floorWdHEff")]
    pub floor_wd_h_eff: Option<f64>,
    pub floor_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "floorWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub floor_we_247: bool,
    #[serde(rename = "floorWeHEff")]
    pub floor_we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub floor_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub floor_stop_slug: Option<String>,
    pub equity_spread: u8,
    pub peak_midday_skew: Option<f64>,
    pub peak_wd_grade: DisplayGrade,
    pub midday_wd_grade: DisplayGrade,
    pub is_weekend_cliff: bool,
    pub is_part_week: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgencyReportHealth {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub checked_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub compiled_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub last_modified: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub consecutive_failures: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AgencyReportSnapshot {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(optional = false))]
    pub entity_id: String,
    pub feed_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub feed_ids: Vec<String>,
    pub name: String,
    pub agency_name: String,
    pub region: String,
    pub mode: ModeCode,
    pub modes: Vec<ModeCode>,
    pub feed_kind: String,
    pub dates: ServiceDates,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub calendar_end_date: Option<String>,
    pub station_count: usize,
    pub line_count: usize,
    pub weekend_cliff_count: usize,
    pub equity_spread_count: usize,
    pub median_hubs_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "medianHubsWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub median_hubs_wd_247: bool,
    #[serde(rename = "medianHubsWdHEff")]
    pub median_hubs_wd_h_eff: Option<f64>,
    pub median_hubs_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "medianHubsWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub median_hubs_we_247: bool,
    #[serde(rename = "medianHubsWeHEff")]
    pub median_hubs_we_h_eff: Option<f64>,
    pub median_floor_wd_grade: DisplayGrade,
    #[serde(
        default,
        rename = "medianFloorWd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub median_floor_wd_247: bool,
    #[serde(rename = "medianFloorWdHEff")]
    pub median_floor_wd_h_eff: Option<f64>,
    pub median_floor_we_grade: DisplayGrade,
    #[serde(
        default,
        rename = "medianFloorWe247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub median_floor_we_247: bool,
    #[serde(rename = "medianFloorWeHEff")]
    pub median_floor_we_h_eff: Option<f64>,
    pub station_distribution: GradeDistribution,
    pub lines: Vec<AgencyLineSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub health: Option<AgencyReportHealth>,
}

pub struct AgencyReportInput<'a> {
    pub agency_name: &'a str,
    pub region: &'a str,
    pub modes: Vec<ModeCode>,
    pub feed_kind: &'a str,
    pub station_count: Option<usize>,
    pub station_distribution: Option<GradeDistribution>,
    pub health: Option<AgencyReportHealth>,
}

pub struct LineReportInput<'a> {
    pub entity_id: &'a str,
    pub agency_entity_id: &'a str,
    pub line_slug: &'a str,
    pub agency_name: &'a str,
    pub region: &'a str,
    pub feed_kind: &'a str,
}

pub struct AgencyReportBundle {
    pub agency: AgencyReportSnapshot,
    pub lines: Vec<LineReportSnapshot>,
}
