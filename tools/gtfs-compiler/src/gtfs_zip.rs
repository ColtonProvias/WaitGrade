//! Bounded extraction of required GTFS tables from `.zip` archives.
//!
//! Defends against ZIP bombs, forged uncompressed-size headers, and excessive
//! entry counts before handing raw CSV bytes to the parser.

use std::collections::HashMap;
use std::io::{Cursor, Read};

use zip::ZipArchive;

/// Maximum initial buffer capacity pre-allocated from a ZIP header's declared size.
pub const MAX_PREALLOC_BYTES: usize = 16 * 1024 * 1024;

/// Maximum decompressed size allowed for any single needed GTFS table (1 GiB).
pub const MAX_TABLE_BYTES: u64 = 1024 * 1024 * 1024;

/// Maximum cumulative decompressed bytes extracted from one GTFS archive (1.5 GiB).
pub const MAX_TOTAL_BYTES: u64 = 1536 * 1024 * 1024;

/// Maximum number of entries allowed in a GTFS ZIP central directory.
pub const MAX_ZIP_ENTRIES: usize = 4_096;

/// Lowercased GTFS table basenames extracted by the compiler.
pub const NEEDED_GTFS_TABLES: &[&str] = &[
    "agency.txt",
    "routes.txt",
    "stops.txt",
    "trips.txt",
    "stop_times.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "transfers.txt",
];

/// Configurable safety limits for extracting needed GTFS tables from a ZIP archive.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GtfsZipLimits {
    pub max_prealloc_bytes: usize,
    pub max_table_bytes: u64,
    pub max_total_bytes: u64,
    pub max_entries: usize,
}

/// Default extraction limits used when compiling GTFS feeds.
pub const DEFAULT_GTFS_ZIP_LIMITS: GtfsZipLimits = GtfsZipLimits {
    max_prealloc_bytes: MAX_PREALLOC_BYTES,
    max_table_bytes: MAX_TABLE_BYTES,
    max_total_bytes: MAX_TOTAL_BYTES,
    max_entries: MAX_ZIP_ENTRIES,
};

fn bounded_prealloc_capacity(declared_size: u64, limits: GtfsZipLimits, allowed: u64) -> usize {
    let capped = declared_size
        .min(limits.max_prealloc_bytes as u64)
        .min(allowed);
    usize::try_from(capped).unwrap_or(limits.max_prealloc_bytes)
}

/// Extracts needed GTFS tables from `zip_bytes` using [`DEFAULT_GTFS_ZIP_LIMITS`].
pub fn extract_needed_gtfs_files(
    name: &str,
    zip_bytes: &[u8],
) -> Result<HashMap<String, Vec<u8>>, String> {
    extract_needed_gtfs_files_with_limits(name, zip_bytes, DEFAULT_GTFS_ZIP_LIMITS)
}

/// Extracts needed GTFS tables from `zip_bytes` while enforcing `limits`.
///
/// Non-needed entries (such as `shapes.txt`), directory entries, and duplicate
/// basenames after the first occurrence are skipped without decompression.
pub fn extract_needed_gtfs_files_with_limits(
    name: &str,
    zip_bytes: &[u8],
    limits: GtfsZipLimits,
) -> Result<HashMap<String, Vec<u8>>, String> {
    let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| format!("failed opening GTFS zip for {name}: {e}"))?;
    if archive.len() > limits.max_entries {
        return Err(format!(
            "GTFS zip for {name} exceeds entry limit ({} > {})",
            archive.len(),
            limits.max_entries
        ));
    }

    let mut files = HashMap::<String, Vec<u8>>::new();
    let mut total_extracted: u64 = 0;

    for i in 0..archive.len() {
        let file = archive
            .by_index(i)
            .map_err(|e| format!("zip entry error in {name}: {e}"))?;
        if file.is_dir() {
            continue;
        }
        let entry_name = file
            .name()
            .map_err(|e| format!("zip entry error in {name}: {e}"))?;
        let tail = entry_name.rsplit('/').next().unwrap_or("");
        let base = tail.to_ascii_lowercase();
        if !NEEDED_GTFS_TABLES.contains(&base.as_str()) || files.contains_key(&base) {
            continue;
        }

        let declared_size = file.size();
        if declared_size > limits.max_table_bytes {
            return Err(format!(
                "{base} in {name} exceeds per-file decompressed limit ({declared_size} > {} bytes)",
                limits.max_table_bytes
            ));
        }

        let remaining_total = limits.max_total_bytes.saturating_sub(total_extracted);
        let allowed = limits.max_table_bytes.min(remaining_total);
        let initial_cap = bounded_prealloc_capacity(declared_size, limits, allowed);
        let mut buf = Vec::with_capacity(initial_cap);
        file.take(allowed.saturating_add(1))
            .read_to_end(&mut buf)
            .map_err(|e| format!("failed reading {base} in {name}: {e}"))?;

        let read_bytes = buf.len() as u64;
        if read_bytes > limits.max_table_bytes {
            return Err(format!(
                "{base} in {name} exceeds per-file decompressed limit (> {} bytes)",
                limits.max_table_bytes
            ));
        }
        if total_extracted.saturating_add(read_bytes) > limits.max_total_bytes {
            return Err(format!(
                "GTFS zip for {name} exceeds total decompressed limit (> {} bytes) while reading {base}",
                limits.max_total_bytes
            ));
        }

        total_extracted = total_extracted.saturating_add(read_bytes);
        files.insert(base, buf);
    }

    Ok(files)
}

