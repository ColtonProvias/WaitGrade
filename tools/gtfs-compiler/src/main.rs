use std::env;
use std::fs;
use std::path::PathBuf;
use std::process;

use gtfs_compiler::assemble::{
    compile_single_feed, resolve_target_iso_date, run_compile, CompileInput,
};
use gtfs_compiler::config::LoadedDataConfig;

fn usage_and_exit() -> ! {
    eprintln!(
        "Usage:
  gtfs-compiler compile --config <cfg.json> (--feeds-dir <dir> | --from-shards <dir>) --out <out_dir> [--target-date YYYY-MM-DD] [--auto-date] [--emit-json-shards]
  gtfs-compiler assemble --config <cfg.json> --shards-dir <dir> --out <out_dir> [--target-date YYYY-MM-DD] [--auto-date] [--emit-json-shards]
  gtfs-compiler compile-feed --config <cfg.json> --feed-id <id> --zip <in.zip> --out-capnp <out.schedule.capnp.bin> [--out-json <out.schedule.json>] [--target-date YYYY-MM-DD] [--auto-date]"
    );
    process::exit(2);
}

fn load_config(path: &PathBuf) -> Result<LoadedDataConfig, String> {
    let raw = fs::read(path)
        .map_err(|e| format!("failed reading config {}: {e}", path.display()))?;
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

fn run_cli() -> Result<(), String> {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        usage_and_exit();
    }
    let cmd = args[1].as_str();
    let mut config_path: Option<PathBuf> = None;
    let mut feeds_dir: Option<PathBuf> = None;
    let mut from_shards: Option<PathBuf> = None;
    let mut shards_dir: Option<PathBuf> = None;
    let mut out_dir: Option<PathBuf> = None;
    let mut feed_id: Option<String> = None;
    let mut zip_path: Option<PathBuf> = None;
    let mut out_capnp: Option<PathBuf> = None;
    let mut out_json: Option<PathBuf> = None;
    let mut target_date_arg: Option<String> = None;
    let mut auto_date = false;
    let mut emit_json_shards = false;

    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--config" => config_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--feeds-dir" => feeds_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--from-shards" => from_shards = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--shards-dir" => shards_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out" => out_dir = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--feed-id" => feed_id = Some(take_arg(&args, &mut i)),
            "--zip" => zip_path = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out-capnp" => out_capnp = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--out-json" => out_json = Some(PathBuf::from(take_arg(&args, &mut i))),
            "--target-date" => target_date_arg = Some(take_arg(&args, &mut i)),
            "--auto-date" => auto_date = true,
            "--emit-json-shards" => emit_json_shards = true,
            other => return Err(format!("unknown argument: {other}")),
        }
        i += 1;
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
            compile_single_feed(&config, &f_id, &zp, &oc, out_json.as_deref(), &target_date)
        }
        "assemble" => {
            let sd = shards_dir.ok_or_else(|| "missing --shards-dir".to_string())?;
            let od = out_dir.ok_or_else(|| "missing --out".to_string())?;
            run_compile(
                &config,
                CompileInput::FromShards(&sd),
                &od,
                &target_date,
                emit_json_shards,
            )
        }
        "compile" => {
            let od = out_dir.ok_or_else(|| "missing --out".to_string())?;
            if let Some(sd) = from_shards {
                run_compile(
                    &config,
                    CompileInput::FromShards(&sd),
                    &od,
                    &target_date,
                    emit_json_shards,
                )
            } else if let Some(fd) = feeds_dir {
                run_compile(
                    &config,
                    CompileInput::FeedsDir(&fd),
                    &od,
                    &target_date,
                    emit_json_shards,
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
