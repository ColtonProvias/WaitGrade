use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process;

use gtfs_compiler::assemble::{
    compile_single_feed_with_registry, resolve_target_iso_date, run_compile_with_registry,
    CompileInput, CompileRegistryOptions,
};
use gtfs_compiler::config::LoadedDataConfig;
use gtfs_compiler::registry::{diff_registries, AliasNamespace, EntityKind, EntityRegistry};
use waitgrade_core::shard_io::{read_capnp_schema_version, SHARD_SCHEMA_VERSION};

fn usage_and_exit() -> ! {
    eprintln!(
        "Usage:
  gtfs-compiler compile --config <cfg.json> (--feeds-dir <dir> | --from-shards <dir>) --out <out_dir> [--registry-bin <path>] [--update-registry] [--feed-state <path>] [--places <path>] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler assemble --config <cfg.json> --shards-dir <dir> --out <out_dir> [--registry-bin <path>] [--update-registry] [--feed-state <path>] [--places <path>] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler compile-feed --config <cfg.json> --feed-id <id> --zip <in.zip> --out-capnp <out.schedule.capnp.bin> [--registry-bin <path>] [--update-registry] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler inspect-registry --registry-bin <path>
  gtfs-compiler diff-registry --base <old.capnp.bin> --next <new.capnp.bin>
  gtfs-compiler check-shard-version <shard.schedule.capnp.bin>"
    );
    process::exit(2);
}

fn load_config(path: &Path) -> Result<LoadedDataConfig, String> {
    let raw =
        fs::read(path).map_err(|e| format!("failed reading config {}: {e}", path.display()))?;
    serde_json::from_slice(&raw)
        .map_err(|e| format!("failed parsing config {}: {e}", path.display()))
}

fn take_arg(args: &[String], i: &mut usize) -> String {
    if *i + 1 >= args.len() {
        usage_and_exit();
    }
    *i += 1;
    args[*i].clone()
}

/// Pure-Rust FIPS 180-4 SHA-256 digest formatted as 64 lowercase hex characters.
fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity((data.len() + 9 + 63) & !63);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let off = i * 4;
            *word =
                u32::from_be_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    data_encoding::HEXLOWER.encode(&out)
}

fn kind_label(kind: EntityKind) -> &'static str {
    match kind {
        EntityKind::Metro => "metro",
        EntityKind::Agency => "agency",
        EntityKind::Line => "line",
        EntityKind::Station => "station",
    }
}

fn ns_label(ns: AliasNamespace) -> &'static str {
    match ns {
        AliasNamespace::LegacySlug => "legacy_slug",
        AliasNamespace::UnlocodeStation => "unlocode_station",
        AliasNamespace::Unlocode => "unlocode",
        AliasNamespace::GtfsStop => "gtfs_stop",
        AliasNamespace::GtfsFeed => "gtfs_feed",
        AliasNamespace::GtfsLine => "gtfs_line",
        AliasNamespace::OperatorCode => "operator_code",
        AliasNamespace::NameSlug => "name_slug",
        AliasNamespace::DisplayName => "display_name",
    }
}

fn run_inspect_registry(path: &Path) -> Result<(), String> {
    let raw = fs::read(path).map_err(|e| format!("failed reading {}: {e}", path.display()))?;
    let sha = sha256_hex(&raw);
    let (schema_version, reg) =
        EntityRegistry::from_capnp_bytes(&raw, &path.display().to_string())?;
    let (m, a, l, s) = reg.counts();
    let alias_counts = reg.alias_counts_by_namespace();
    let total_aliases: usize = alias_counts.values().sum();
    let alias_summary: Vec<String> = alias_counts
        .iter()
        .map(|(ns, count)| format!("{}={count}", ns_label(*ns)))
        .collect();

    println!("Registry: {}", path.display());
    println!("  schemaVersion: {schema_version}");
    println!("  bytes:         {}", raw.len());
    println!("  sha256:        {sha}");
    println!(
        "  entities:      {} total ({m} metros, {a} agencies, {l} lines, {s} stations)",
        m + a + l + s
    );
    println!(
        "  aliases:       {total_aliases} total ({})",
        if alias_summary.is_empty() {
            "none".to_string()
        } else {
            alias_summary.join(", ")
        }
    );
    Ok(())
}

