//! Output DTOs and region summary builders for `agencies.json`.

use std::collections::HashMap;

use serde::Serialize;
use waitgrade_core::line_eval::{AgencyReportHealth, GradeDistribution};
use waitgrade_core::types::{ModeCode, ServiceDates};

use crate::config::{
    CoverageSummaryConfig, FeedDataConfig, FeedLicense, RegionId, RegionMetaConfig,
};
use crate::registry::EntityRegistry;

pub(crate) const PROJECT_DISCLAIMER_TEXT: &str = "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by any transit agency. Grades reflect published schedules only, not real-time operations.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgenciesTotalsOut {
    pub metro_count: usize,
    pub feed_count: usize,
    pub curated_count: usize,
    pub station_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgencyRegionSummaryOut {
    pub id: RegionId,
    pub entity_id: String,
    pub label: String,
    pub country: String,
    pub order: i32,
    pub feed_count: usize,
    pub curated_count: usize,
    pub station_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgencyDirectoryEntryOut {
    pub id: String,
    pub entity_id: String,
    pub name: String,
    pub agency_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operator_group: Option<String>,
    pub region: RegionId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website_url: Option<String>,
    pub agency_url: String,
    pub terms_url: String,
    pub license_name: String,
    pub attribution_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<FeedLicense>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_disclaimer: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_comment_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rider_advocacy_label: Option<String>,
    pub feed_kind: String,
    pub coverage: CoverageSummaryConfig,
    pub modes: Vec<ModeCode>,
    pub station_count: usize,
    pub stop_count: usize,
    pub route_count: usize,
    pub weekday_trip_count: usize,
    pub trip_count: usize,
    pub featured_corridor_count: usize,
    pub grade_distribution: GradeDistribution,
    pub rep_dates: ServiceDates,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calendar_end_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health: Option<AgencyReportHealth>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CuratedAgencyOut {
    pub id: String,
    pub entity_id: String,
    pub dataset_name: String,
    pub agency_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operator_group: Option<String>,
    pub region: RegionId,
    pub source_kind: String,
    pub timetable_edition: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website_url: Option<String>,
    pub source_url: String,
    pub scope_note: String,
    pub disclaimer: String,
    pub coverage: CoverageSummaryConfig,
    pub modes: Vec<ModeCode>,
    pub station_count: usize,
    pub trip_count: usize,
    pub grade_distribution: GradeDistribution,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgenciesDirectoryOut {
    pub generated_at: String,
    pub spec_version: &'static str,
    pub disclaimer: &'static str,
    pub totals: AgenciesTotalsOut,
    pub regions: Vec<AgencyRegionSummaryOut>,
    pub feeds: Vec<AgencyDirectoryEntryOut>,
    pub curated: Vec<CuratedAgencyOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FeedRouteSummaryOut {
    pub id: String,
    pub short_name: String,
    pub mode: ModeCode,
    pub wd_trips: usize,
}

#[inline]
pub(crate) fn mode_order_rank(m: ModeCode) -> u8 {
    match m {
        ModeCode::Hsr => 0,
        ModeCode::Metro => 1,
        ModeCode::Rail => 2,
        ModeCode::Lrt => 3,
        ModeCode::Brt => 4,
        ModeCode::Ferry => 5,
        ModeCode::Bus => 6,
    }
}

pub(crate) fn build_region_entries(
    region_meta: &indexmap::IndexMap<RegionId, RegionMetaConfig>,
    sorted_feeds: &[&FeedDataConfig],
    stations_by_region: &HashMap<RegionId, usize>,
    entity_registry: &mut EntityRegistry,
) -> Vec<AgencyRegionSummaryOut> {
    let mut region_entries: Vec<(&RegionId, &RegionMetaConfig)> = region_meta.iter().collect();
    region_entries.sort_by(|a, b| a.0.as_str().cmp(b.0.as_str()));
    let mut region_entity_ids = HashMap::<RegionId, String>::new();
    for (reg_id, meta) in &region_entries {
        let eid =
            entity_registry.resolve_or_mint_metro((*reg_id).clone(), reg_id.as_str(), &meta.label);
        region_entity_ids.insert((*reg_id).clone(), eid);
    }

    let mut out: Vec<AgencyRegionSummaryOut> = region_meta
        .iter()
        .map(|(reg_id, meta)| AgencyRegionSummaryOut {
            id: reg_id.clone(),
            entity_id: region_entity_ids[reg_id].clone(),
            label: meta.label.clone(),
            country: meta.country.clone(),
            order: meta.order,
            feed_count: sorted_feeds.iter().filter(|f| &f.region == reg_id).count(),
            curated_count: 0,
            station_count: stations_by_region.get(reg_id).copied().unwrap_or(0),
        })
        .collect();
    out.sort_by_key(|r| r.order);
    out
}
