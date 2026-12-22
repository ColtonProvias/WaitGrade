//! Offline GTFS timetable ingestion, station clustering, Cap'n Proto shard compilation,
//! and static JSON/SVG snapshot assembly for WaitGrade.

pub mod assemble;
pub mod calendar;
pub mod config;
pub mod gtfs;
pub mod gtfs_transfers;
pub mod registry;
pub mod registry_guard;
