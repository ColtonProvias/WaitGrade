use std::env;
use std::fs;
use std::path::Path;
use std::process;

use waitgrade_core::shard_io::write_shard_capnp;
use waitgrade_core::types::FeedScheduleShard;

fn convert_file(in_path: &Path, out_path: &Path) -> Result<(usize, usize), String> {
    let raw = fs::read(in_path)
        .map_err(|e| format!("failed reading {}: {e}", in_path.display()))?;
    let shard: FeedScheduleShard = serde_json::from_slice(&raw)
        .map_err(|e| format!("failed parsing JSON {}: {e}", in_path.display()))?;
    let bin = write_shard_capnp(&shard)?;
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed creating {}: {e}", parent.display()))?;
    }
    fs::write(out_path, &bin)
        .map_err(|e| format!("failed writing {}: {e}", out_path.display()))?;
    Ok((raw.len(), bin.len()))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() == 4 && args[1] == "--dir" {
        let in_dir = Path::new(&args[2]);
        let out_dir = Path::new(&args[3]);
        let entries = fs::read_dir(in_dir).unwrap_or_else(|e| {
            eprintln!("failed reading dir {}: {e}", in_dir.display());
            process::exit(1);
        });
        let mut files: Vec<_> = entries
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.ends_with(".schedule.json"))
            })
            .collect();
        files.sort();
        for in_path in files {
            let fname = in_path.file_name().unwrap().to_str().unwrap();
            let out_name = fname.replace(".schedule.json", ".schedule.capnp.bin");
            let out_path = out_dir.join(out_name);
            match convert_file(&in_path, &out_path) {
                Ok((json_bytes, bin_bytes)) => {
                    println!(
                        "{}: {} B JSON -> {} B Cap'n Proto ({:.2}x)",
                        fname,
                        json_bytes,
                        bin_bytes,
                        json_bytes as f64 / bin_bytes as f64
                    );
                }
                Err(e) => {
                    eprintln!("Error converting {}: {e}", in_path.display());
                    process::exit(1);
                }
            }
        }
        return;
    }

    if args.len() == 3 {
        match convert_file(Path::new(&args[1]), Path::new(&args[2])) {
            Ok((j, b)) => println!("{j} B -> {b} B"),
            Err(e) => {
                eprintln!("{e}");
                process::exit(1);
            }
        }
        return;
    }

    eprintln!("Usage:\n  shard_convert <in.schedule.json> <out.schedule.capnp.bin>\n  shard_convert --dir <inDir> <outDir>");
    process::exit(2);
}
