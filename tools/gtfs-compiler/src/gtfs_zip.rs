//! Bounded extraction and streaming of required GTFS tables from `.zip` archives.
//!
//! Buffers small metadata tables in memory under tight ceilings while streaming
//! `stop_times.txt` directly from the ZIP entry through a bounded reader, defending
//! against ZIP bombs, forged uncompressed-size headers, and excessive entry counts.

use std::collections::HashMap;
use std::io::{self, Cursor, Read, Take};

use zip::read::ZipFile;
use zip::ZipArchive;

/// Maximum initial buffer capacity pre-allocated from a ZIP header's declared size.
pub const MAX_PREALLOC_BYTES: usize = 16 * 1024 * 1024;

/// Maximum decompressed size allowed for any single buffered GTFS metadata table (1 GiB).
pub const MAX_TABLE_BYTES: u64 = 1024 * 1024 * 1024;

/// Maximum cumulative decompressed bytes across buffered GTFS metadata tables (1.5 GiB).
pub const MAX_BUFFERED_TOTAL_BYTES: u64 = 1536 * 1024 * 1024;

/// Maximum decompressed size allowed for a streamed GTFS table such as `stop_times.txt` (4 GiB).
pub const MAX_STREAMED_TABLE_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Maximum cumulative decompressed bytes extracted or streamed from one GTFS archive (5 GiB).
pub const MAX_TOTAL_BYTES: u64 = 5 * 1024 * 1024 * 1024;

/// Maximum number of entries allowed in a GTFS ZIP central directory.
pub const MAX_ZIP_ENTRIES: usize = 4_096;

/// Lowercased GTFS metadata table basenames buffered in memory by the compiler.
pub const BUFFERED_GTFS_TABLES: &[&str] = &[
    "agency.txt",
    "routes.txt",
    "stops.txt",
    "trips.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "transfers.txt",
    "frequencies.txt",
    "location_groups.txt",
];

/// Lowercased GTFS table basename streamed directly from the ZIP archive.
pub const STREAMED_GTFS_TABLE: &str = "stop_times.txt";

/// All lowercased GTFS table basenames consumed by the compiler.
pub const NEEDED_GTFS_TABLES: &[&str] = &[
    "agency.txt",
    "routes.txt",
    "stops.txt",
    "trips.txt",
    "stop_times.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "transfers.txt",
    "frequencies.txt",
    "location_groups.txt",
];

/// Configurable safety limits for reading needed GTFS tables from a ZIP archive.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GtfsZipLimits {
    pub max_prealloc_bytes: usize,
    pub max_table_bytes: u64,
    pub max_buffered_total_bytes: u64,
    pub max_streamed_table_bytes: u64,
    pub max_total_bytes: u64,
    pub max_entries: usize,
}

/// Default extraction and streaming limits used when compiling GTFS feeds.
pub const DEFAULT_GTFS_ZIP_LIMITS: GtfsZipLimits = GtfsZipLimits {
    max_prealloc_bytes: MAX_PREALLOC_BYTES,
    max_table_bytes: MAX_TABLE_BYTES,
    max_buffered_total_bytes: MAX_BUFFERED_TOTAL_BYTES,
    max_streamed_table_bytes: MAX_STREAMED_TABLE_BYTES,
    max_total_bytes: MAX_TOTAL_BYTES,
    max_entries: MAX_ZIP_ENTRIES,
};

fn bounded_prealloc_capacity(declared_size: u64, limits: GtfsZipLimits, allowed: u64) -> usize {
    let capped = declared_size
        .min(limits.max_prealloc_bytes as u64)
        .min(allowed);
    usize::try_from(capped).unwrap_or(limits.max_prealloc_bytes)
}

/// Streaming reader enforcing per-table and archive-total decompressed byte limits.
pub struct BoundedZipReader<R: Read> {
    inner: Take<R>,
    feed_name: String,
    table_name: String,
    max_table_bytes: u64,
    max_total_bytes: u64,
    allowed: u64,
    bytes_read: u64,
    limit_error: Option<String>,
    io_error: Option<String>,
}

impl<R: Read> BoundedZipReader<R> {
    fn new(
        inner: R,
        feed_name: &str,
        table_name: &str,
        max_table_bytes: u64,
        max_total_bytes: u64,
        allowed: u64,
    ) -> Self {
        Self {
            inner: inner.take(allowed.saturating_add(1)),
            feed_name: feed_name.to_string(),
            table_name: table_name.to_string(),
            max_table_bytes,
            max_total_bytes,
            allowed,
            bytes_read: 0,
            limit_error: None,
            io_error: None,
        }
    }

