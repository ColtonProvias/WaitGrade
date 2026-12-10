import {env} from 'cloudflare:workers';
import type {FeedScheduleShard, SiteIndex} from '../core/types.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';

/** Isolate in-memory TTL (`5m`) balancing fresh R2 snapshots against Worker CPU cost. */
export const ISOLATE_TTL_MS = 5 * 60 * 1000;

const MAX_JS_CACHED_SHARDS = 48;
const SAFE_REL_PATH_RE = /^[a-z0-9/_.-]+$/i;

let cachedIndex: {
  value: SiteIndex;
  expiresAt: number;
  loadedAt: number;
} | null = null;
let indexInFlight: Promise<{value: SiteIndex; loadedAt: number} | null> | null =
  null;

const cachedShards = new Map<
  string,
  {value: FeedScheduleShard; expiresAt: number}
>();
const shardInFlight = new Map<string, Promise<FeedScheduleShard | null>>();
const bytesInFlight = new Map<string, Promise<Uint8Array | null>>();

/** Per-feed upstream fetch and byte-size telemetry stored optionally in `v1/feed-state.json`. */
export interface EdgeFeedStateEntry {
  checkedAt?: string;
  updatedAt?: string;
  lastModified?: string;
  bytes?: number;
}

/** Snapshot feed-state manifest stored optionally at `v1/feed-state.json`. */
export interface EdgeFeedState {
  specVersion: string;
  feeds: Record<string, EdgeFeedStateEntry>;
}

let cachedFeedState: {value: EdgeFeedState; expiresAt: number} | null = null;
let feedStateInFlight: Promise<EdgeFeedState | null> | null = null;

