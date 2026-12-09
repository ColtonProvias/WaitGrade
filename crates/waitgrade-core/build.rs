use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn resolve_input(raw: &str) -> PathBuf {
    let direct = Path::new(raw);
    if direct.is_absolute() || direct.exists() {
        return direct
            .canonicalize()
            .unwrap_or_else(|_| direct.to_path_buf());
    }
    if let Ok(manifest_dir) = env::var("CARGO_MANIFEST_DIR") {
        let mut cur = Some(Path::new(&manifest_dir));
        while let Some(dir) = cur {
            let cand = dir.join(direct);
            if cand.exists() {
                return cand.canonicalize().unwrap_or(cand);
            }
            cur = dir.parent();
        }
    }
    direct.to_path_buf()
}

fn main() {
    println!("cargo:rerun-if-env-changed=CAPNP");
    println!("cargo:rerun-if-env-changed=WAITGRADE_CAPNP_SCHEMA");
    println!("cargo:rerun-if-env-changed=WAITGRADE_PREGENERATED_CAPNP_RS");

    let schema_path = match env::var("WAITGRADE_CAPNP_SCHEMA") {
        Ok(raw) if !raw.trim().is_empty() => resolve_input(raw.trim()),
        _ => PathBuf::from("../../schemas/schedule_shard.capnp"),
    };
    println!("cargo:rerun-if-changed={}", schema_path.display());

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR must be set"));
    let target = out_dir.join("schedule_shard_capnp.rs");

    if let Ok(pregen) = env::var("WAITGRADE_PREGENERATED_CAPNP_RS") {
        let trimmed = pregen.trim();
        if !trimmed.is_empty() {
            fs::copy(resolve_input(trimmed), &target)
                .expect("copy pregenerated schedule_shard_capnp.rs");
            return;
        }
    }

    let mut cmd = capnpc::CompilerCommand::new();
    if let Ok(capnp_bin) = env::var("CAPNP") {
        let trimmed = capnp_bin.trim();
        if !trimmed.is_empty() {
            cmd.capnp_executable(resolve_input(trimmed));
        }
    }
    if let Some(prefix) = schema_path.parent() {
        cmd.src_prefix(prefix);
    }
    cmd.file(&schema_path)
        .run()
        .expect("compiling schemas/schedule_shard.capnp");
}