    /// Number of decompressed bytes read so far from this entry.
    pub fn bytes_read(&self) -> u64 {
        self.bytes_read
    }

    fn take_limit_error(&mut self) -> Option<String> {
        self.limit_error.take()
    }

    fn take_io_error(&mut self) -> Option<String> {
        self.io_error.take()
    }
}

impl<R: Read> Read for BoundedZipReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if let Some(err) = &self.limit_error {
            return Err(io::Error::other(err.clone()));
        }
        let n = match self.inner.read(buf) {
            Ok(n) => n,
            Err(e) => {
                if e.kind() != io::ErrorKind::Interrupted && self.io_error.is_none() {
                    self.io_error = Some(e.to_string());
                }
                return Err(e);
            }
        };
        self.bytes_read = self.bytes_read.saturating_add(n as u64);
        if self.bytes_read > self.allowed {
            let msg = if self.bytes_read > self.max_table_bytes {
                format!(
                    "{} in {} exceeds per-file decompressed limit (> {} bytes)",
                    self.table_name, self.feed_name, self.max_table_bytes
                )
            } else {
                format!(
                    "GTFS zip for {} exceeds total decompressed limit (> {} bytes) while reading {}",
                    self.feed_name, self.max_total_bytes, self.table_name
                )
            };
            self.limit_error = Some(msg.clone());
            return Err(io::Error::other(msg));
        }
        Ok(n)
    }
}

/// Extracted buffered GTFS metadata tables paired with lazy bounded streaming for `stop_times.txt`.
pub struct GtfsZipTables<'a> {
    name: String,
    archive: ZipArchive<Cursor<&'a [u8]>>,
    buffered: HashMap<String, Vec<u8>>,
    stop_times_index: Option<usize>,
    buffered_bytes: u64,
    limits: GtfsZipLimits,
}

impl<'a> GtfsZipTables<'a> {
    /// Opens a GTFS ZIP archive using [`DEFAULT_GTFS_ZIP_LIMITS`].
    pub fn open(name: &str, zip_bytes: &'a [u8]) -> Result<Self, String> {
        Self::open_with_limits(name, zip_bytes, DEFAULT_GTFS_ZIP_LIMITS)
    }

    /// Opens a GTFS ZIP archive while enforcing `limits`.
    ///
    /// Small metadata tables in [`BUFFERED_GTFS_TABLES`] are extracted into memory.
    /// `stop_times.txt` is validated by declared size and indexed for lazy bounded streaming
    /// via [`Self::stream_stop_times`]. Non-needed entries (such as `shapes.txt`), directory
    /// entries, and duplicate basenames after the first occurrence are skipped without
    /// decompression.
    pub fn open_with_limits(
        name: &str,
        zip_bytes: &'a [u8],
        limits: GtfsZipLimits,
    ) -> Result<Self, String> {
        let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
            .map_err(|e| format!("failed opening GTFS zip for {name}: {e}"))?;
        if archive.len() > limits.max_entries {
            return Err(format!(
                "GTFS zip for {name} exceeds entry limit ({} > {})",
                archive.len(),
                limits.max_entries
            ));
        }

        let mut buffered = HashMap::<String, Vec<u8>>::new();
        let mut stop_times_index: Option<usize> = None;
        let mut buffered_bytes: u64 = 0;
        let buffered_total_cap = limits.max_buffered_total_bytes.min(limits.max_total_bytes);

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

            if base == STREAMED_GTFS_TABLE {
                if stop_times_index.is_some() {
                    continue;
                }
                let declared_size = file.size();
                if declared_size > limits.max_streamed_table_bytes {
                    return Err(format!(
                        "{base} in {name} exceeds per-file decompressed limit ({declared_size} > {} bytes)",
                        limits.max_streamed_table_bytes
                    ));
                }
                stop_times_index = Some(i);
                continue;
            }

            if !BUFFERED_GTFS_TABLES.contains(&base.as_str()) || buffered.contains_key(&base) {
                continue;
            }

            let declared_size = file.size();
            if declared_size > limits.max_table_bytes {
                return Err(format!(
                    "{base} in {name} exceeds per-file decompressed limit ({declared_size} > {} bytes)",
                    limits.max_table_bytes
                ));
            }

            let remaining_total = buffered_total_cap.saturating_sub(buffered_bytes);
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
            if buffered_bytes.saturating_add(read_bytes) > buffered_total_cap {
                return Err(format!(
                    "GTFS zip for {name} exceeds total decompressed limit (> {buffered_total_cap} bytes) while reading {base}"
                ));
            }

            buffered_bytes = buffered_bytes.saturating_add(read_bytes);
            buffered.insert(base, buf);
        }

