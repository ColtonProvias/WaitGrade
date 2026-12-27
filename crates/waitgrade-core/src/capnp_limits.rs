//! Bounded Cap'n Proto reader options, list-length validation, and fallible
//! pre-allocation helpers to prevent WASM OOM aborts on malformed payloads.

use std::collections::{HashMap, HashSet};

use capnp::message::ReaderOptions;

/// Maximum accepted serialized Cap'n Proto payload size (64 MiB).
pub const MAX_CAPNP_MESSAGE_BYTES: usize = 64 * 1024 * 1024;
/// Maximum allowed pointer nesting depth when reading Cap'n Proto messages.
pub const CAPNP_NESTING_LIMIT: i32 = 64;
/// Minimum traversal word budget used during initial message parsing.
pub const MIN_PARSE_TRAVERSAL_WORDS: u64 = 1_024;
/// Traversal budget multiplier relative to message word count during parsing.
pub const PARSE_TRAVERSAL_MULTIPLIER: u64 = 4;
/// Maximum traversal word budget used during initial message parsing.
pub const MAX_PARSE_TRAVERSAL_WORDS: u64 = 16 * 1024 * 1024;
/// Minimum traversal word budget used when re-opening a prevalidated shard view.
pub const MIN_VIEW_TRAVERSAL_WORDS: u64 = 65_536;
/// Traversal budget multiplier relative to word count when reading a shard view.
pub const VIEW_TRAVERSAL_MULTIPLIER: u64 = 64;
/// Maximum traversal word budget used when re-opening a prevalidated shard view.
pub const MAX_VIEW_TRAVERSAL_WORDS: u64 = 64 * 1024 * 1024;
/// Upper bound on upfront container capacity reservations from untrusted counts.
pub const MAX_PREALLOC_ELEMS: usize = 65_536;

/// Error returned when decoding a Cap'n Proto schedule shard or transfer graph.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ShardLoadError {
    /// Root decoded cleanly, but `schemaVersion` does not match this build's expected version.
    SchemaMismatch { found: u16, expected: u16 },
    /// Payload failed size, alignment, Cap'n Proto framing, or structural validation.
    Invalid(String),
}

impl std::fmt::Display for ShardLoadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SchemaMismatch { found, expected } => {
                write!(f, "unsupported schemaVersion {found} (expected {expected})")
            }
            Self::Invalid(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for ShardLoadError {}

impl From<String> for ShardLoadError {
    fn from(msg: String) -> Self {
        Self::Invalid(msg)
    }
}

impl From<ShardLoadError> for String {
    fn from(err: ShardLoadError) -> Self {
        err.to_string()
    }
}

/// Rejects Cap'n Proto payloads exceeding [`MAX_CAPNP_MESSAGE_BYTES`].
pub fn validate_message_byte_len(bytes_len: usize, label: &str) -> Result<(), String> {
    if bytes_len > MAX_CAPNP_MESSAGE_BYTES {
        return Err(format!(
            "Cap'n Proto {label} length {bytes_len} exceeds maximum {MAX_CAPNP_MESSAGE_BYTES} bytes"
        ));
    }
    Ok(())
}

/// Computes bounded [`ReaderOptions`] for initial parsing of a Cap'n Proto payload.
pub fn parse_reader_options(bytes_len: usize) -> ReaderOptions {
    let words = (bytes_len as u64).div_ceil(8);
    let limit = words
        .saturating_mul(PARSE_TRAVERSAL_MULTIPLIER)
        .clamp(MIN_PARSE_TRAVERSAL_WORDS, MAX_PARSE_TRAVERSAL_WORDS);
    ReaderOptions {
        traversal_limit_in_words: Some(limit as usize),
        nesting_limit: CAPNP_NESTING_LIMIT,
    }
}

/// Computes bounded [`ReaderOptions`] for re-opening a prevalidated shard view.
///
/// The resulting traversal limit is always greater than or equal to
/// [`parse_reader_options`] for a message of `word_count * 8` bytes.
pub fn view_reader_options(word_count: usize) -> ReaderOptions {
    let limit = (word_count as u64)
        .saturating_mul(VIEW_TRAVERSAL_MULTIPLIER)
        .clamp(MIN_VIEW_TRAVERSAL_WORDS, MAX_VIEW_TRAVERSAL_WORDS);
    ReaderOptions {
        traversal_limit_in_words: Some(limit as usize),
        nesting_limit: CAPNP_NESTING_LIMIT,
    }
}

/// Copies an aligned Cap'n Proto byte slice into a fallibly allocated word buffer.
pub fn try_allocate_words(bytes: &[u8], label: &str) -> Result<Vec<capnp::Word>, String> {
    validate_message_byte_len(bytes.len(), label)?;
    if !bytes.len().is_multiple_of(8) {
        return Err(format!(
            "Cap'n Proto {label} length {} is not a multiple of 8 bytes",
            bytes.len()
        ));
    }
    let word_count = bytes.len() / 8;
    let mut words = Vec::new();
    words
        .try_reserve_exact(word_count)
        .map_err(|_| format!("failed to allocate {word_count} words for Cap'n Proto {label}"))?;
    words.resize(word_count, capnp::word(0, 0, 0, 0, 0, 0, 0, 0));
    capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);
    Ok(words)
}