#[cfg(test)]
mod tests {
    use std::io::{Cursor, Write};

    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    use super::*;
    use crate::gtfs::{GtfsFeed, RouteFilter};

    fn build_zip(entries: &[(&str, &[u8], CompressionMethod, bool)]) -> Vec<u8> {
        let mut cur = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cur);
            for (name, body, method, large_file) in entries {
                let opts = SimpleFileOptions::default()
                    .compression_method(*method)
                    .large_file(*large_file);
                zip.start_file(*name, opts).unwrap();
                zip.write_all(body).unwrap();
            }
            zip.finish().unwrap();
        }
        cur.into_inner()
    }

    fn patch_u32_le(buf: &mut [u8], offset: usize, value: u32) {
        buf[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }

    fn patch_u64_le(buf: &mut [u8], offset: usize, value: u64) {
        buf[offset..offset + 8].copy_from_slice(&value.to_le_bytes());
    }

    fn patch_standard_uncompressed_size(zip: &mut [u8], new_size: u32) {
        let lfh_sig = [0x50, 0x4b, 0x03, 0x04];
        let cdh_sig = [0x50, 0x4b, 0x01, 0x02];
        for i in 0..zip.len().saturating_sub(46) {
            if zip[i..i + 4] == lfh_sig {
                patch_u32_le(zip, i + 22, new_size);
            } else if zip[i..i + 4] == cdh_sig {
                patch_u32_le(zip, i + 24, new_size);
            }
        }
    }

    fn patch_zip64_extra_uncompressed_size(extra: &mut [u8], new_size: u64) -> bool {
        let mut pos = 0;
        while pos + 4 <= extra.len() {
            let tag = u16::from_le_bytes([extra[pos], extra[pos + 1]]);
            let data_len = u16::from_le_bytes([extra[pos + 2], extra[pos + 3]]) as usize;
            let data_start = pos + 4;
            let data_end = data_start + data_len;
            if data_end > extra.len() {
                break;
            }
            if tag == 0x0001 && data_len >= 8 {
                patch_u64_le(extra, data_start, new_size);
                return true;
            }
            pos = data_end;
        }
        false
    }

    fn patch_single_entry_zip64_uncompressed_size(zip: &mut [u8], new_size: u64) {
        let lfh_sig = [0x50, 0x4b, 0x03, 0x04];
        let cdh_sig = [0x50, 0x4b, 0x01, 0x02];
        let mut patched_lfh = false;
        let mut patched_cdh = false;

        let mut i = 0;
        while i + 46 <= zip.len() {
            if zip[i..i + 4] == lfh_sig {
                let name_len = u16::from_le_bytes([zip[i + 26], zip[i + 27]]) as usize;
                let extra_len = u16::from_le_bytes([zip[i + 28], zip[i + 29]]) as usize;
                patch_u32_le(zip, i + 22, u32::MAX);
                let extra_start = i + 30 + name_len;
                let extra_end = extra_start + extra_len;
                if extra_end <= zip.len()
                    && patch_zip64_extra_uncompressed_size(
                        &mut zip[extra_start..extra_end],
                        new_size,
                    )
                {
                    patched_lfh = true;
                }
            } else if zip[i..i + 4] == cdh_sig {
                let name_len = u16::from_le_bytes([zip[i + 28], zip[i + 29]]) as usize;
                let extra_len = u16::from_le_bytes([zip[i + 30], zip[i + 31]]) as usize;
                patch_u32_le(zip, i + 24, u32::MAX);
                let extra_start = i + 46 + name_len;
                let extra_end = extra_start + extra_len;
                if extra_end <= zip.len()
                    && patch_zip64_extra_uncompressed_size(
                        &mut zip[extra_start..extra_end],
                        new_size,
                    )
                {
                    patched_cdh = true;
                }
            }
            i += 1;
        }
        assert!(patched_lfh, "failed to patch ZIP64 local file header");
        assert!(
            patched_cdh,
            "failed to patch ZIP64 central directory header"
        );
    }

    #[test]
    fn rejects_forged_10gib_zip64_header_in_feed_loader() {
        let mut zip_bytes = build_zip(&[(
            "stop_times.txt",
            b"trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
            CompressionMethod::Deflated,
            true,
        )]);
        let forged_size: u64 = 10 * 1024 * 1024 * 1024;
        patch_single_entry_zip64_uncompressed_size(&mut zip_bytes, forged_size);

        let err = GtfsFeed::from_zip_bytes_with_options(
            "test-forged-zip64",
            &zip_bytes,
            &RouteFilter::default(),
            false,
        )
        .err()
        .expect("expected per-file decompressed limit error");
        assert!(
            err.contains("per-file decompressed limit"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn caps_preallocation_capacity_and_allows_forged_header_below_table_limit() {
        let five_hundred_mib: u64 = 500 * 1024 * 1024;
        assert_eq!(
            bounded_prealloc_capacity(
                five_hundred_mib,
                DEFAULT_GTFS_ZIP_LIMITS,
                DEFAULT_GTFS_ZIP_LIMITS.max_table_bytes
            ),
            MAX_PREALLOC_BYTES
        );
        assert_eq!(
            bounded_prealloc_capacity(
                u64::MAX,
                DEFAULT_GTFS_ZIP_LIMITS,
                DEFAULT_GTFS_ZIP_LIMITS.max_table_bytes
            ),
            MAX_PREALLOC_BYTES
        );
        assert_eq!(
            bounded_prealloc_capacity(1024, DEFAULT_GTFS_ZIP_LIMITS, 512),
            512
        );

        let payload = b"stop_id,stop_name\nS1,Main\n";
        let mut zip_bytes =
            build_zip(&[("stops.txt", payload, CompressionMethod::Deflated, false)]);
        patch_standard_uncompressed_size(&mut zip_bytes, 64 * 1024);

        let limits = GtfsZipLimits {
            max_prealloc_bytes: 1024,
            max_table_bytes: 128 * 1024,
            max_total_bytes: 128 * 1024,
            max_entries: 16,
        };
        let files =
            extract_needed_gtfs_files_with_limits("forged-mid", &zip_bytes, limits).unwrap();
        assert_eq!(
            files.get("stops.txt").map(Vec::as_slice),
            Some(payload.as_slice())
        );
    }

    #[test]
    fn catches_deflate_bomb_even_with_low_forged_header() {
        let bomb = vec![0u8; 256 * 1024];
        let unpatched_zip =
            build_zip(&[("stop_times.txt", &bomb, CompressionMethod::Deflated, false)]);
        let limits = GtfsZipLimits {
            max_prealloc_bytes: 1024,
            max_table_bytes: 4096,
            max_total_bytes: 8192,
            max_entries: 16,
        };
        let err = extract_needed_gtfs_files_with_limits("bomb-unpatched", &unpatched_zip, limits)
            .unwrap_err();
        assert!(
            err.contains("per-file decompressed limit"),
            "unexpected error: {err}"
        );

        let mut patched_zip = unpatched_zip;
        patch_standard_uncompressed_size(&mut patched_zip, 100);
        let err = extract_needed_gtfs_files_with_limits("bomb-low-header", &patched_zip, limits)
            .unwrap_err();
        assert!(
            err.contains("per-file decompressed limit")
                || err.contains("larger than its declared uncompressed size"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn rejects_cumulative_total_extracted_overflow() {
        let chunk = vec![b'a'; 4096];
        let zip_bytes = build_zip(&[
            ("stops.txt", &chunk, CompressionMethod::Deflated, false),
            ("trips.txt", &chunk, CompressionMethod::Deflated, false),
            ("stop_times.txt", &chunk, CompressionMethod::Deflated, false),
        ]);
        let limits = GtfsZipLimits {
            max_prealloc_bytes: 1024,
            max_table_bytes: 4096,
            max_total_bytes: 8192,
            max_entries: 16,
        };
        let err =
            extract_needed_gtfs_files_with_limits("cumulative", &zip_bytes, limits).unwrap_err();
        assert!(
            err.contains("total decompressed limit") && err.contains("stop_times.txt"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn accepts_exact_table_and_total_boundaries_with_empty_extra_file() {
        let half = vec![b'x'; 4096];
        let zip_bytes = build_zip(&[
            ("stops.txt", &half, CompressionMethod::Stored, false),
            ("trips.txt", &half, CompressionMethod::Stored, false),
            ("transfers.txt", b"", CompressionMethod::Stored, false),
        ]);
        let limits = GtfsZipLimits {
            max_prealloc_bytes: 1024,
            max_table_bytes: 4096,
            max_total_bytes: 8192,
            max_entries: 16,
        };
        let files = extract_needed_gtfs_files_with_limits("exact", &zip_bytes, limits).unwrap();
        assert_eq!(
            files.get("stops.txt").map(Vec::as_slice),
            Some(half.as_slice())
        );
        assert_eq!(
            files.get("trips.txt").map(Vec::as_slice),
            Some(half.as_slice())
        );
        assert_eq!(files.get("transfers.txt").map(Vec::as_slice), Some(&[][..]));
    }

    #[test]
    fn skips_large_non_needed_entries_under_tight_limits() {
        let shapes = vec![b's'; 256 * 1024];
        let stops = b"stop_id\nS1\n";
        let zip_bytes = build_zip(&[
            ("shapes.txt", &shapes, CompressionMethod::Deflated, false),
            ("stops.txt", stops, CompressionMethod::Deflated, false),
        ]);
        let limits = GtfsZipLimits {
            max_prealloc_bytes: 128,
            max_table_bytes: 1024,
            max_total_bytes: 1024,
            max_entries: 16,
        };
        let files =
            extract_needed_gtfs_files_with_limits("skip-shapes", &zip_bytes, limits).unwrap();
        assert!(!files.contains_key("shapes.txt"));
        assert_eq!(
            files.get("stops.txt").map(Vec::as_slice),
            Some(stops.as_slice())
        );
    }

    #[test]
    fn rejects_zip_exceeding_entry_limit() {
        let zip_bytes = build_zip(&[
            ("agency.txt", b"a", CompressionMethod::Stored, false),
            ("stops.txt", b"b", CompressionMethod::Stored, false),
            ("routes.txt", b"c", CompressionMethod::Stored, false),
        ]);
        let limits = GtfsZipLimits {
            max_prealloc_bytes: 128,
            max_table_bytes: 1024,
            max_total_bytes: 1024,
            max_entries: 2,
        };
        let err =
            extract_needed_gtfs_files_with_limits("too-many", &zip_bytes, limits).unwrap_err();
        assert!(err.contains("entry limit"), "unexpected error: {err}");
    }

    #[test]
    fn normalizes_nested_case_skips_directories_and_keeps_first_duplicate() {
        let mut cur = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut cur);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zip.add_directory("Nested/", opts).unwrap();
            zip.start_file("Nested/STOPS.TXT", opts).unwrap();
            zip.write_all(b"first").unwrap();
            zip.start_file("other/stops.txt", opts).unwrap();
            zip.write_all(b"second").unwrap();
            zip.finish().unwrap();
        }
        let files = extract_needed_gtfs_files("normalize", &cur.into_inner()).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(
            files.get("stops.txt").map(Vec::as_slice),
            Some(&b"first"[..])
        );
    }
}
