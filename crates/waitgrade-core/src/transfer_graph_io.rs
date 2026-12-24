//! Cap'n Proto reader/writer and in-memory adjacency graph for cross-feed walk transfers.

use std::collections::{BTreeSet, HashMap, HashSet};

use capnp::message::ReaderOptions;
use capnp::serialize;

use crate::types::{TransferEdgeRecord, TransferGraphFile, TransferKind};

pub const TRANSFER_GRAPH_SCHEMA_VERSION: u16 = 1;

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

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let parsed = read_transfer_graph_capnp(bytes)?;
        Ok(Self::from_file(&parsed))
    }

    pub fn from_bytes_list<B: AsRef<[u8]>>(blobs: &[B]) -> Result<Self, String> {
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
    let feed_to_idx: HashMap<&str, u16> = feeds
        .iter()
        .enumerate()
        .map(|(i, &f)| (f, i as u16))
        .collect();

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

/// Reads only the root `schemaVersion` from Cap'n Proto transfer graph bytes without decoding
/// feeds or edges.
pub fn peek_transfer_graph_schema_version(bytes: &[u8]) -> Result<u16, String> {
    if !bytes.len().is_multiple_of(8) {
        return Err(format!(
            "Cap'n Proto transfer graph length {} is not a multiple of 8 bytes",
            bytes.len()
        ));
    }
    let word_count = bytes.len() / 8;
    let mut words = capnp::Word::allocate_zeroed_vec(word_count);
    capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);
    let opts = ReaderOptions {
        traversal_limit_in_words: None,
        nesting_limit: 64,
    };
    let mut slice = capnp::Word::words_to_bytes(&words);
    let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto transfer graph: {e}"))?;
    let root = reader
        .get_root::<crate::schedule_shard_capnp::transfer_graph::Reader<'_>>()
        .map_err(|e| format!("failed to read root TransferGraph: {e}"))?;
    Ok(root.get_schema_version())
}

pub fn read_transfer_graph_capnp(bytes: &[u8]) -> Result<TransferGraphFile, String> {
    if !bytes.len().is_multiple_of(8) {
        return Err(format!(
            "Cap'n Proto transfer graph length {} is not a multiple of 8 bytes",
            bytes.len()
        ));
    }
    let word_count = bytes.len() / 8;
    let mut words = capnp::Word::allocate_zeroed_vec(word_count);
    capnp::Word::words_to_bytes_mut(&mut words).copy_from_slice(bytes);

    let opts = ReaderOptions {
        traversal_limit_in_words: None,
        nesting_limit: 64,
    };
    let mut slice = capnp::Word::words_to_bytes(&words);
    let reader = serialize::read_message_from_flat_slice_no_alloc(&mut slice, opts)
        .map_err(|e| format!("failed to parse Cap'n Proto transfer graph: {e}"))?;
    let root = reader
        .get_root::<crate::schedule_shard_capnp::transfer_graph::Reader<'_>>()
        .map_err(|e| format!("failed to read root TransferGraph: {e}"))?;
    let schema_version = root.get_schema_version();
    if schema_version != TRANSFER_GRAPH_SCHEMA_VERSION {
        return Err(format!(
            "unsupported transfer graph schemaVersion {schema_version}"
        ));
    }
    let feeds_r = root
        .get_feeds()
        .map_err(|e| format!("invalid transfer feeds list: {e}"))?;
    let mut feeds = Vec::with_capacity(feeds_r.len() as usize);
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
    let mut edges = Vec::with_capacity(list.len() as usize);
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