/// Validates a decoded Cap'n Proto list length against the total payload size and
/// minimum bytes per element (defends against zero-width inline composite lists).
pub fn validate_list_len(
    label: &str,
    declared_len: u32,
    payload_bytes: usize,
    min_bytes_per_elem: usize,
) -> Result<usize, String> {
    let len = declared_len as usize;
    let max_possible = payload_bytes / min_bytes_per_elem.max(1);
    if len > max_possible {
        return Err(format!(
            "Cap'n Proto {label} list length {len} exceeds maximum {max_possible} for {payload_bytes}-byte payload"
        ));
    }
    Ok(len)
}

/// Allocates an empty `Vec` reserving at most [`MAX_PREALLOC_ELEMS`] elements fallibly.
pub fn try_vec_with_capacity<T>(declared_len: usize, label: &str) -> Result<Vec<T>, String> {
    let cap = declared_len.min(MAX_PREALLOC_ELEMS);
    let mut vec = Vec::new();
    vec.try_reserve_exact(cap)
        .map_err(|_| format!("failed to reserve {cap} elements for {label}"))?;
    Ok(vec)
}

/// Allocates a `Vec` of exactly `len` cloned elements fallibly.
pub fn try_vec_filled<T: Clone>(len: usize, value: T, label: &str) -> Result<Vec<T>, String> {
    let mut vec = Vec::new();
    vec.try_reserve_exact(len)
        .map_err(|_| format!("failed to allocate {len} elements for {label}"))?;
    vec.resize(len, value);
    Ok(vec)
}

/// Allocates an empty `HashMap` reserving at most [`MAX_PREALLOC_ELEMS`] entries fallibly.
pub fn try_hashmap_with_capacity<K: Eq + std::hash::Hash, V>(
    declared_len: usize,
    label: &str,
) -> Result<HashMap<K, V>, String> {
    let cap = declared_len.min(MAX_PREALLOC_ELEMS);
    let mut map = HashMap::new();
    map.try_reserve(cap)
        .map_err(|_| format!("failed to reserve {cap} entries for {label}"))?;
    Ok(map)
}

/// Allocates an empty `HashSet` reserving at most [`MAX_PREALLOC_ELEMS`] entries fallibly.
pub fn try_hashset_with_capacity<T: Eq + std::hash::Hash>(
    declared_len: usize,
    label: &str,
) -> Result<HashSet<T>, String> {
    let cap = declared_len.min(MAX_PREALLOC_ELEMS);
    let mut set = HashSet::new();
    set.try_reserve(cap)
        .map_err(|_| format!("failed to reserve {cap} entries for {label}"))?;
    Ok(set)
}
