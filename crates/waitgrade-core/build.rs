// A build script fails the build by panicking; it runs at compile time, never in the Worker.
#![allow(clippy::panic)]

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

fn compile_schema(
    schema_env: &str,
    default_rel: &str,
    pregen_env: &str,
    out_filename: &str,
    out_dir: &Path,
) {
    println!("cargo:rerun-if-env-changed={schema_env}");
    println!("cargo:rerun-if-env-changed={pregen_env}");

    let schema_path = match env::var(schema_env) {
        Ok(raw) if !raw.trim().is_empty() => resolve_input(raw.trim()),
        _ => PathBuf::from(default_rel),
    };
    println!("cargo:rerun-if-changed={}", schema_path.display());

    let target = out_dir.join(out_filename);

    if let Ok(pregen) = env::var(pregen_env) {
        let trimmed = pregen.trim();
        if !trimmed.is_empty() {
            fs::copy(resolve_input(trimmed), &target)
                .unwrap_or_else(|e| panic!("copy pregenerated {out_filename}: {e}"));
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
        .unwrap_or_else(|e| panic!("compiling {}: {e}", schema_path.display()));
}

fn main() {
    println!("cargo:rerun-if-env-changed=CAPNP");
    let out_dir = match env::var("OUT_DIR") {
        Ok(val) => PathBuf::from(val),
        Err(err) => panic!("OUT_DIR must be set: {err}"),
    };

    compile_schema(
        "WAITGRADE_CAPNP_SCHEMA",
        "../../schemas/schedule_shard.capnp",
        "WAITGRADE_PREGENERATED_CAPNP_RS",
        "schedule_shard_capnp.rs",
        &out_dir,
    );
    compile_schema(
        "WAITGRADE_REGISTRY_CAPNP_SCHEMA",
        "../../schemas/registry.capnp",
        "WAITGRADE_PREGENERATED_REGISTRY_CAPNP_RS",
        "registry_capnp.rs",
        &out_dir,
    );
}
