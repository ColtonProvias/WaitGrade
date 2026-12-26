//! Integration tests for bounded GTFS ZIP metadata extraction and streamed `stop_times.txt`
//! ingestion, including ZIP64 forged-header, deflate-bomb, and exact-boundary defenses.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{Cursor, Read, Write};

use gtfs_compiler::gtfs::{GtfsFeed, RouteFilter};
use gtfs_compiler::gtfs_zip::{
    GtfsZipLimits, GtfsZipTables, MAX_STREAMED_TABLE_BYTES, MAX_TABLE_BYTES,
};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

fn build_zip(entries: &[(&str, &[u8], CompressionMethod, bool)]) -> Vec<u8> {
    let mut cur = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cur);
        for (name, body, method, large_file) in entries {
            let opts = SimpleFileOptions::default()
                .compression_method(*method)
                .large_file(*large_file);
            zip.start_file(*name, opts).expect("start zip entry");
            zip.write_all(body).expect("write zip entry");
        }
        zip.finish().expect("finish zip archive");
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
                && patch_zip64_extra_uncompressed_size(&mut zip[extra_start..extra_end], new_size)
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
                && patch_zip64_extra_uncompressed_size(&mut zip[extra_start..extra_end], new_size)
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

fn read_streamed_stop_times(tables: &mut GtfsZipTables<'_>) -> Result<Option<Vec<u8>>, String> {
    tables.stream_stop_times(|reader| {
        let mut out = Vec::new();
        reader
            .read_to_end(&mut out)
            .map_err(|e| format!("read error: {e}"))?;
        Ok(out)
    })
}

