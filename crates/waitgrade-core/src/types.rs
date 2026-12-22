use indexmap::IndexMap;
use serde::de::{self, SeqAccess, Visitor};
use serde::ser::SerializeTuple;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;

use crate::schedule_shard_capnp;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum DistanceTier {
    #[serde(rename = "Urban")]
    Urban,
    #[serde(rename = "Regional")]
    Regional,
    #[serde(rename = "Inter-City")]
    InterCity,
    #[serde(rename = "Long-Distance")]
    LongDistance,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum GradeLetter {
    A,
    B,
    C,
    D,
    F,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum DisplayGrade {
    #[serde(rename = "A")]
    A,
    #[serde(rename = "B")]
    B,
    #[serde(rename = "C")]
    C,
    #[serde(rename = "D")]
    D,
    #[serde(rename = "F")]
    F,
    #[serde(rename = "A★")]
    AStar,
    #[serde(rename = "B★")]
    BStar,
    #[serde(rename = "C★")]
    CStar,
    #[serde(rename = "D★")]
    DStar,
    #[serde(rename = "F★")]
    FStar,
    #[serde(rename = "—")]
    Dash,
}

impl DisplayGrade {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
            Self::D => "D",
            Self::F => "F",
            Self::AStar => "A★",
            Self::BStar => "B★",
            Self::CStar => "C★",
            Self::DStar => "D★",
            Self::FStar => "F★",
            Self::Dash => "—",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ModeCode {
    #[serde(rename = "HSR")]
    Hsr,
    #[serde(rename = "RAIL")]
    Rail,
    #[serde(rename = "METRO")]
    Metro,
    #[serde(rename = "LRT")]
    Lrt,
    #[serde(rename = "BRT")]
    Brt,
    #[serde(rename = "BUS")]
    Bus,
    #[serde(rename = "FERRY")]
    Ferry,
}

impl ModeCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Hsr => "HSR",
            Self::Rail => "RAIL",
            Self::Metro => "METRO",
            Self::Lrt => "LRT",
            Self::Brt => "BRT",
            Self::Bus => "BUS",
            Self::Ferry => "FERRY",
        }
    }

    pub fn to_capnp(self) -> schedule_shard_capnp::ModeCode {
        match self {
            Self::Hsr => schedule_shard_capnp::ModeCode::Hsr,
            Self::Rail => schedule_shard_capnp::ModeCode::Rail,
            Self::Metro => schedule_shard_capnp::ModeCode::Metro,
            Self::Lrt => schedule_shard_capnp::ModeCode::Lrt,
            Self::Brt => schedule_shard_capnp::ModeCode::Brt,
            Self::Bus => schedule_shard_capnp::ModeCode::Bus,
            Self::Ferry => schedule_shard_capnp::ModeCode::Ferry,
        }
    }

    pub fn from_capnp(m: schedule_shard_capnp::ModeCode) -> Self {
        match m {
            schedule_shard_capnp::ModeCode::Hsr => Self::Hsr,
            schedule_shard_capnp::ModeCode::Rail => Self::Rail,
            schedule_shard_capnp::ModeCode::Metro => Self::Metro,
            schedule_shard_capnp::ModeCode::Lrt => Self::Lrt,
            schedule_shard_capnp::ModeCode::Brt => Self::Brt,
            schedule_shard_capnp::ModeCode::Bus => Self::Bus,
            schedule_shard_capnp::ModeCode::Ferry => Self::Ferry,
        }
    }
}

