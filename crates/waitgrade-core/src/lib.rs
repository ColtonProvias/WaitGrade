//! Core WaitGrade schedule evaluation, headway/Pareto scoring, multi-hop RAPTOR,
//! transit line normalization, and Cap'n Proto shard serialization shared between the
//! offline GTFS compiler and the WebAssembly Cloudflare Worker runtime.

pub mod capnp_limits;
pub mod capnp_text;
pub mod compact_trip_tuple;
pub mod entity_id;
pub mod headway;
pub mod line_eval;
mod line_eval_rank;
pub mod line_eval_types;
pub mod pareto;
pub mod raptor;
mod raptor_offers;
mod raptor_transfers;
pub mod registry_io;
pub mod service_lines;
pub mod shard_eval;
mod shard_eval_tz;
pub mod shard_io;
pub mod station_types;
pub mod tiers;
pub mod transfer_graph_io;
pub mod transfer_policy;
pub mod transfer_types;
pub mod trip_selection;
pub mod types;

#[allow(
    clippy::all,
    clippy::unwrap_used,
    clippy::expect_used,
    dead_code,
    unused_parens
)]
pub mod schedule_shard_capnp {
    include!(concat!(env!("OUT_DIR"), "/schedule_shard_capnp.rs"));
}

#[allow(
    clippy::all,
    clippy::unwrap_used,
    clippy::expect_used,
    dead_code,
    unused_parens
)]
pub mod registry_capnp {
    include!(concat!(env!("OUT_DIR"), "/registry_capnp.rs"));
}
