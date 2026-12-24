//! Byte-budgeted LRU caches for loaded schedule shards and regional transfer graphs.

use std::mem::size_of;

use lru::LruCache;
use waitgrade_core::shard_io::{LoadedShard, LoadedTransferGraph};
use waitgrade_core::transfer_graph_io::WalkTransferEdge;

/// Default RAM byte budget for cached schedule shards (48 MiB).
pub(crate) const MAX_SHARD_CACHE_BYTES: usize = 48 * 1024 * 1024;

/// Default RAM byte budget for cached regional transfer graphs (16 MiB).
pub(crate) const MAX_TRANSFER_GRAPH_CACHE_BYTES: usize = 16 * 1024 * 1024;

/// Legacy key used by `load_transfer_graph` / `has_transfer_graph` for backward compatibility.
pub(crate) const GLOBAL_TRANSFER_GRAPH_KEY: &str = "__global__";

pub(crate) struct CachedShardEntry {
    pub(crate) shard: LoadedShard,
    pub(crate) ram_bytes: usize,
}

pub(crate) struct LruShardCache {
    cache: LruCache<String, CachedShardEntry>,
    total_bytes: usize,
    max_bytes: usize,
}

impl LruShardCache {
    pub(crate) fn new() -> Self {
        Self::with_max_bytes(MAX_SHARD_CACHE_BYTES)
    }

    pub(crate) fn with_max_bytes(max_bytes: usize) -> Self {
        Self {
            cache: LruCache::unbounded(),
            total_bytes: 0,
            max_bytes,
        }
    }

    pub(crate) fn contains(&mut self, feed_id: &str) -> bool {
        self.cache.get(feed_id).is_some()
    }

    pub(crate) fn insert(&mut self, feed_id: String, shard: LoadedShard) {
        if let Some(old) = self.cache.pop(&feed_id) {
            self.total_bytes = self.total_bytes.saturating_sub(old.ram_bytes);
        }
        let ram_bytes = shard.estimated_ram_bytes();
        while !self.cache.is_empty() && self.total_bytes.saturating_add(ram_bytes) > self.max_bytes
        {
            if let Some((_, evicted)) = self.cache.pop_lru() {
                self.total_bytes = self.total_bytes.saturating_sub(evicted.ram_bytes);
            } else {
                break;
            }
        }
        self.total_bytes = self.total_bytes.saturating_add(ram_bytes);
        self.cache
            .put(feed_id, CachedShardEntry { shard, ram_bytes });
    }

    pub(crate) fn touch_all(&mut self, feed_ids: &[&str]) -> bool {
        for &fid in feed_ids {
            if !self.contains(fid) {
                return false;
            }
        }
        true
    }

    pub(crate) fn get_ref(&self, feed_id: &str) -> Option<&LoadedShard> {
        self.cache.peek(feed_id).map(|e| &e.shard)
    }

    pub(crate) fn set_max_bytes(&mut self, max_bytes: usize) -> usize {
        self.max_bytes = max_bytes;
        while self.total_bytes > self.max_bytes {
            if let Some((_, evicted)) = self.cache.pop_lru() {
                self.total_bytes = self.total_bytes.saturating_sub(evicted.ram_bytes);
            } else {
                break;
            }
        }
        self.total_bytes
    }

    pub(crate) fn total_bytes(&self) -> usize {
        self.total_bytes
    }

    pub(crate) fn len(&self) -> usize {
        self.cache.len()
    }

    pub(crate) fn clear(&mut self) {
        self.cache.clear();
        self.total_bytes = 0;
    }
}

pub(crate) fn estimate_transfer_graph_ram_bytes(
    graph: &LoadedTransferGraph,
    raw_bytes_len: usize,
) -> usize {
    let feed_adj_bytes = graph.feed_adjacency().len().saturating_mul(64);
    let edge_bytes = graph
        .edge_count
        .saturating_mul(size_of::<WalkTransferEdge>().saturating_add(64));
    size_of::<LoadedTransferGraph>()
        .saturating_add(raw_bytes_len)
        .saturating_add(edge_bytes)
        .saturating_add(feed_adj_bytes)
}

pub(crate) struct CachedTransferGraphEntry {
    pub(crate) graph: LoadedTransferGraph,
    pub(crate) ram_bytes: usize,
}

pub(crate) struct LruTransferGraphCache {
    cache: LruCache<String, CachedTransferGraphEntry>,
    total_bytes: usize,
    max_bytes: usize,
}

impl LruTransferGraphCache {
    pub(crate) fn new() -> Self {
        Self::with_max_bytes(MAX_TRANSFER_GRAPH_CACHE_BYTES)
    }

    pub(crate) fn with_max_bytes(max_bytes: usize) -> Self {
        Self {
            cache: LruCache::unbounded(),
            total_bytes: 0,
            max_bytes,
        }
    }

    pub(crate) fn contains(&mut self, region: &str) -> bool {
        self.cache.get(region).is_some()
    }

    pub(crate) fn insert(
        &mut self,
        region: String,
        graph: LoadedTransferGraph,
        raw_bytes_len: usize,
    ) {
        if let Some(old) = self.cache.pop(&region) {
            self.total_bytes = self.total_bytes.saturating_sub(old.ram_bytes);
        }
        let ram_bytes = estimate_transfer_graph_ram_bytes(&graph, raw_bytes_len);
        while !self.cache.is_empty() && self.total_bytes.saturating_add(ram_bytes) > self.max_bytes
        {
            if let Some((_, evicted)) = self.cache.pop_lru() {
                self.total_bytes = self.total_bytes.saturating_sub(evicted.ram_bytes);
            } else {
                break;
            }
        }
        self.total_bytes = self.total_bytes.saturating_add(ram_bytes);
        self.cache
            .put(region, CachedTransferGraphEntry { graph, ram_bytes });
    }

    pub(crate) fn touch_all(&mut self, regions: &[&str]) -> bool {
        for &region in regions {
            if !self.contains(region) {
                return false;
            }
        }
        true
    }

    pub(crate) fn get_ref(&self, region: &str) -> Option<&LoadedTransferGraph> {
        self.cache.peek(region).map(|e| &e.graph)
    }

    pub(crate) fn keys_sorted(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.cache.iter().map(|(k, _)| k.clone()).collect();
        keys.sort();
        keys
    }

    pub(crate) fn clear(&mut self) {
        self.cache.clear();
        self.total_bytes = 0;
    }

    #[cfg(test)]
    pub(crate) fn set_max_bytes(&mut self, max_bytes: usize) -> usize {
        self.max_bytes = max_bytes;
        while self.total_bytes > self.max_bytes {
            if let Some((_, evicted)) = self.cache.pop_lru() {
                self.total_bytes = self.total_bytes.saturating_sub(evicted.ram_bytes);
            } else {
                break;
            }
        }
        self.total_bytes
    }

    #[cfg(test)]
    pub(crate) fn total_bytes(&self) -> usize {
        self.total_bytes
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.cache.len()
    }
}