function isSafeDataRelPath(cleanRel: string): boolean {
  if (!cleanRel || cleanRel.length > 256) {
    return false;
  }
  if (
    cleanRel.startsWith('/') ||
    cleanRel.includes('\\') ||
    cleanRel.includes('%') ||
    cleanRel.includes('?') ||
    cleanRel.includes('#') ||
    !SAFE_REL_PATH_RE.test(cleanRel)
  ) {
    return false;
  }
  return cleanRel
    .split('/')
    .every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

async function readEdgeResource<T>(
  request: Request,
  relPath: string,
  mode: 'json' | 'bytes',
): Promise<T | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const r2Key = `v1/${cleanRel}`;
  const r2ErrEvent = mode === 'json' ? 'r2_read_error' : 'r2_binary_read_error';
  const assetsErrEvent =
    mode === 'json' ? 'assets_fallback_error' : 'assets_binary_fallback_error';

  let r2Available = false;
  if (env.DATA_BUCKET) {
    try {
      const obj = await env.DATA_BUCKET.get(r2Key);
      r2Available = true;
      if (obj) {
        if (mode === 'json') {
          return await obj.json<T>();
        }
        return new Uint8Array(await obj.arrayBuffer()) as T;
      }
      return null;
    } catch (err) {
      logEdgeEvent(r2ErrEvent, {
        key: r2Key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!r2Available && env.ASSETS) {
    try {
      const assetUrl = new URL(`/data/v1/${cleanRel}`, request.url);
      if (!assetUrl.pathname.startsWith('/data/v1/')) {
        return null;
      }
      const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
      if (res.ok) {
        if (mode === 'json') {
          return (await res.json()) as T;
        }
        return new Uint8Array(await res.arrayBuffer()) as T;
      }
      await res.body?.cancel();
    } catch (err) {
      logEdgeEvent(assetsErrEvent, {
        relPath: cleanRel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

/**
 * Loads a JSON artifact from R2 (`v1/<relPath>`) with Static Assets fallback when R2 is unbound
 * or errors. Rejects unsafe or traversal-like relative paths and returns `null` if missing.
 */
export async function loadEdgeJson<T>(
  request: Request,
  relPath: string,
): Promise<T | null> {
  return readEdgeResource<T>(request, relPath, 'json');
}

/**
 * Loads a binary Cap'n Proto or data artifact from R2 (`v1/<relPath>`) with Static Assets fallback
 * when R2 is unbound or errors, deduplicating concurrent in-flight reads per key.
 */
export async function loadEdgeBytes(
  request: Request,
  relPath: string,
): Promise<Uint8Array | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const existing = bytesInFlight.get(cleanRel);
  if (existing) {
    return existing;
  }
  const promise = readEdgeResource<Uint8Array>(
    request,
    cleanRel,
    'bytes',
  ).finally(() => {
    bytesInFlight.delete(cleanRel);
  });
  bytesInFlight.set(cleanRel, promise);
  return promise;
}

/**
 * Loads and isolate-caches the global `SiteIndex` alongside the timestamp (`loadedAt`)
 * at which it was fetched, deduplicating concurrent cold-start loads.
 */
export async function loadEdgeIndexWithMeta(
  request: Request,
): Promise<{value: SiteIndex; loadedAt: number} | null> {
  const now = Date.now();
  if (cachedIndex && cachedIndex.expiresAt > now) {
    return cachedIndex;
  }
  if (indexInFlight) {
    return indexInFlight;
  }
  indexInFlight = (async () => {
    const idx = await loadEdgeJson<SiteIndex>(request, 'index.json');
    if (idx) {
      const loadedAt = Date.now();
      cachedIndex = {
        value: idx,
        expiresAt: loadedAt + ISOLATE_TTL_MS,
        loadedAt,
      };
      return cachedIndex;
    }
    return null;
  })().finally(() => {
    indexInFlight = null;
  });
  return indexInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the global WaitGrade station and trip directory index.
 */
export async function loadEdgeIndex(
  request: Request,
): Promise<SiteIndex | null> {
  const entry = await loadEdgeIndexWithMeta(request);
  return entry ? entry.value : null;
}

/**
 * Loads and isolate-caches optional upstream fetch timestamps from `v1/feed-state.json`.
 * Returns `null` when absent or malformed.
 */
export async function loadEdgeFeedState(
  request: Request,
): Promise<EdgeFeedState | null> {
  const now = Date.now();
  if (cachedFeedState && cachedFeedState.expiresAt > now) {
    return cachedFeedState.value;
  }
  if (feedStateInFlight) {
    return feedStateInFlight;
  }
  feedStateInFlight = (async () => {
    const state = await loadEdgeJson<EdgeFeedState>(request, 'feed-state.json');
    if (state && typeof state.feeds === 'object' && state.feeds !== null) {
      cachedFeedState = {value: state, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return state;
    }
    return null;
  })().finally(() => {
    feedStateInFlight = null;
  });
  return feedStateInFlight;
}

/**
 * Loads and isolate-caches (48-entry LRU, `ISOLATE_TTL_MS`) a JSON feed schedule shard by feed ID,
 * deduplicating concurrent reads for the same feed.
 */
export async function loadEdgeShard(
  request: Request,
  feedId: string,
): Promise<FeedScheduleShard | null> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const now = Date.now();
  const hit = cachedShards.get(clean);
  if (hit && hit.expiresAt > now) {
    cachedShards.delete(clean);
    cachedShards.set(clean, hit);
    return hit.value;
  }
  const existing = shardInFlight.get(clean);
  if (existing) {
    return existing;
  }
  const promise = (async () => {
    const shard = await loadEdgeJson<FeedScheduleShard>(
      request,
      `feeds/${clean}.schedule.json`,
    );
    if (shard) {
      if (cachedShards.size >= MAX_JS_CACHED_SHARDS) {
        const oldestKey = cachedShards.keys().next().value;
        if (oldestKey) {
          cachedShards.delete(oldestKey);
        }
      }
      cachedShards.set(clean, {
        value: shard,
        expiresAt: Date.now() + ISOLATE_TTL_MS,
      });
    }
    return shard;
  })().finally(() => {
    shardInFlight.delete(clean);
  });
  shardInFlight.set(clean, promise);
  return promise;
}