impl PartialOrd for ModeCode {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for ModeCode {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.as_str().cmp(other.as_str())
    }
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SourceKind {
    #[default]
    Gtfs,
    CuratedEstimate,
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DefaultServiceClass {
    #[default]
    Auto,
    Urban,
    Regional,
    Intercity,
    LongDistance,
}

impl DefaultServiceClass {
    pub fn to_capnp(self) -> schedule_shard_capnp::DefaultServiceClass {
        match self {
            Self::Auto => schedule_shard_capnp::DefaultServiceClass::Auto,
            Self::Urban => schedule_shard_capnp::DefaultServiceClass::Urban,
            Self::Regional => schedule_shard_capnp::DefaultServiceClass::Regional,
            Self::Intercity => schedule_shard_capnp::DefaultServiceClass::Intercity,
            Self::LongDistance => schedule_shard_capnp::DefaultServiceClass::LongDistance,
        }
    }

    pub fn from_capnp(c: schedule_shard_capnp::DefaultServiceClass) -> Self {
        match c {
            schedule_shard_capnp::DefaultServiceClass::Auto => Self::Auto,
            schedule_shard_capnp::DefaultServiceClass::Urban => Self::Urban,
            schedule_shard_capnp::DefaultServiceClass::Regional => Self::Regional,
            schedule_shard_capnp::DefaultServiceClass::Intercity => Self::Intercity,
            schedule_shard_capnp::DefaultServiceClass::LongDistance => Self::LongDistance,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceDates {
    pub weekday: String,
    pub saturday: String,
    pub sunday: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadwayMetrics {
    pub count_raw: usize,
    pub count_active: usize,
    pub t_fast_min: f64,
    pub w_min: f64,
    pub m_min: f64,
    pub h_eff: Option<f64>,
    #[serde(rename = "sumSqMin2")]
    pub sum_sq_min2: Option<i64>,
    pub grade: GradeLetter,
    pub display_grade: DisplayGrade,
    #[serde(rename = "is247")]
    pub is_247: bool,
    pub max_raw_gap_min: f64,
    pub excised_window: Option<[f64; 2]>,
    #[serde(rename = "departuresMod1440")]
    pub departures_mod1440: Vec<f64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Itinerary {
    pub dep_min: f64,
    pub arr_min: f64,
    pub is_direct: bool,
    pub route_idx: Option<u16>,
    pub service_tier: Option<String>,
    pub transfer_penalty_min: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OdDayEvaluation {
    pub count_raw: usize,
    pub count_active: usize,
    pub t_fast_min: f64,
    pub w_min: f64,
    pub m_min: f64,
    pub h_eff: Option<f64>,
    #[serde(rename = "sumSqMin2")]
    pub sum_sq_min2: Option<i64>,
    pub grade: GradeLetter,
    pub display_grade: DisplayGrade,
    #[serde(rename = "is247")]
    pub is_247: bool,
    pub max_raw_gap_min: f64,
    pub excised_window: Option<[f64; 2]>,
    #[serde(rename = "departuresMod1440")]
    pub departures_mod1440: Vec<f64>,
    pub min_dur_min: Option<f64>,
    pub median_dur_min: Option<f64>,
    pub direct_kept: usize,
    pub transfer_kept: usize,
    pub overtaken_dropped: usize,
    pub dur_cap_dropped: usize,
}

impl OdDayEvaluation {
    pub fn from_headway(
        h: HeadwayMetrics,
        min_dur_min: Option<f64>,
        median_dur_min: Option<f64>,
        direct_kept: usize,
        transfer_kept: usize,
        overtaken_dropped: usize,
        dur_cap_dropped: usize,
    ) -> Self {
        Self {
            count_raw: h.count_raw,
            count_active: h.count_active,
            t_fast_min: h.t_fast_min,
            w_min: h.w_min,
            m_min: h.m_min,
            h_eff: h.h_eff,
            sum_sq_min2: h.sum_sq_min2,
            grade: h.grade,
            display_grade: h.display_grade,
            is_247: h.is_247,
            max_raw_gap_min: h.max_raw_gap_min,
            excised_window: h.excised_window,
            departures_mod1440: h.departures_mod1440,
            min_dur_min,
            median_dur_min,
            direct_kept,
            transfer_kept,
            overtaken_dropped,
            dur_cap_dropped,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OdSummary {
    pub weekday_grade: DisplayGrade,
    #[serde(rename = "weekdayHEff")]
    pub weekday_h_eff: Option<f64>,
    pub weekend_grade: DisplayGrade,
    #[serde(rename = "weekendHEff")]
    pub weekend_h_eff: Option<f64>,
    pub direct_weekday_grade: DisplayGrade,
    #[serde(rename = "directWeekdayHEff")]
    pub direct_weekday_h_eff: Option<f64>,
    pub direct_weekend_grade: DisplayGrade,
    #[serde(rename = "directWeekendHEff")]
    pub direct_weekend_h_eff: Option<f64>,
    #[serde(rename = "is247Weekday")]
    pub is_247_weekday: bool,
    #[serde(rename = "is247Weekend")]
    pub is_247_weekend: bool,
    pub condense_daily: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeWindowMetrics {
    pub h_eff: Option<f64>,
    pub grade: DisplayGrade,
    pub count: usize,
}

impl Default for TimeWindowMetrics {
    fn default() -> Self {
        Self {
            h_eff: None,
            grade: DisplayGrade::Dash,
            count: 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekdayPeriodBreakdown {
    pub am_peak: TimeWindowMetrics,
    pub midday: TimeWindowMetrics,
    pub pm_peak: TimeWindowMetrics,
    #[serde(default)]
    pub evening: TimeWindowMetrics,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceTierEvaluation {
    pub slug: String,
    pub name: String,
    pub tagline: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge_note: Option<String>,
    pub summary: OdSummary,
    pub weekday: OdDayEvaluation,
    pub saturday: OdDayEvaluation,
    pub sunday: OdDayEvaluation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weekday_periods: Option<WeekdayPeriodBreakdown>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripComparison {
    pub label: String,
    pub meta: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trip_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dur_min: Option<f64>,
    pub wd_grade: DisplayGrade,
    pub we_grade: DisplayGrade,
    #[serde(rename = "wdHEff")]
    pub wd_h_eff: Option<f64>,
    #[serde(rename = "weHEff")]
    pub we_h_eff: Option<f64>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TransferKind {
    InStation,
    SameComplex,
    StreetWalk,
}

impl TransferKind {
    pub fn to_capnp(self) -> schedule_shard_capnp::TransferKind {
        match self {
            Self::InStation => schedule_shard_capnp::TransferKind::InStation,
            Self::SameComplex => schedule_shard_capnp::TransferKind::SameComplex,
            Self::StreetWalk => schedule_shard_capnp::TransferKind::StreetWalk,
        }
    }

    pub fn from_capnp(k: schedule_shard_capnp::TransferKind) -> Self {
        match k {
            schedule_shard_capnp::TransferKind::InStation => Self::InStation,
            schedule_shard_capnp::TransferKind::SameComplex => Self::SameComplex,
            schedule_shard_capnp::TransferKind::StreetWalk => Self::StreetWalk,
        }
    }
}

#[derive(
    Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(rename_all = "kebab-case")]
pub enum TransferClass {
    #[default]
    OpenTurnUpAndGo,
    GatedCrossAgency,
    ReservedIntercity,
}

impl TransferClass {
    pub fn to_capnp(self) -> schedule_shard_capnp::TransferClass {
        match self {
            Self::OpenTurnUpAndGo => schedule_shard_capnp::TransferClass::OpenTurnUpAndGo,
            Self::GatedCrossAgency => schedule_shard_capnp::TransferClass::GatedCrossAgency,
            Self::ReservedIntercity => schedule_shard_capnp::TransferClass::ReservedIntercity,
        }
    }

    pub fn from_capnp(c: schedule_shard_capnp::TransferClass) -> Self {
        match c {
            schedule_shard_capnp::TransferClass::OpenTurnUpAndGo => Self::OpenTurnUpAndGo,
            schedule_shard_capnp::TransferClass::GatedCrossAgency => Self::GatedCrossAgency,
            schedule_shard_capnp::TransferClass::ReservedIntercity => Self::ReservedIntercity,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferEdgeRecord {
    pub from_feed: String,
    pub from_stop_id: String,
    pub to_feed: String,
    pub to_stop_id: String,
    pub walk_min: u8,
    pub kind: TransferKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default)]
    pub transfer_type: u8,
    #[serde(default)]
    pub guaranteed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferGraphFile {
    pub schema_version: u16,
    pub edges: Vec<TransferEdgeRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JourneyTransfer {
    pub at_stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_stop_slug: Option<String>,
    pub walk_min: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<TransferKind>,
    pub wait_min_typical: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub penalty_min: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JourneyLeg {
    pub feed_id: String,
    pub operator: String,
    pub service_name: String,
    pub mode: ModeCode,
    pub from_stop_name: String,
    pub to_stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ride_min_typical: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wd_grade: Option<DisplayGrade>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub we_grade: Option<DisplayGrade>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wd_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier: Option<DistanceTier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distance_km: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_after: Option<JourneyTransfer>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSummary {
    pub max_transfers: u8,
    pub typical_transfers: u8,
    pub includes_walk_transfer: bool,
    pub total_walk_min_typical: u16,
    pub spans_multiple_days: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_trip_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_trip_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_hubs: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calculation_note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_walk: Option<JourneyTransfer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub egress_walk: Option<JourneyTransfer>,
    pub representative_legs: Vec<JourneyLeg>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottleneck_note: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TripSnapshot {
    pub origin_code: String,
    pub origin_slug: String,
    pub origin_name: String,
    pub dest_code: String,
    pub dest_slug: String,
    pub dest_name: String,
    pub distance_km: f64,
    pub distance_source: String,
    pub tier: DistanceTier,
    pub operators: Vec<String>,
    pub modes: Vec<ModeCode>,
    pub fastest_dur_min: Option<f64>,
    pub median_dur_min: Option<f64>,
    pub combined: ServiceTierEvaluation,
    pub tiers: Vec<ServiceTierEvaluation>,
    pub direct_only_summary: OdSummary,
    pub dates: ServiceDates,
    pub source: String,
    #[serde(default)]
    pub source_kind: SourceKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comparisons: Option<Vec<TripComparison>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer_summary: Option<TransferSummary>,
}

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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedStopRecord {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    pub slug: String,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tz_offset_min: Option<i16>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedRouteRecord {
    pub id: String,
    pub short_name: String,
    pub long_name: String,
    pub mode: ModeCode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_tagline: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_short_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_long_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_rank: Option<u16>,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct CompactTripTuple {
    pub route_idx: u16,
    pub pattern_idx: u16,
    pub dep_off_idx: u32,
    pub t0: f64,
    pub arr_off_idx: Option<u32>,
}

impl Serialize for CompactTripTuple {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let len = if self.arr_off_idx.is_some() { 5 } else { 4 };
        let mut tup = serializer.serialize_tuple(len)?;
        tup.serialize_element(&self.route_idx)?;
        tup.serialize_element(&self.pattern_idx)?;
        tup.serialize_element(&self.dep_off_idx)?;
        tup.serialize_element(&self.t0)?;
        if let Some(arr) = self.arr_off_idx {
            tup.serialize_element(&arr)?;
        }
        tup.end()
    }
}

struct CompactTripTupleVisitor;

impl<'de> Visitor<'de> for CompactTripTupleVisitor {
    type Value = CompactTripTuple;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a 4- or 5-element compact trip tuple")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        let route_idx: u16 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(0, &self))?;
        let pattern_idx: u16 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(1, &self))?;
        let dep_off_idx: u32 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(2, &self))?;
        let t0: f64 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(3, &self))?;
        let arr_off_idx: Option<u32> = seq.next_element()?;
        if seq.next_element::<de::IgnoredAny>()?.is_some() {
            return Err(de::Error::invalid_length(6, &self));
        }
        Ok(CompactTripTuple {
            route_idx,
            pattern_idx,
            dep_off_idx,
            t0,
            arr_off_idx,
        })
    }
}

impl<'de> Deserialize<'de> for CompactTripTuple {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_seq(CompactTripTupleVisitor)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedScheduleShard {
    pub feed_id: String,
    pub name: String,
    pub default_mode: ModeCode,
    pub allow_transfers: bool,
    pub tz_offset_min: i16,
    #[serde(default)]
    pub is_multi_timezone: bool,
    #[serde(default)]
    pub default_service_class: DefaultServiceClass,
    #[serde(default)]
    pub transfer_class: TransferClass,
    #[serde(default)]
    pub min_guaranteed_conn_min: u16,
    pub dates: ServiceDates,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_end_date: Option<String>,
    pub stops: Vec<FeedStopRecord>,
    pub routes: Vec<FeedRouteRecord>,
    pub patterns: Vec<Vec<usize>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern_flags: Option<Vec<Vec<u8>>>,
    pub offsets: Vec<Vec<f64>>,
    pub weekday: Vec<CompactTripTuple>,
    pub saturday: Vec<CompactTripTuple>,
    pub sunday: Vec<CompactTripTuple>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationImportanceMeta {
    pub is_featured: Option<bool>,
    pub service_count: usize,
}