fn minimal_feed_tables() -> Vec<(&'static str, &'static [u8])> {
    vec![
        (
            "routes.txt",
            b"route_id,route_short_name,route_long_name,route_type\nR1,M1,Line 1,1\n",
        ),
        (
            "stops.txt",
            b"stop_id,stop_name,stop_lat,stop_lon\nS1,Alpha,47.37,8.54\nS2,Beta,47.38,8.55\n",
        ),
        ("trips.txt", b"route_id,service_id,trip_id\nR1,WKD,T1\n"),
    ]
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

fn limits_with(table: u64, buf_total: u64, streamed: u64, total: u64) -> GtfsZipLimits {
    GtfsZipLimits {
        max_prealloc_bytes: 1024,
        max_table_bytes: table,
        max_buffered_total_bytes: buf_total,
        max_streamed_table_bytes: streamed,
        max_total_bytes: total,
        max_entries: 16,
    }
}

fn assert_bomb_rejected(err: &str) {
    assert!(
        err.contains("per-file decompressed limit")
            || err.contains("larger than its declared uncompressed size"),
        "unexpected error: {err}"
    );
}

#[test]
fn default_limits_accept_over_1gib_streamed_zip64_header_and_reject_above_4gib() {
    let header_csv = b"trip_id,arrival_time,departure_time,stop_id,stop_sequence\n";
    let mut sbb_zip = build_zip(&[(
        "stop_times.txt",
        header_csv,
        CompressionMethod::Deflated,
        true,
    )]);
    patch_single_entry_zip64_uncompressed_size(&mut sbb_zip, 1_767_736_136);
    let mut tables = GtfsZipTables::open("ch-sbb-header", &sbb_zip).unwrap();
    assert!(tables.has_stop_times());
    assert!(read_streamed_stop_times(&mut tables).unwrap().is_some());

    let mut exact_4gib = build_zip(&[(
        "stop_times.txt",
        header_csv,
        CompressionMethod::Deflated,
        true,
    )]);
    patch_single_entry_zip64_uncompressed_size(&mut exact_4gib, MAX_STREAMED_TABLE_BYTES);
    assert!(GtfsZipTables::open("exact-4gib", &exact_4gib).is_ok());

    let mut over_4gib = build_zip(&[(
        "stop_times.txt",
        header_csv,
        CompressionMethod::Deflated,
        true,
    )]);
    patch_single_entry_zip64_uncompressed_size(&mut over_4gib, MAX_STREAMED_TABLE_BYTES + 1);
    let err = GtfsZipTables::open("over-4gib", &over_4gib).err().unwrap();
    assert!(
        err.contains("per-file decompressed limit"),
        "unexpected: {err}"
    );

    let mut buffered_over_1gib = build_zip(&[(
        "trips.txt",
        b"route_id,service_id,trip_id\n",
        CompressionMethod::Deflated,
        true,
    )]);
    patch_single_entry_zip64_uncompressed_size(&mut buffered_over_1gib, MAX_TABLE_BYTES + 1);
    let err = GtfsZipTables::open("buffered-over-1gib", &buffered_over_1gib)
        .err()
        .unwrap();
    assert!(
        err.contains("per-file decompressed limit"),
        "unexpected: {err}"
    );
}

#[test]
fn allows_forged_buffered_header_below_table_limit() {
    let payload = b"stop_id,stop_name\nS1,Main\n";
    let mut zip_bytes = build_zip(&[("stops.txt", payload, CompressionMethod::Deflated, false)]);
    patch_standard_uncompressed_size(&mut zip_bytes, 64 * 1024);
    let limits = limits_with(128 * 1024, 128 * 1024, 256 * 1024, 256 * 1024);
    let tables = GtfsZipTables::open_with_limits("forged-mid", &zip_bytes, limits).unwrap();
    assert_eq!(tables.get("stops.txt"), Some(payload.as_slice()));
}

#[test]
fn catches_deflate_bomb_in_buffered_table_with_high_and_low_forged_header() {
    let bomb = vec![0u8; 256 * 1024];
    let unpatched_zip = build_zip(&[("trips.txt", &bomb, CompressionMethod::Deflated, false)]);
    let limits = limits_with(4096, 8192, 8192, 16384);
    let err = GtfsZipTables::open_with_limits("bomb-buffered", &unpatched_zip, limits)
        .err()
        .unwrap();
    assert!(
        err.contains("per-file decompressed limit"),
        "unexpected: {err}"
    );

    let mut patched_zip = unpatched_zip;
    patch_standard_uncompressed_size(&mut patched_zip, 100);
    let err = GtfsZipTables::open_with_limits("bomb-buffered-low", &patched_zip, limits)
        .err()
        .unwrap();
    assert_bomb_rejected(&err);
}

#[test]
fn catches_deflate_bomb_in_streamed_stop_times_including_feed_loader() {
    let bomb = vec![b'a'; 256 * 1024];
    let unpatched_zip = build_zip(&[("stop_times.txt", &bomb, CompressionMethod::Deflated, false)]);
    let limits = limits_with(4096, 8192, 4096, 8192);
    let err = GtfsZipTables::open_with_limits("bomb-stream-unpatched", &unpatched_zip, limits)
        .err()
        .unwrap();
    assert!(
        err.contains("per-file decompressed limit"),
        "unexpected: {err}"
    );

    let mut patched_zip = unpatched_zip;
    patch_standard_uncompressed_size(&mut patched_zip, 100);
    let mut tables =
        GtfsZipTables::open_with_limits("bomb-stream-low", &patched_zip, limits).unwrap();
    assert_bomb_rejected(&read_streamed_stop_times(&mut tables).err().unwrap());

    // Header-phase bomb inside GtfsFeed (ensures csv::Reader::headers never swallows IO errors).
    let err = GtfsFeed::from_zip_bytes_with_limits(
        "bomb-feed-header",
        &patched_zip,
        &RouteFilter::default(),
        false,
        limits,
    )
    .err()
    .unwrap();
    assert_bomb_rejected(&err);

    // Mid-stream CSV record bomb inside GtfsFeed after a valid header line.
    let mut mid_bomb =
        Vec::from(&b"trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"[..]);
    for i in 0..8000 {
        mid_bomb.extend_from_slice(format!("T1,08:00:00,08:00:00,S1,{i}\n").as_bytes());
    }
    let mut mid_zip = build_zip(&[(
        "stop_times.txt",
        &mid_bomb,
        CompressionMethod::Deflated,
        false,
    )]);
    patch_standard_uncompressed_size(&mut mid_zip, 200);
    let err = GtfsFeed::from_zip_bytes_with_limits(
        "bomb-feed-midstream",
        &mid_zip,
        &RouteFilter::default(),
        false,
        limits,
    )
    .err()
    .unwrap();
    assert_bomb_rejected(&err);
}

#[test]
fn streamed_stop_times_exceeds_buffered_table_cap_under_streaming_cap() {
    let mut stop_times =
        String::from("trip_id,arrival_time,departure_time,stop_id,stop_sequence\n");
    for i in 0..80 {
        let tid = if i == 0 { "T1" } else { "T_SKIP" };
        stop_times.push_str(&format!("{tid},08:00:00,08:00:00,S1,{}\n", i * 2 + 1));
        stop_times.push_str(&format!("{tid},08:05:00,08:05:00,S2,{}\n", i * 2 + 2));
    }
    assert!(stop_times.len() > 4096);

    let mut entries: Vec<(&str, &[u8], CompressionMethod, bool)> = minimal_feed_tables()
        .into_iter()
        .map(|(n, b)| (n, b, CompressionMethod::Deflated, false))
        .collect();
    entries.push((
        "stop_times.txt",
        stop_times.as_bytes(),
        CompressionMethod::Deflated,
        false,
    ));
    let zip_bytes = build_zip(&entries);

    // Tight buffered table cap (1024 B) is far smaller than stop_times.txt (> 4 KiB),
    // while max_streamed_table_bytes (16 KiB) permits streaming stop_times.txt cleanly.
    let limits = GtfsZipLimits {
        max_prealloc_bytes: 512,
        max_table_bytes: 1024,
        max_buffered_total_bytes: 2048,
        max_streamed_table_bytes: 16 * 1024,
        max_total_bytes: 18 * 1024,
        max_entries: 16,
    };
    let feed = GtfsFeed::from_zip_bytes_with_limits(
        "stream-above-buffered-cap",
        &zip_bytes,
        &RouteFilter::default(),
        false,
        limits,
    )
    .expect("streamed stop_times.txt above buffered cap should parse cleanly");
    assert_eq!(feed.trip_stops.get("T1").map(Vec::len), Some(2));
}

#[test]
fn enforces_exact_boundaries_and_cumulative_overflow_across_buffered_and_streamed() {
    let half = vec![b'x'; 4096];
    let exact_limits = GtfsZipLimits {
        max_prealloc_bytes: 1024,
        max_table_bytes: 4096,
        max_buffered_total_bytes: 8192,
        max_streamed_table_bytes: 4096,
        max_total_bytes: 8192,
        max_entries: 16,
    };

    // Buffered exact boundary + empty streamed stop_times.txt succeeds.
    let exact_zip = build_zip(&[
        ("stops.txt", &half, CompressionMethod::Stored, false),
        ("trips.txt", &half, CompressionMethod::Stored, false),
        ("transfers.txt", b"", CompressionMethod::Stored, false),
        ("stop_times.txt", b"", CompressionMethod::Stored, false),
    ]);
    let mut tables =
        GtfsZipTables::open_with_limits("exact-empty-stream", &exact_zip, exact_limits).unwrap();
    assert_eq!(tables.get("stops.txt"), Some(half.as_slice()));
    assert_eq!(tables.get("trips.txt"), Some(half.as_slice()));
    assert_eq!(tables.get("transfers.txt"), Some(&[][..]));
    assert_eq!(read_streamed_stop_times(&mut tables).unwrap(), Some(vec![]));

    // 1 extra byte in streamed stop_times.txt overflows cumulative total limit.
    let overflow_zip = build_zip(&[
        ("stops.txt", &half, CompressionMethod::Stored, false),
        ("trips.txt", &half, CompressionMethod::Stored, false),
        ("stop_times.txt", b"z", CompressionMethod::Stored, false),
    ]);
    let mut tables =
        GtfsZipTables::open_with_limits("cumulative", &overflow_zip, exact_limits).unwrap();
    let err =
        read_streamed_stop_times(&mut tables).expect_err("expected cumulative total limit error");
    assert!(
        err.contains("total decompressed limit") && err.contains("stop_times.txt"),
        "unexpected error: {err}"
    );

    // Streamed stop_times.txt exact boundary (4096) passes; 4097 fails with per-file limit.
    let streamed_exact =
        build_zip(&[("stop_times.txt", &half, CompressionMethod::Deflated, false)]);
    let mut tables =
        GtfsZipTables::open_with_limits("stream-exact", &streamed_exact, exact_limits).unwrap();
    assert_eq!(
        read_streamed_stop_times(&mut tables).unwrap().as_deref(),
        Some(half.as_slice())
    );

    let over_one = vec![b'x'; 4097];
    let mut streamed_over = build_zip(&[(
        "stop_times.txt",
        &over_one,
        CompressionMethod::Deflated,
        false,
    )]);
    patch_standard_uncompressed_size(&mut streamed_over, 4096);
    let mut tables =
        GtfsZipTables::open_with_limits("stream-over-1", &streamed_over, exact_limits).unwrap();
    let err =
        read_streamed_stop_times(&mut tables).expect_err("expected streamed exact+1 rejection");
    assert_bomb_rejected(&err);

    // Buffered tables enforce max_buffered_total_bytes even when max_total_bytes is higher.
    let buffered_cap_limits = GtfsZipLimits {
        max_prealloc_bytes: 1024,
        max_table_bytes: 4096,
        max_buffered_total_bytes: 6000,
        max_streamed_table_bytes: 8192,
        max_total_bytes: 16384,
        max_entries: 16,
    };
    let buffered_over = build_zip(&[
        ("stops.txt", &half, CompressionMethod::Stored, false),
        ("trips.txt", &half, CompressionMethod::Stored, false),
    ]);
    let err = GtfsZipTables::open_with_limits("buffered-cap", &buffered_over, buffered_cap_limits)
        .err()
        .expect("expected buffered total cap error");
    assert!(
        err.contains("total decompressed limit") && err.contains("trips.txt"),
        "unexpected error: {err}"
    );
}

#[test]
fn skips_non_needed_entries_and_enforces_entry_limit() {
    let shapes = vec![b's'; 256 * 1024];
    let stops = b"stop_id\nS1\n";
    let zip_bytes = build_zip(&[
        ("shapes.txt", &shapes, CompressionMethod::Deflated, false),
        ("stops.txt", stops, CompressionMethod::Deflated, false),
    ]);
    let limits = GtfsZipLimits {
        max_prealloc_bytes: 128,
        max_table_bytes: 1024,
        max_buffered_total_bytes: 1024,
        max_streamed_table_bytes: 1024,
        max_total_bytes: 1024,
        max_entries: 16,
    };
    let tables = GtfsZipTables::open_with_limits("skip-shapes", &zip_bytes, limits).unwrap();
    assert_eq!(tables.get("shapes.txt"), None);
    assert_eq!(tables.get("stops.txt"), Some(stops.as_slice()));

    let too_many_zip = build_zip(&[
        ("agency.txt", b"a", CompressionMethod::Stored, false),
        ("stops.txt", b"b", CompressionMethod::Stored, false),
        ("routes.txt", b"c", CompressionMethod::Stored, false),
    ]);
    let tight_entries = GtfsZipLimits {
        max_entries: 2,
        ..limits
    };
    let err = GtfsZipTables::open_with_limits("too-many", &too_many_zip, tight_entries)
        .err()
        .expect("expected entry limit error");
    assert!(err.contains("entry limit"), "unexpected error: {err}");
}

#[test]
fn normalizes_nested_case_skips_directories_handles_bom_and_first_duplicate_wins() {
    let mut cur = Cursor::new(Vec::new());
    let mut stop_times_bom = Vec::from([0xEF, 0xBB, 0xBF]);
    stop_times_bom.extend_from_slice(
        b"\"trip_id\",\"arrival_time\",\"departure_time\",\"stop_id\",\"stop_sequence\"\n\
          T1,08:00:00,08:00:00,S1,1\n\
          T1,08:10:00,08:10:00,S2,2\n",
    );
    let duplicate_bomb = vec![b'z'; 256 * 1024];
    {
        let mut zip = ZipWriter::new(&mut cur);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.add_directory("Nested/", opts).unwrap();
        for (name, body) in minimal_feed_tables() {
            zip.start_file(format!("Nested/{}", name.to_ascii_uppercase()), opts)
                .unwrap();
            zip.write_all(body).unwrap();
        }
        zip.start_file("other/stops.txt", opts).unwrap();
        zip.write_all(b"stop_id,stop_name\nIGNORED,Ignored\n")
            .unwrap();
        zip.start_file("Nested/STOP_TIMES.TXT", opts).unwrap();
        zip.write_all(&stop_times_bom).unwrap();
        // Second duplicate stop_times.txt is huge and must be skipped without decompression.
        zip.start_file("other/stop_times.txt", opts).unwrap();
        zip.write_all(&duplicate_bomb).unwrap();
        zip.finish().unwrap();
    }
    let zip_bytes = cur.into_inner();
    let limits = GtfsZipLimits {
        max_prealloc_bytes: 512,
        max_table_bytes: 4096,
        max_buffered_total_bytes: 8192,
        max_streamed_table_bytes: 4096,
        max_total_bytes: 8192,
        max_entries: 32,
    };

    let feed = GtfsFeed::from_zip_bytes_with_limits(
        "nested-bom-dup",
        &zip_bytes,
        &RouteFilter::default(),
        false,
        limits,
    )
    .expect("nested uppercase BOM feed with skipped duplicate bomb should parse");
    assert!(feed.stops.contains_key("S1"));
    assert!(!feed.stops.contains_key("IGNORED"));
    assert_eq!(feed.trip_stops.get("T1").map(Vec::len), Some(2));
}
