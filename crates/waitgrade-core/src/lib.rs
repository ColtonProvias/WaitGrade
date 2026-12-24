//! Core WaitGrade schedule evaluation, headway/Pareto scoring, multi-hop RAPTOR,
//! transit line normalization, and Cap'n Proto shard serialization shared between the
//! offline GTFS compiler and the WebAssembly Cloudflare Worker runtime.

// Worker code must not panic on unexpected data: unwrap/expect are denied outside tests
// (see clippy.toml). Generated Cap'n Proto modules and documented exceptions are allowed.
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod capnp_text;
pub mod entity_id;
pub mod headway;
pub mod line_eval;
pub mod pareto;
pub mod raptor;
pub mod registry_io;
pub mod service_lines;
pub mod shard_eval;
pub mod shard_io;
pub mod tiers;
pub mod transfer_graph_io;
pub mod transfer_policy;
pub mod transfer_types;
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
