//! Transfer graph, journey leg, and transfer summary types shared across
//! timetable evaluation, Cap'n Proto shard I/O, and snapshot serialization.

use serde::{Deserialize, Serialize};

use crate::schedule_shard_capnp;
use crate::types::{DisplayGrade, DistanceTier, ModeCode};

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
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
pub struct FeedTransferRecord {
    pub from_stop_id: String,
    pub to_stop_id: String,
    pub transfer_type: u8,
    pub walk_min: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferGraphFile {
    pub schema_version: u16,
    pub edges: Vec<TransferEdgeRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct JourneyTransfer {
    pub at_stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub to_stop_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub at_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub to_stop_slug: Option<String>,
    pub walk_min: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kind: Option<TransferKind>,
    pub wait_min_typical: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub penalty_min: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub label: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct JourneyLeg {
    pub feed_id: String,
    pub operator: String,
    pub service_name: String,
    pub mode: ModeCode,
    pub from_stop_name: String,
    pub to_stop_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub from_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub to_stop_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub ride_min_typical: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub wd_grade: Option<DisplayGrade>,
    #[serde(
        default,
        rename = "wd247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub wd_247: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub we_grade: Option<DisplayGrade>,
    #[serde(
        default,
        rename = "we247",
        skip_serializing_if = "crate::types::is_false"
    )]
    #[cfg_attr(feature = "ts", ts(optional, as = "Option<bool>"))]
    pub we_247: bool,
    #[serde(default, rename = "wdHEff", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub wd_h_eff: Option<f64>,
    #[serde(default, rename = "weHEff", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub we_h_eff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub tier: Option<DistanceTier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub distance_km: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub transfer_after: Option<JourneyTransfer>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TransferSummary {
    pub max_transfers: u8,
    pub typical_transfers: u8,
    pub includes_walk_transfer: bool,
    pub total_walk_min_typical: u16,
    pub spans_multiple_days: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub direct_trip_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub transfer_trip_count: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub transfer_hubs: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub calculation_note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub access_walk: Option<JourneyTransfer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub egress_walk: Option<JourneyTransfer>,
    pub representative_legs: Vec<JourneyLeg>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub bottleneck_note: Option<String>,
}
