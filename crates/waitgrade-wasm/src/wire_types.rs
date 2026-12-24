//! JSON wire request structures decoded by the WebAssembly entrypoints.

use std::collections::HashMap;

use serde::Deserialize;
use waitgrade_core::types::StationImportanceMeta;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TripRequestEntry {
    pub(crate) feed_id: String,
    pub(crate) orig_stop_ids: Vec<String>,
    pub(crate) dest_stop_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TripRequest {
    pub(crate) origin_code: Option<String>,
    pub(crate) origin_slug: String,
    pub(crate) origin_name: String,
    pub(crate) dest_code: Option<String>,
    pub(crate) dest_slug: String,
    pub(crate) dest_name: String,
    pub(crate) shard_entries: Vec<TripRequestEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HubRequestEntry {
    pub(crate) feed_id: String,
    pub(crate) stop_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StationHubRequest {
    pub(crate) code: Option<String>,
    pub(crate) slug: String,
    pub(crate) name: String,
    pub(crate) location: String,
    pub(crate) city: Option<String>,
    pub(crate) city_slug: Option<String>,
    pub(crate) shard_entries: Vec<HubRequestEntry>,
    pub(crate) station_importance: Option<HashMap<String, StationImportanceMeta>>,
    pub(crate) max_destinations: Option<usize>,
    pub(crate) transfer_upgrade_limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawOdRequest {
    pub(crate) feed_id: String,
    pub(crate) orig_raw: String,
    pub(crate) dest_raw: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MultihopFeedStopInput {
    pub(crate) feed_id: String,
    pub(crate) stop_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EvaluateMultihopTripRequest {
    pub(crate) origin_code: Option<String>,
    pub(crate) origin_slug: String,
    pub(crate) origin_name: String,
    pub(crate) origin_feed_stops: Vec<MultihopFeedStopInput>,
    pub(crate) dest_code: Option<String>,
    pub(crate) dest_slug: String,
    pub(crate) dest_name: String,
    pub(crate) dest_feed_stops: Vec<MultihopFeedStopInput>,
    pub(crate) feed_ids: Vec<String>,
    #[serde(default)]
    pub(crate) transfer_regions: Option<Vec<String>>,
}
