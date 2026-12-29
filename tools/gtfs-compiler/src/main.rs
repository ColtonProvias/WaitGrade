use std::collections::BTreeMap;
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
use rayon::prelude::*;
use serde::Serialize;
use waitgrade_core::shard_io::{read_capnp_schema_version, SHARD_SCHEMA_VERSION};

fn usage_and_exit() -> ! {
    eprintln!(
        "Usage:
  gtfs-compiler compile --config <cfg.json> (--feeds-dir <dir> | --from-shards <dir>) --out <out_dir> [--registry-bin <path>] [--update-registry] [--feed-state <path>] [--places <path>] [--boundaries <path>] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler assemble --config <cfg.json> --shards-dir <dir> --out <out_dir> [--registry-bin <path>] [--update-registry] [--feed-state <path>] [--places <path>] [--boundaries <path>] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler compile-feed --config <cfg.json> --feed-id <id> --zip <in.zip> --out-capnp <out.schedule.capnp.bin> [--registry-bin <path>] [--update-registry] [--prior-shard <path>] [--strict-quarantine] [--target-date YYYY-MM-DD] [--auto-date]
  gtfs-compiler inspect-registry --registry-bin <path>
  gtfs-compiler diff-registry --base <old.capnp.bin> --next <new.capnp.bin>
  gtfs-compiler check-shard-version <shard.schedule.capnp.bin>
  gtfs-compiler check-shard-version --batch [shard1.schedule.capnp.bin ...]"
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

/// SHA-256 digest formatted as 64 lowercase hex characters via `sha2`.
fn sha256_hex(data: &[u8]) -> String {
    let digest = <sha2::Sha256 as sha2::Digest>::digest(data);
    data_encoding::HEXLOWER.encode(&digest)
}

fn kind_label(kind: EntityKind) -> &'static str {
    match kind {
        EntityKind::Metro => "metro",
        EntityKind::Agency => "agency",
        EntityKind::Line => "line",
        EntityKind::Station => "station",
        EntityKind::Location => "location",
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
        AliasNamespace::WofId => "wof_id",
    }
}

fn run_inspect_registry(path: &Path) -> Result<(), String> {
    let raw = fs::read(path).map_err(|e| format!("failed reading {}: {e}", path.display()))?;
    let sha = sha256_hex(&raw);
    let (schema_version, reg) =
        EntityRegistry::from_capnp_bytes(&raw, &path.display().to_string())?;
    let c = reg.counts();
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
        "  entities:      {} total ({} metros, {} agencies, {} lines, {} stations, {} locations)",
        c.total(),
        c.metros,
        c.agencies,
        c.lines,
        c.stations,
        c.locations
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
    let b = base.counts();
    let n = next.counts();

    println!(
        "Registry diff: {} -> {}",
        base_path.display(),
        next_path.display()
    );
    println!(
        "  base: {} total ({} metros, {} agencies, {} lines, {} stations, {} locations)",
        b.total(),
        b.metros,
        b.agencies,
        b.lines,
        b.stations,
        b.locations
    );
    println!(
        "  next: {} total ({} metros, {} agencies, {} lines, {} stations, {} locations)",
        n.total(),
        n.metros,
        n.agencies,
        n.lines,
        n.stations,
        n.locations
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

#[derive(Debug, Serialize, PartialEq, Eq)]
struct BatchShardVersionEntry {
    version: Option<u16>,
    current: bool,
}

#[derive(Debug, Serialize)]
struct BatchShardVersionReport {
    expected: u16,
    results: BTreeMap<String, BatchShardVersionEntry>,
}

fn check_shard_version_path(path: &Path) -> BatchShardVersionEntry {
    match fs::read(path)
        .map_err(|e| e.to_string())
        .and_then(|bytes| read_capnp_schema_version(&bytes))
    {
        Ok(version) => BatchShardVersionEntry {
            version: Some(version),
            current: version >= SHARD_SCHEMA_VERSION,
        },
        Err(_) => BatchShardVersionEntry {
            version: None,
            current: false,
        },
    }
}

fn check_shard_version_batch(paths: &[String]) -> BatchShardVersionReport {
    let entries: Vec<(String, BatchShardVersionEntry)> = paths
        .par_iter()
        .map(|p| (p.clone(), check_shard_version_path(Path::new(p))))
        .collect();
    let results: BTreeMap<String, BatchShardVersionEntry> = entries.into_iter().collect();
    BatchShardVersionReport {
        expected: SHARD_SCHEMA_VERSION,
        results,
    }
}

fn run_cli() -> Result<(), String> {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        usage_and_exit();
    }
    let cmd = args[1].as_str();
    if cmd == "check-shard-version" {
        if args.len() >= 3 && args[2] == "--batch" {
            let report = check_shard_version_batch(&args[3..]);
            let json = serde_json::to_string(&report)
                .map_err(|e| format!("failed serializing batch shard version report: {e}"))?;
            println!("{json}");
            return Ok(());
        }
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
    let mut boundaries_path: Option<PathBuf> = None;
    let mut registry_bin: Option<PathBuf> = None;
    let mut base_path: Option<PathBuf> = None;
    let mut next_path: Option<PathBuf> = None;
    let mut update_registry = false;
    let mut feed_id: Option<String> = None;
    let mut zip_path: Option<PathBuf> = None;
    let mut out_capnp: Option<PathBuf> = None;
    let mut target_date_arg: Option<String> = None;
    let mut auto_date = false;
    let mut prior_shard: Option<PathBuf> = None;
    let mut strict_quarantine = false;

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
            "--boundaries" => boundaries_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--registry-bin" => registry_bin = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--base" => base_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--next" => next_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--update-registry" => update_registry = true,
            "--feed-id" => feed_id = Some(take_arg(&args, &mut i)),
            "--zip" => zip_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out-capnp" => out_capnp = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--prior-shard" => prior_shard = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--strict-quarantine" => strict_quarantine = true,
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
                prior_shard: prior_shard.as_deref(),
                strict_quarantine,
                boundaries_path: boundaries_path.as_deref(),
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
                boundaries_path: boundaries_path.as_deref(),
                ..CompileRegistryOptions::default()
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
                boundaries_path: boundaries_path.as_deref(),
                ..CompileRegistryOptions::default()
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
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::{
        check_shard_version_batch, sha256_hex, BatchShardVersionEntry, SHARD_SCHEMA_VERSION,
    };
    use std::fs;
    use waitgrade_core::shard_io::write_shard_capnp;
    use waitgrade_core::transfer_policy::default_transfer_class;
    use waitgrade_core::types::{DefaultServiceClass, FeedScheduleShard, ModeCode, ServiceDates};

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

    #[test]
    fn batch_shard_version_reports_valid_corrupt_and_missing_paths() {
        let dir =
            std::env::temp_dir().join(format!("waitgrade-batch-ver-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let shard = FeedScheduleShard {
            feed_id: "sample".to_string(),
            name: "Sample".to_string(),
            default_mode: ModeCode::Rail,
            allow_transfers: true,
            tz_offset_min: 0,
            is_multi_timezone: false,
            default_service_class: DefaultServiceClass::Auto,
            transfer_class: default_transfer_class(ModeCode::Rail, DefaultServiceClass::Auto),
            min_guaranteed_conn_min: 0,
            dates: ServiceDates {
                weekday: "2026-12-09".to_string(),
                saturday: "2026-12-12".to_string(),
                sunday: "2026-12-13".to_string(),
            },
            calendar_end_date: None,
            stops: Vec::new(),
            routes: Vec::new(),
            patterns: Vec::new(),
            pattern_flags: None,
            offsets: Vec::new(),
            weekday: Vec::new(),
            saturday: Vec::new(),
            sunday: Vec::new(),
            transfers: Vec::new(),
        };
        let valid_path = dir.join("valid.schedule.capnp.bin");
        fs::write(&valid_path, write_shard_capnp(&shard).unwrap()).unwrap();

        let corrupt_path = dir.join("corrupt.schedule.capnp.bin");
        fs::write(&corrupt_path, b"not-capnp").unwrap();

        let missing_path = dir.join("missing.schedule.capnp.bin");

        let paths = vec![
            valid_path.to_string_lossy().into_owned(),
            corrupt_path.to_string_lossy().into_owned(),
            missing_path.to_string_lossy().into_owned(),
        ];
        let report = check_shard_version_batch(&paths);
        assert_eq!(report.expected, SHARD_SCHEMA_VERSION);
        assert_eq!(
            report.results[&paths[0]],
            BatchShardVersionEntry {
                version: Some(SHARD_SCHEMA_VERSION),
                current: true,
            }
        );
        assert_eq!(
            report.results[&paths[1]],
            BatchShardVersionEntry {
                version: None,
                current: false,
            }
        );
        assert_eq!(
            report.results[&paths[2]],
            BatchShardVersionEntry {
                version: None,
                current: false,
            }
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
