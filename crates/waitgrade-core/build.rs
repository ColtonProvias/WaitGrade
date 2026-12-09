use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=../../schemas/schedule_shard.capnp");
    println!("cargo:rerun-if-env-changed=WAITGRADE_PREGENERATED_CAPNP_RS");

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR must be set"));
    let target = out_dir.join("schedule_shard_capnp.rs");

    if let Ok(pregen) = env::var("WAITGRADE_PREGENERATED_CAPNP_RS") {
        let trimmed = pregen.trim();
        if !trimmed.is_empty() {
            fs::copy(trimmed, &target).expect("copy pregenerated schedule_shard_capnp.rs");
            return;
        }
    }

    capnpc::CompilerCommand::new()
        .src_prefix("../../schemas")
        .file("../../schemas/schedule_shard.capnp")
        .run()
        .expect("compiling schemas/schedule_shard.capnp");
}