fn run_diff_registry(base_path: &Path, next_path: &Path) -> Result<(), String> {
    let (_, base) = EntityRegistry::load_capnp_file(base_path)?;
    let (_, next) = EntityRegistry::load_capnp_file(next_path)?;
    let diff = diff_registries(&base, &next)?;
    let (bm, ba, bl, bs) = base.counts();
    let (nm, na, nl, ns) = next.counts();

    println!(
        "Registry diff: {} -> {}",
        base_path.display(),
        next_path.display()
    );
    println!(
        "  base: {} total ({bm} metros, {ba} agencies, {bl} lines, {bs} stations)",
        bm + ba + bl + bs
    );
    println!(
        "  next: {} total ({nm} metros, {na} agencies, {nl} lines, {ns} stations)",
        nm + na + nl + ns
    );

    if diff.new_entities.is_empty() && diff.appended_aliases.is_empty() {
        println!("  status: unchanged (monotonicity verified)");
        return Ok(());
    }

    println!(
        "  added: {} new entities, {} entities with newly appended aliases (monotonicity verified)",
        diff.new_entities.len(),
        diff.appended_aliases.len()
    );
    for rec in &diff.new_entities {
        let region = rec.region.as_ref().map(|r| r.as_str()).unwrap_or("-");
        let aliases: Vec<String> = rec
            .aliases
            .iter()
            .map(|al| format!("{}:{}", ns_label(al.namespace), al.value))
            .collect();
        println!(
            "  + [{}] {} {:?} ({}) [{}]",
            kind_label(rec.kind),
            rec.id,
            rec.name,
            region,
            aliases.join(", ")
        );
    }
    for (rec, added) in &diff.appended_aliases {
        let aliases: Vec<String> = added
            .iter()
            .map(|al| format!("+{}:{}", ns_label(al.namespace), al.value))
            .collect();
        println!(
            "  ~ [{}] {} {:?} {}",
            kind_label(rec.kind),
            rec.id,
            rec.name,
            aliases.join(" ")
        );
    }
    Ok(())
}

