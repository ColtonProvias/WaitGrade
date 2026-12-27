#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

pub fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("repo root")
        .to_path_buf()
}

pub struct TempDirGuard(PathBuf);

impl TempDirGuard {
    pub fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("waitgrade-{prefix}-{}-{nanos}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir temp dir");
        Self(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn build_zip_bytes(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for &(name, contents) in files {
            zw.start_file(name, opts).expect("start zip entry");
            zw.write_all(contents).expect("write zip entry");
        }
        zw.finish().expect("finish zip");
    }
    buf.into_inner()
}

pub fn build_zip(files: &[(&str, &str)]) -> Vec<u8> {
    let byte_files: Vec<(&str, &[u8])> = files.iter().map(|&(k, v)| (k, v.as_bytes())).collect();
    build_zip_bytes(&byte_files)
}

pub fn assert_constituent_generated_at(
    index_val: &serde_json::Value,
    files: &std::collections::BTreeMap<String, Vec<u8>>,
) {
    use serde_json::Value;
    use std::collections::HashMap;

    let feed_meta_obj = index_val["feedMeta"].as_object().expect("feedMeta");
    let mut feed_max_date = HashMap::<&str, &str>::new();
    let mut region_max_date = HashMap::<&str, &str>::new();
    for (fid, fm) in feed_meta_obj {
        let dates = &fm["dates"];
        let max_d = [
            dates["weekday"].as_str().unwrap_or(""),
            dates["saturday"].as_str().unwrap_or(""),
            dates["sunday"].as_str().unwrap_or(""),
        ]
        .into_iter()
        .filter(|d| !d.is_empty())
        .max()
        .expect("feed rep date");
        feed_max_date.insert(fid.as_str(), max_d);
        if let Some(reg) = fm["region"].as_str() {
            region_max_date
                .entry(reg)
                .and_modify(|cur| {
                    if max_d > *cur {
                        *cur = max_d;
                    }
                })
                .or_insert(max_d);
        }
    }
    for (reg, max_d) in &region_max_date {
        let expected_iso = format!("{max_d}T00:00:00.000Z");
        for rel in [
            format!("regions/{reg}.search.json"),
            format!("geo/{reg}.stops.json"),
            format!("geo/{reg}.places.json"),
        ] {
            if let Some(raw) = files.get(&rel) {
                let v: Value = serde_json::from_slice(raw).expect("parse region json");
                assert_eq!(
                    v["generatedAt"].as_str(),
                    Some(expected_iso.as_str()),
                    "{rel} generatedAt must match region constituent feed rep_date"
                );
            }
        }
    }
    for (rel, raw) in files {
        if rel.starts_with("locations/") && rel.ends_with(".json") {
            let v: Value = serde_json::from_slice(raw).expect("parse location json");
            let max_d = v["stations"]
                .as_array()
                .expect("location stations")
                .iter()
                .flat_map(|st| st["feeds"].as_array().into_iter().flatten())
                .filter_map(|f| f.as_str().and_then(|fid| feed_max_date.get(fid).copied()))
                .max();
            if let Some(d) = max_d {
                let expected_iso = format!("{d}T00:00:00.000Z");
                assert_eq!(
                    v["generatedAt"].as_str(),
                    Some(expected_iso.as_str()),
                    "{rel} generatedAt must match location constituent feed rep_date"
                );
            }
        }
    }
}

pub fn assert_single_line_parity(
    shard_bytes: &[u8],
    agency_name: &str,
    region: &str,
    modes: Vec<waitgrade_core::types::ModeCode>,
    feed_kind: &str,
    expected_lines: &[(String, String, String)],
) {
    use waitgrade_core::line_eval::{
        evaluate_agency_reports_from_shard, evaluate_line_report_from_shard, AgencyReportInput,
        LineReportInput,
    };
    let loaded = waitgrade_core::shard_io::LoadedShard::from_bytes(shard_bytes)
        .expect("load shard for single-line parity");
    let bundle = evaluate_agency_reports_from_shard(
        &loaded,
        AgencyReportInput {
            agency_name,
            region,
            modes,
            feed_kind,
            station_count: None,
            station_distribution: None,
            health: None,
        },
    );
    for (line_eid, agency_eid, slug) in expected_lines {
        let expected = bundle
            .lines
            .iter()
            .find(|l| l.line_slug == *slug)
            .unwrap_or_else(|| panic!("line {slug} missing from bundle"));
        let single = evaluate_line_report_from_shard(
            &loaded,
            LineReportInput {
                entity_id: line_eid,
                agency_entity_id: agency_eid,
                line_slug: slug,
                agency_name,
                region,
                feed_kind,
            },
        )
        .unwrap_or_else(|| panic!("single line eval failed for {slug}"));
        assert_eq!(single.line_slug, expected.line_slug);
        assert_eq!(single.stops, expected.stops);
        assert_eq!(single.entity_id, *line_eid);
        assert_eq!(single.agency_entity_id, *agency_eid);
    }
}
