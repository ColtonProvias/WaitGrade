pub mod headway;
pub mod pareto;
pub mod raptor;
pub mod service_lines;
pub mod shard_eval;
pub mod shard_io;
pub mod tiers;
pub mod types;

#[allow(clippy::all, dead_code, unused_parens)]
pub mod schedule_shard_capnp {
    include!(concat!(env!("OUT_DIR"), "/schedule_shard_capnp.rs"));
}
