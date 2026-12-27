//! Cap'n Proto reader/writer and in-memory adjacency graph for cross-feed walk transfers.

use std::collections::{BTreeSet, HashMap, HashSet};

use capnp::serialize;

pub use crate::capnp_limits::ShardLoadError;
use crate::capnp_limits::{
    parse_reader_options, try_allocate_words, try_vec_with_capacity, validate_list_len,
};
use crate::schedule_shard_capnp::feed_schedule_shard;
use crate::types::{FeedTransferRecord, TransferEdgeRecord, TransferGraphFile, TransferKind};

pub const TRANSFER_GRAPH_SCHEMA_VERSION: u16 = 2;

fn opt_non_empty(s: &str) -> Option<String> {
    if s.is_empty() {
        None
    } else {
        Some(s.to_string())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WalkTransferEdge {
    pub to_feed: String,
    pub to_stop_id: String,
    pub walk_min: u8,
    pub kind: TransferKind,
    pub label: Option<String>,
    pub transfer_type: u8,
    pub guaranteed: bool,
}

pub struct LoadedTransferGraph {
    pub schema_version: u16,
    pub edge_count: usize,
    adjacency: HashMap<String, HashMap<String, Vec<WalkTransferEdge>>>,
    feed_adj: HashMap<String, HashSet<String>>,
}

impl LoadedTransferGraph {
    pub fn empty() -> Self {
        Self {
            schema_version: TRANSFER_GRAPH_SCHEMA_VERSION,
            edge_count: 0,
            adjacency: HashMap::new(),
            feed_adj: HashMap::new(),
        }
    }

    pub fn from_file(file: &TransferGraphFile) -> Self {
        Self::from_files(std::slice::from_ref(file))
    }

    pub fn from_files(files: &[TransferGraphFile]) -> Self {
        let mut graph = Self::empty();
        if let Some(first) = files.first() {
            graph.schema_version = first.schema_version;
        }
        for file in files {
            graph.merge(file);
        }
        graph
    }

    pub fn merge(&mut self, file: &TransferGraphFile) {
        for e in &file.edges {
            self.adjacency
                .entry(e.from_feed.clone())
                .or_default()
                .entry(e.from_stop_id.clone())
                .or_default()
                .push(WalkTransferEdge {
                    to_feed: e.to_feed.clone(),
                    to_stop_id: e.to_stop_id.clone(),
                    walk_min: e.walk_min,
                    kind: e.kind,
                    label: e.label.clone(),
                    transfer_type: e.transfer_type,
                    guaranteed: e.guaranteed,
                });
            self.feed_adj
                .entry(e.from_feed.clone())
                .or_default()
                .insert(e.to_feed.clone());
            self.feed_adj
                .entry(e.to_feed.clone())
                .or_default()
                .insert(e.from_feed.clone());
        }
        self.edge_count += file.edges.len();
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ShardLoadError> {
        let parsed = read_transfer_graph_capnp(bytes)?;
        Ok(Self::from_file(&parsed))
    }

    pub fn from_bytes_list<B: AsRef<[u8]>>(blobs: &[B]) -> Result<Self, ShardLoadError> {
        let mut graph = Self::empty();
        for (idx, blob) in blobs.iter().enumerate() {
            let parsed = read_transfer_graph_capnp(blob.as_ref())?;
            if idx == 0 {
                graph.schema_version = parsed.schema_version;
            }
            graph.merge(&parsed);
        }
        Ok(graph)
    }

    #[inline]
    pub fn edges_from(&self, feed_id: &str, stop_id: &str) -> &[WalkTransferEdge] {
        static EMPTY: &[WalkTransferEdge] = &[];
        self.adjacency
            .get(feed_id)
            .and_then(|m| m.get(stop_id))
            .map(Vec::as_slice)
            .unwrap_or(EMPTY)
    }

    #[inline]
    pub fn connected_feeds(&self, feed_id: &str) -> Option<&HashSet<String>> {
        self.feed_adj.get(feed_id)
    }

    #[inline]
    pub fn feed_adjacency(&self) -> &HashMap<String, HashSet<String>> {
        &self.feed_adj
    }
}

pub fn write_transfer_graph_capnp(graph: &TransferGraphFile) -> Result<Vec<u8>, String> {
    let mut feed_set = BTreeSet::<&str>::new();
    for e in &graph.edges {
        feed_set.insert(e.from_feed.as_str());
        feed_set.insert(e.to_feed.as_str());
    }
    let feeds: Vec<&str> = feed_set.into_iter().collect();
    let mut feed_to_idx: HashMap<&str, u32> = HashMap::with_capacity(feeds.len());
    for (i, &f) in feeds.iter().enumerate() {
        let idx = u32::try_from(i).map_err(|_| "too many feeds in TransferGraph")?;
        feed_to_idx.insert(f, idx);
    }

    let mut message = capnp::message::Builder::new_default();
    {
        let mut root =
            message.init_root::<crate::schedule_shard_capnp::transfer_graph::Builder<'_>>();
        root.set_schema_version(graph.schema_version);
        {
            let mut feeds_b = root.reborrow().init_feeds(
                u32::try_from(feeds.len()).map_err(|_| "too many feeds in TransferGraph")?,
            );
            for (i, &fid) in feeds.iter().enumerate() {
                feeds_b.set(i as u32, fid);
            }
        }
        {
            let mut edges_b = root.reborrow().init_edges(
                u32::try_from(graph.edges.len()).map_err(|_| "too many edges in TransferGraph")?,
            );
            for (i, e) in graph.edges.iter().enumerate() {
                let mut eb = edges_b.reborrow().get(i as u32);
                eb.set_from_feed_idx(feed_to_idx[e.from_feed.as_str()]);
                eb.set_from_stop_id(&e.from_stop_id);
                eb.set_to_feed_idx(feed_to_idx[e.to_feed.as_str()]);
                eb.set_to_stop_id(&e.to_stop_id);
                eb.set_walk_min(e.walk_min);
                eb.set_kind(e.kind.to_capnp());
                eb.set_label(e.label.as_deref().unwrap_or(""));
                eb.set_transfer_type(e.transfer_type);
                eb.set_guaranteed(e.guaranteed);
            }
        }
    }
    Ok(serialize::write_message_to_words(&message))
}

pub fn read_transfer_graph_capnp(bytes: &[u8]) -> Result<TransferGraphFile, ShardLoadError> {
    let words = try_allocate_words(bytes, "transfer graph")?;
    let opts = parse_reader_options(bytes.len());
    let mut slice = capnp::Word::words_to_bytes(&words);
    let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto transfer graph: {e}"))?;
    let root = reader
        .get_root::<crate::schedule_shard_capnp::transfer_graph::Reader<'_>>()
        .map_err(|e| format!("failed to read root TransferGraph: {e}"))?;
    let schema_version = root.get_schema_version();
    if schema_version != TRANSFER_GRAPH_SCHEMA_VERSION {
        return Err(ShardLoadError::SchemaMismatch {
            found: schema_version,
            expected: TRANSFER_GRAPH_SCHEMA_VERSION,
        });
    }
    let feeds_r = root
        .get_feeds()
        .map_err(|e| format!("invalid transfer feeds list: {e}"))?;
    let feeds_len = validate_list_len("transfer feeds", feeds_r.len(), bytes.len(), 8)?;
    let mut feeds = try_vec_with_capacity(feeds_len, "transfer feeds")?;
    for i in 0..feeds_r.len() {
        let fid = feeds_r
            .get(i)
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer feed UTF-8: {e}"))?
            .to_string();
        feeds.push(fid);
    }

    let list = root
        .get_edges()
        .map_err(|e| format!("invalid transfer edges list: {e}"))?;
    let edges_len = validate_list_len("transfer edges", list.len(), bytes.len(), 8)?;
    let mut edges = try_vec_with_capacity(edges_len, "transfer edges")?;
    for i in 0..list.len() {
        let er = list.get(i);
        let from_idx = er.get_from_feed_idx() as usize;
        let to_idx = er.get_to_feed_idx() as usize;
        let from_feed = feeds
            .get(from_idx)
            .ok_or_else(|| format!("transfer fromFeedIdx {from_idx} out of range"))?
            .clone();
        let to_feed = feeds
            .get(to_idx)
            .ok_or_else(|| format!("transfer toFeedIdx {to_idx} out of range"))?
            .clone();
        let from_stop_id = er
            .get_from_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer fromStopId UTF-8: {e}"))?
            .to_string();
        let to_stop_id = er
            .get_to_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid transfer toStopId UTF-8: {e}"))?
            .to_string();
        let kind = TransferKind::from_capnp(
            er.get_kind()
                .map_err(|e| format!("invalid transfer kind: {e}"))?,
        );
        let label = er
            .get_label()
            .ok()
            .and_then(|t| t.to_str().ok())
            .and_then(opt_non_empty);
        edges.push(TransferEdgeRecord {
            from_feed,
            from_stop_id,
            to_feed,
            to_stop_id,
            walk_min: er.get_walk_min(),
            kind,
            label,
            transfer_type: er.get_transfer_type(),
            guaranteed: er.get_guaranteed(),
        });
    }
    Ok(TransferGraphFile {
        schema_version,
        edges,
    })
}

// Shard-level `FeedScheduleShard.transfers` (@21) helpers live here to keep `shard_io.rs`
// within its file-size cap while reusing this module's Cap'n Proto validation primitives.

/// Writes optional per-feed GTFS `transfers.txt` rules onto a `FeedScheduleShard` builder.
/// Leaves field `@21` unset when empty so existing zero-transfer shards stay compact.
pub(crate) fn write_shard_transfers(
    mut root: feed_schedule_shard::Builder<'_>,
    transfers: &[FeedTransferRecord],
) -> Result<(), String> {
    if transfers.is_empty() {
        return Ok(());
    }
    let len =
        u32::try_from(transfers.len()).map_err(|_| "too many shard transfers for Cap'n Proto")?;
    let mut tb = root.reborrow().init_transfers(len);
    for (i, tr) in transfers.iter().enumerate() {
        let mut eb = tb.reborrow().get(i as u32);
        eb.set_from_stop_id(&tr.from_stop_id);
        eb.set_to_stop_id(&tr.to_stop_id);
        eb.set_transfer_type(tr.transfer_type);
        eb.set_walk_min(tr.walk_min);
    }
    Ok(())
}

/// Validates the optional `transfers` list on a `FeedScheduleShard` reader against
/// Cap'n Proto list-length limits, UTF-8 text invariants, and `transfer_type <= 3`.
pub(crate) fn validate_shard_transfers(
    root: &feed_schedule_shard::Reader<'_>,
    bytes_len: usize,
) -> Result<(), ShardLoadError> {
    if !root.has_transfers() {
        return Ok(());
    }
    let list = root
        .get_transfers()
        .map_err(|e| format!("invalid shard transfers list: {e}"))?;
    validate_list_len("transfers", list.len(), bytes_len, 8)?;
    for i in 0..list.len() {
        let tr = list.get(i);
        tr.get_from_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid shard transfer fromStopId UTF-8: {e}"))?;
        tr.get_to_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid shard transfer toStopId UTF-8: {e}"))?;
        let transfer_type = tr.get_transfer_type();
        if transfer_type > 3 {
            return Err(ShardLoadError::Invalid(format!(
                "invalid shard transfer_type {transfer_type} (expected 0..=3)"
            )));
        }
    }
    Ok(())
}

/// Reads optional per-feed GTFS `transfers.txt` rules from a `FeedScheduleShard` reader.
pub(crate) fn read_shard_transfers(
    root: &feed_schedule_shard::Reader<'_>,
) -> Result<Vec<FeedTransferRecord>, String> {
    if !root.has_transfers() {
        return Ok(Vec::new());
    }
    let list = root
        .get_transfers()
        .map_err(|e| format!("invalid shard transfers list: {e}"))?;
    let mut out = try_vec_with_capacity(list.len() as usize, "shard transfers")?;
    for i in 0..list.len() {
        let tr = list.get(i);
        let from_stop_id = tr
            .get_from_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid shard transfer fromStopId UTF-8: {e}"))?
            .to_string();
        let to_stop_id = tr
            .get_to_stop_id()
            .and_then(|t| Ok(t.to_str()?))
            .map_err(|e| format!("invalid shard transfer toStopId UTF-8: {e}"))?
            .to_string();
        out.push(FeedTransferRecord {
            from_stop_id,
            to_stop_id,
            transfer_type: tr.get_transfer_type(),
            walk_min: tr.get_walk_min(),
        });
    }
    Ok(out)
}
