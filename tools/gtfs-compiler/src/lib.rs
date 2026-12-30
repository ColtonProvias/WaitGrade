//! Offline GTFS timetable ingestion, station clustering, Cap'n Proto shard compilation,
//! and static JSON/SVG snapshot assembly for WaitGrade.

pub mod assemble;
mod assemble_output;
mod assemble_regions;
mod assemble_transfers;
pub mod bus_qualification;
mod bus_stop_names;
pub mod bus_stop_pairing;
pub mod calendar;
pub mod city_assignment;
pub mod config;
pub mod cross_feed_dedup;
pub mod crosswalk_match;
pub mod geo_polygon;
pub mod geo_postal;
pub mod gtfs;
mod gtfs_csv;
pub mod gtfs_flex;
mod gtfs_ingest;
pub mod gtfs_quarantine;
pub mod gtfs_transfers;
pub mod gtfs_zip;
pub mod id_buckets;
pub mod location_pages;
pub mod location_registry;
pub mod registry;
pub mod registry_guard;
mod registry_reconcile;
pub mod registry_seed;
mod representative_dates;
mod shard_telemetry;
pub mod snapshot_caps;
mod station_summary;
pub mod timezone;