fn run_cli() -> Result<(), String> {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        usage_and_exit();
    }
    let cmd = args[1].as_str();
    if cmd == "check-shard-version" {
        if args.len() != 3 {
            usage_and_exit();
        }
        let shard_path = PathBuf::from(&args[2]);
        let bytes = fs::read(&shard_path)
            .map_err(|e| format!("failed reading shard {}: {e}", shard_path.display()))?;
        let version = read_capnp_schema_version(&bytes)?;
        println!("{version}");
        if version < SHARD_SCHEMA_VERSION {
            process::exit(1);
        }
        return Ok(());
    }

    let mut config_path: Option<PathBuf> = None;
    let mut feeds_dir: Option<PathBuf> = None;
    let mut from_shards: Option<PathBuf> = None;
    let mut shards_dir: Option<PathBuf> = None;
    let mut out_dir: Option<PathBuf> = None;
    let mut feed_state_path: Option<PathBuf> = None;
    let mut places_path: Option<PathBuf> = None;
    let mut registry_bin: Option<PathBuf> = None;
    let mut base_path: Option<PathBuf> = None;
    let mut next_path: Option<PathBuf> = None;
    let mut update_registry = false;
    let mut feed_id: Option<String> = None;
    let mut zip_path: Option<PathBuf> = None;
    let mut out_capnp: Option<PathBuf> = None;
    let mut target_date_arg: Option<String> = None;
    let mut auto_date = false;

    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--config" => config_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--feeds-dir" => feeds_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--from-shards" => from_shards = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--shards-dir" => shards_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out" => out_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--feed-state" => feed_state_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--places" => places_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--registry-bin" => registry_bin = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--base" => base_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--next" => next_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--update-registry" => update_registry = true,
            "--feed-id" => feed_id = Some(take_arg(&args, &mut i)),
            "--zip" => zip_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out-capnp" => out_capnp = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--target-date" => target_date_arg = Some(take_arg(&args, &mut i)),
            "--auto-date" => auto_date = true,
            other => return Err(format!("unknown argument: {other}")),
        }
        i += 1;
    }

    if cmd == "inspect-registry" {
        let bin = registry_bin
            .ok_or_else(|| "inspect-registry requires --registry-bin <path>".to_string())?;
        return run_inspect_registry(&bin);
    }

    if cmd == "diff-registry" {
        let base =
            base_path.ok_or_else(|| "diff-registry requires --base <old.capnp.bin>".to_string())?;
        let next =
            next_path.ok_or_else(|| "diff-registry requires --next <new.capnp.bin>".to_string())?;
        return run_diff_registry(&base, &next);
    }

    let cfg_path = config_path.ok_or_else(|| "missing --config".to_string())?;
    let config = load_config(&cfg_path)?;
    let target_date =
        resolve_target_iso_date(&config.target_date, auto_date, target_date_arg.as_deref());

    match cmd {
        "compile-feed" => {
            let f_id = feed_id.ok_or_else(|| "missing --feed-id".to_string())?;
            let zp = zip_path.ok_or_else(|| "missing --zip".to_string())?;
            let oc = out_capnp.ok_or_else(|| "missing --out-capnp".to_string())?;
            let registry_opts = CompileRegistryOptions {
                registry_bin: registry_bin.as_deref(),
                update_registry,
            };
            compile_single_feed_with_registry(&config, &f_id, &zp, &oc, &target_date, registry_opts)
        }
        "assemble" => {
            let sd = shards_dir.ok_or_else(|| "missing --shards-dir".to_string())?;
            let od = out_dir.ok_or_else(|| "missing --out".to_string())?;
            let default_bin = od.join("registry.capnp.bin");
            let effective_bin = registry_bin
                .as_deref()
                .or_else(|| default_bin.is_file().then_some(default_bin.as_path()));
            let registry_opts = CompileRegistryOptions {
                registry_bin: effective_bin,
                update_registry,
            };
            run_compile_with_registry(
                &config,
                CompileInput::FromShards(&sd),
                &od,
                &target_date,
                feed_state_path.as_deref(),
                places_path.as_deref(),
                registry_opts,
            )
        }
        "compile" => {
            let od = out_dir.ok_or_else(|| "missing --out".to_string())?;
            let default_bin = od.join("registry.capnp.bin");
            let effective_bin = registry_bin
                .as_deref()
                .or_else(|| default_bin.is_file().then_some(default_bin.as_path()));
            let registry_opts = CompileRegistryOptions {
                registry_bin: effective_bin,
                update_registry,
            };
            if let Some(sd) = from_shards {
                run_compile_with_registry(
                    &config,
                    CompileInput::FromShards(&sd),
                    &od,
                    &target_date,
                    feed_state_path.as_deref(),
                    places_path.as_deref(),
                    registry_opts,
                )
            } else if let Some(fd) = feeds_dir {
                run_compile_with_registry(
                    &config,
                    CompileInput::FeedsDir(&fd),
                    &od,
                    &target_date,
                    feed_state_path.as_deref(),
                    places_path.as_deref(),
                    registry_opts,
                )
            } else {
                Err("compile requires --feeds-dir <dir> or --from-shards <dir>".to_string())
            }
        }
        other => Err(format!("unknown subcommand: {other}")),
    }
}

fn main() {
    if let Err(err) = run_cli() {
        eprintln!("[gtfs-compiler] Error: {err}");
        process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::sha256_hex;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