        Ok(Self {
            name: name.to_string(),
            archive,
            buffered,
            stop_times_index,
            buffered_bytes,
            limits,
        })
    }

    /// Returns the raw bytes of a buffered GTFS metadata table, if present.
    pub fn get(&self, table: &str) -> Option<&[u8]> {
        self.buffered.get(table).map(Vec::as_slice)
    }

    /// Number of buffered metadata tables currently held in memory.
    pub fn buffered_len(&self) -> usize {
        self.buffered.len()
    }

    /// Cumulative decompressed bytes extracted for buffered metadata tables.
    pub fn buffered_bytes(&self) -> u64 {
        self.buffered_bytes
    }

    /// Whether the archive contains a `stop_times.txt` entry to stream.
    pub fn has_stop_times(&self) -> bool {
        self.stop_times_index.is_some()
    }

    /// Drops buffered raw table buffers to reclaim memory before streaming `stop_times.txt`,
    /// while preserving [`Self::buffered_bytes`] for cumulative total-byte enforcement.
    pub fn clear_buffered(&mut self) {
        self.buffered.clear();
    }

    /// Streams `stop_times.txt` through a [`BoundedZipReader`] enforcing both per-file and
    /// archive-total decompressed byte ceilings. Returns `Ok(None)` if absent.
    pub fn stream_stop_times<T, F>(&mut self, reader_fn: F) -> Result<Option<T>, String>
    where
        F: FnOnce(&mut BoundedZipReader<ZipFile<'_, Cursor<&'a [u8]>>>) -> Result<T, String>,
    {
        let Some(idx) = self.stop_times_index else {
            return Ok(None);
        };
        let file = self
            .archive
            .by_index(idx)
            .map_err(|e| format!("zip entry error in {}: {e}", self.name))?;
        let declared_size = file.size();
        if declared_size > self.limits.max_streamed_table_bytes {
            return Err(format!(
                "{STREAMED_GTFS_TABLE} in {} exceeds per-file decompressed limit ({declared_size} > {} bytes)",
                self.name, self.limits.max_streamed_table_bytes
            ));
        }

        let remaining_total = self
            .limits
            .max_total_bytes
            .saturating_sub(self.buffered_bytes);
        let allowed = self.limits.max_streamed_table_bytes.min(remaining_total);
        let mut bounded = BoundedZipReader::new(
            file,
            &self.name,
            STREAMED_GTFS_TABLE,
            self.limits.max_streamed_table_bytes,
            self.limits.max_total_bytes,
            allowed,
        );
        let result = reader_fn(&mut bounded);
        if let Some(limit_err) = bounded.take_limit_error() {
            return Err(limit_err);
        }
        if let Some(io_err) = bounded.take_io_error() {
            return Err(format!(
                "failed reading {STREAMED_GTFS_TABLE} in {}: {io_err}",
                self.name
            ));
        }
        result.map(Some)
    }
}

/// Streams CSV records from a GTFS table reader, stripping any leading UTF-8 BOM
/// and propagating underlying I/O or decompression limit errors.
pub fn read_gtfs_csv<R: Read, F>(reader: R, mut on_row: F) -> Result<(), String>
where
    F: FnMut(&csv::StringRecord, &HashMap<String, usize>),
{
    crate::gtfs_csv::read_csv_reader_with_headers(reader, Clone::clone, |rec, cols| {
        on_row(rec, cols);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_prealloc_capacity_caps_large_declared_sizes() {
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
    }

    #[test]
    fn default_limits_keep_buffered_tight_and_allow_large_streamed_stop_times() {
        assert_eq!(DEFAULT_GTFS_ZIP_LIMITS.max_table_bytes, 1024 * 1024 * 1024);
        assert_eq!(
            DEFAULT_GTFS_ZIP_LIMITS.max_buffered_total_bytes,
            1536 * 1024 * 1024
        );
        assert_eq!(
            DEFAULT_GTFS_ZIP_LIMITS.max_streamed_table_bytes,
            4 * 1024 * 1024 * 1024
        );
        assert_eq!(
            DEFAULT_GTFS_ZIP_LIMITS.max_total_bytes,
            5 * 1024 * 1024 * 1024
        );
    }
}
