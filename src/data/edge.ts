import {env} from 'cloudflare:workers';
import {displayGradeRank} from '../core/tiers.js';
import {
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../core/schedule-shard.js';
import type {
  FeedScheduleShard,
  ServiceTierEvaluation,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';
import {
  WasmShardEvaluator,
  type WasmStationImportanceEntry,
  normalizeStopIdList,
} from '../core/wasm-evaluator.js';
import waitgradeWasmModule from '../core/wasm/waitgrade_wasm.wasm';
import {inferFeedIdFromName} from '../design-system/service-lines.js';

const CACHE_HEADER =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const ISOLATE_TTL_MS = 5 * 60 * 1000;
const SLUG_RE = /^[a-z0-9-]+$/;
const SAFE_REL_PATH_RE = /^[a-z0-9/_.-]+$/i;

let cachedIndex: {
  value: SiteIndex;
  expiresAt: number;
  loadedAt: number;
} | null = null;
const cachedShards = new Map<
  string,
  {value: FeedScheduleShard; expiresAt: number}
>();
let wasmEvaluatorPromise: Promise<WasmShardEvaluator> | null = null;
const wasmShardExpiry = new Map<string, number>();
let wasmTransferGraphExpiry = 0;
let wasmImportanceSyncedAt = 0;

/** Validates a WaitGrade station slug or feed identifier against safe URL characters. */
export function isValidSlug(value: string): boolean {
  return value.length > 0 && value.length <= 128 && SLUG_RE.test(value);
}

/** Safely trims and URI-decodes a route parameter, returning an empty string on malformed encoding. */
export function safeDecodeParam(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  try {
    return decodeURIComponent(trimmed).trim();
  } catch {
    return '';
  }
}

/** Evaluates an HTTP `If-None-Match` header against an entity tag using weak comparison. */
export function matchesIfNoneMatch(
  headerValue: string | null,
  etag: string,
): boolean {
  if (!headerValue) {
    return false;
  }
  const stripWeak = (tag: string) => tag.trim().replace(/^W\//i, '');
  const target = stripWeak(etag);
  for (const part of headerValue.split(',')) {
    const trimmed = part.trim();
    if (trimmed === '*') {
      return true;
    }
    if (stripWeak(trimmed) === target) {
      return true;
    }
  }
  return false;
}

/** Builds a CORS preflight response for WaitGrade API and SVG badge endpoints. */
export function corsPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'If-None-Match, Content-Type',
      'Access-Control-Max-Age': '86400',
      'X-WaitGrade-Spec': '0.3',
    },
  });
}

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

/** Emits a structured JSON log event for Cloudflare Workers observability. */
export function logEdgeEvent(
  event: string,
  fields: Record<string, unknown>,
): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    event,
    ...fields,
  });
  if (event.endsWith('_error') || event.includes('error')) {
    console.error(line);
  } else {
    console.log(line);
  }
}

/** Loads a JSON snapshot or shard from R2 with a Static Assets fallback. */
export async function loadEdgeJson<T>(
  request: Request,
  relPath: string,
): Promise<T | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const r2Key = `v1/${cleanRel}`;

  if (env.DATA_BUCKET) {
    try {
      const obj = await env.DATA_BUCKET.get(r2Key);
      if (obj) {
        return await obj.json<T>();
      }
    } catch (err) {
      logEdgeEvent('r2_read_error', {
        key: r2Key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (env.ASSETS) {
    try {
      const assetUrl = new URL(`/data/v1/${cleanRel}`, request.url);
      if (!assetUrl.pathname.startsWith('/data/v1/')) {
        return null;
      }
      const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
      if (res.ok) {
        return (await res.json()) as T;
      }
    } catch (err) {
      logEdgeEvent('assets_fallback_error', {
        relPath: cleanRel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

/** Loads a binary snapshot or shard from R2 with a Static Assets fallback. */
export async function loadEdgeBytes(
  request: Request,
  relPath: string,
): Promise<Uint8Array | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const r2Key = `v1/${cleanRel}`;

  if (env.DATA_BUCKET) {
    try {
      const obj = await env.DATA_BUCKET.get(r2Key);
      if (obj) {
        return new Uint8Array(await obj.arrayBuffer());
      }
    } catch (err) {
      logEdgeEvent('r2_binary_read_error', {
        key: r2Key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (env.ASSETS) {
    try {
      const assetUrl = new URL(`/data/v1/${cleanRel}`, request.url);
      if (!assetUrl.pathname.startsWith('/data/v1/')) {
        return null;
      }
      const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }
    } catch (err) {
      logEdgeEvent('assets_binary_fallback_error', {
        relPath: cleanRel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

async function loadEdgeIndexWithMeta(
  request: Request,
): Promise<{value: SiteIndex; loadedAt: number} | null> {
  const now = Date.now();
  if (cachedIndex && cachedIndex.expiresAt > now) {
    return cachedIndex;
  }
  const idx = await loadEdgeJson<SiteIndex>(request, 'index.json');
  if (idx) {
    cachedIndex = {value: idx, expiresAt: now + ISOLATE_TTL_MS, loadedAt: now};
    return cachedIndex;
  }
  return null;
}

/** Loads and isolate-caches the global WaitGrade station and trip index. */
export async function loadEdgeIndex(
  request: Request,
): Promise<SiteIndex | null> {
  const entry = await loadEdgeIndexWithMeta(request);
  return entry ? entry.value : null;
}

/** Per-feed upstream fetch & timestamp tracking entry stored in `feed-state.json`. */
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

/** Loads and isolate-caches optional upstream fetch timestamps from `v1/feed-state.json`. */
export async function loadEdgeFeedState(
  request: Request,
): Promise<EdgeFeedState | null> {
  const now = Date.now();
  if (cachedFeedState && cachedFeedState.expiresAt > now) {
    return cachedFeedState.value;
  }
  const state = await loadEdgeJson<EdgeFeedState>(request, 'feed-state.json');
  if (state && typeof state.feeds === 'object' && state.feeds !== null) {
    cachedFeedState = {value: state, expiresAt: now + ISOLATE_TTL_MS};
    return state;
  }
  return null;
}

async function getWasmEvaluator(): Promise<WasmShardEvaluator | null> {
  if (!wasmEvaluatorPromise) {
    wasmEvaluatorPromise = WasmShardEvaluator.fromModule(
      waitgradeWasmModule,
    ).catch((err: unknown) => {
      wasmEvaluatorPromise = null;
      wasmImportanceSyncedAt = 0;
      logEdgeEvent('wasm_init_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    });
  }
  try {
    return await wasmEvaluatorPromise;
  } catch {
    return null;
  }
}

async function ensureWasmShardLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  feedId: string,
): Promise<boolean> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return false;
  }
  const now = Date.now();
  const exp = wasmShardExpiry.get(clean) ?? 0;
  if (evaluator.hasShard(clean) && exp > now) {
    return true;
  }
  try {
    const bytes = await loadEdgeBytes(
      request,
      `feeds/${clean}.schedule.capnp.bin`,
    );
    if (!bytes) {
      return false;
    }
    evaluator.loadShard(clean, bytes);
    wasmShardExpiry.set(clean, now + ISOLATE_TTL_MS);
    return true;
  } catch (err) {
    logEdgeEvent('wasm_shard_load_error', {
      feedId: clean,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function ensureWasmTransferGraphLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
): Promise<boolean> {
  const now = Date.now();
  if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > now) {
    return true;
  }
  try {
    const bytes = await loadEdgeBytes(request, 'transfers.capnp.bin');
    if (!bytes) {
      return false;
    }
    evaluator.loadTransferGraph(bytes);
    wasmTransferGraphExpiry = now + ISOLATE_TTL_MS;
    return true;
  } catch (err) {
    logEdgeEvent('wasm_transfer_graph_load_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Selects the minimal set of transit feeds along shortest cross-feed paths connecting
 * `origFeeds` and `destFeeds` (bounded by `maxFeeds`) for WASM multi-hop routing.
 */
export function selectReachableFeeds(
  origFeeds: readonly string[],
  destFeeds: readonly string[],
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxFeeds = 12,
): string[] {
  if (!feedGraph || origFeeds.length === 0 || destFeeds.length === 0) {
    return [];
  }

  const adj = new Map<string, Set<string>>();
  const ensureNode = (k: string) => {
    let s = adj.get(k);
    if (!s) {
      s = new Set<string>();
      adj.set(k, s);
    }
    return s;
  };
  for (const [k, nbrs] of Object.entries(feedGraph)) {
    const ks = ensureNode(k);
    for (const n of nbrs) {
      ks.add(n);
      ensureNode(n).add(k);
    }
  }

  const bfs = (starts: readonly string[]) => {
    const dist = new Map<string, number>();
    const q: string[] = [];
    for (const f of starts) {
      if (!dist.has(f)) {
        dist.set(f, 0);
        q.push(f);
      }
    }
    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      const d = dist.get(cur) ?? 0;
      for (const nxt of adj.get(cur) ?? []) {
        if (!dist.has(nxt)) {
          dist.set(nxt, d + 1);
          q.push(nxt);
        }
      }
    }
    return dist;
  };

  const distO = bfs(origFeeds);
  const distD = bfs(destFeeds);
  let minSum = Number.POSITIVE_INFINITY;
  for (const [f, doVal] of distO.entries()) {
    const ddVal = distD.get(f);
    if (ddVal !== undefined && doVal + ddVal < minSum) {
      minSum = doVal + ddVal;
    }
  }
  if (!Number.isFinite(minSum)) {
    return [];
  }

  const picked = new Set<string>();
  for (const f of origFeeds) {
    picked.add(f);
  }
  for (const f of destFeeds) {
    picked.add(f);
  }

  const ranked: Array<{fid: string; sum: number}> = [];
  for (const f of adj.keys()) {
    const sum = (distO.get(f) ?? 999) + (distD.get(f) ?? 999);
    if (sum <= minSum) {
      ranked.push({fid: f, sum});
    }
  }
  ranked.sort((a, b) => a.sum - b.sum || a.fid.localeCompare(b.fid));
  for (const {fid} of ranked) {
    if (picked.size >= maxFeeds) {
      break;
    }
    picked.add(fid);
  }
  return Array.from(picked).sort();
}

function syncWasmStationImportance(
  evaluator: WasmShardEvaluator,
  index: SiteIndex,
  indexLoadedAt: number,
): void {
  if (wasmImportanceSyncedAt === indexLoadedAt) {
    return;
  }
  const importanceMap: Record<string, WasmStationImportanceEntry> = {};
  for (const s of index.stations) {
    importanceMap[s.slug] = {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    };
  }
  evaluator.setStationImportance(importanceMap);
  wasmImportanceSyncedAt = indexLoadedAt;
}

/** Loads and isolate-caches a compact feed schedule shard by feed ID. */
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
  const shard = await loadEdgeJson<FeedScheduleShard>(
    request,
    `feeds/${clean}.schedule.json`,
  );
  if (shard) {
    if (cachedShards.size >= 16) {
      const oldestKey = cachedShards.keys().next().value;
      if (oldestKey) {
        cachedShards.delete(oldestKey);
      }
    }
    cachedShards.set(clean, {value: shard, expiresAt: now + ISOLATE_TTL_MS});
  }
  return shard;
}

/** Resolves a station code, canonical slug, or legacy alias against SiteIndex. */
export function resolveStationInIndex(
  index: SiteIndex,
  raw: string,
): SiteIndex['stations'][number] | null {
  const clean = safeDecodeParam(raw).toLowerCase();
  if (!clean) {
    return null;
  }
  const exact = index.stations.find((s) => s.slug === clean);
  if (exact) {
    return exact;
  }
  const byAlias = index.stations.find((s) => s.aliases?.includes(clean));
  if (byAlias) {
    return byAlias;
  }
  const legacySlug = STOP_ALIAS_MAP[clean];
  if (legacySlug) {
    const mapped = index.stations.find(
      (s) => s.slug === legacySlug || s.aliases?.includes(legacySlug),
    );
    if (mapped) {
      return mapped;
    }
  }
  const suffixMatches = index.stations.filter((s) =>
    s.slug.endsWith(`-${clean}`),
  );
  if (suffixMatches.length === 1) {
    return suffixMatches[0];
  }
  return null;
}

/** Resolves a precompiled trip snapshot or evaluates the pair on demand from shards. */
export async function resolveOrEvaluateTripEdge(
  request: Request,
  originSlugRaw: string,
  destSlugRaw: string,
): Promise<TripSnapshot | null> {
  const originSlug = originSlugRaw.trim().toLowerCase();
  const destSlug = destSlugRaw.trim().toLowerCase();
  if (!originSlug || !destSlug || originSlug === destSlug) {
    return null;
  }

  // 1. Precompiled featured trip fast path
  if (isValidSlug(originSlug) && isValidSlug(destSlug)) {
    const pre = await loadEdgeJson<TripSnapshot>(
      request,
      `trips/${originSlug}__${destSlug}.json`,
    );
    if (pre) {
      return pre;
    }
  }

  // 2. Full-network station resolution + precompiled/on-demand evaluation
  const index = await loadEdgeIndex(request);
  if (!index) {
    return null;
  }

  const origSt = resolveStationInIndex(index, originSlug);
  const destSt = resolveStationInIndex(index, destSlug);
  if (!origSt || !destSt || origSt.slug === destSt.slug) {
    return null;
  }

  if (
    (origSt.slug !== originSlug || destSt.slug !== destSlug) &&
    isValidSlug(origSt.slug) &&
    isValidSlug(destSt.slug)
  ) {
    const preAlias = await loadEdgeJson<TripSnapshot>(
      request,
      `trips/${origSt.slug}__${destSt.slug}.json`,
    );
    if (preAlias) {
      return preAlias;
    }
  }

  if (!origSt.feedStops || !destSt.feedStops) {
    return null;
  }

  const sharedPairs: Array<{
    feedId: string;
    origStopId: string | readonly string[];
    destStopId: string | readonly string[];
  }> = [];
  for (const [feedId, origStopId] of Object.entries(origSt.feedStops)) {
    const destStopId = destSt.feedStops[feedId];
    if (destStopId) {
      sharedPairs.push({feedId, origStopId, destStopId});
    }
  }

  let sharedResult: TripSnapshot | null = null;
  let wasmEvaluated = false;
  if (sharedPairs.length > 0) {
    const evaluator = await getWasmEvaluator();
    if (evaluator) {
      const loadedFlags = await Promise.all(
        sharedPairs.map((p) =>
          ensureWasmShardLoaded(request, evaluator, p.feedId),
        ),
      );
      const ready =
        loadedFlags.every(Boolean) &&
        sharedPairs.every((p) =>
          evaluator.hasShard(p.feedId.trim().toLowerCase()),
        );
      if (ready) {
        try {
          sharedResult = evaluator.evaluateTrip({
            originCode: origSt.code,
            originSlug: origSt.slug,
            originName: origSt.name,
            destCode: destSt.code,
            destSlug: destSt.slug,
            destName: destSt.name,
            shardEntries: sharedPairs.map((p) => ({
              feedId: p.feedId,
              origStopIds: normalizeStopIdList(p.origStopId),
              destStopIds: normalizeStopIdList(p.destStopId),
            })),
          });
          wasmEvaluated = true;
        } catch (err) {
          logEdgeEvent('wasm_trip_eval_fallback', {
            originSlug: origSt.slug,
            destSlug: destSt.slug,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    if (!wasmEvaluated) {
      const shards = await Promise.all(
        sharedPairs.map((p) => loadEdgeShard(request, p.feedId)),
      );
      const shardEntries: Array<{
        shard: FeedScheduleShard;
        origStopId: string | readonly string[];
        destStopId: string | readonly string[];
      }> = [];
      for (let i = 0; i < sharedPairs.length; i++) {
        const shard = shards[i];
        if (shard) {
          shardEntries.push({
            shard,
            origStopId: sharedPairs[i].origStopId,
            destStopId: sharedPairs[i].destStopId,
          });
        }
      }
      if (shardEntries.length > 0) {
        sharedResult = evaluateTripAcrossShards({
          originCode: origSt.code,
          originSlug: origSt.slug,
          originName: origSt.name,
          destCode: destSt.code,
          destSlug: destSt.slug,
          destName: destSt.name,
          shardEntries,
        });
      }
    }
  }

  if (sharedResult) {
    return sharedResult;
  }

  return evaluateMultihopFromEdge(request, index, origSt, destSt);
}

async function evaluateMultihopFromEdge(
  request: Request,
  index: SiteIndex,
  origSt: SiteIndex['stations'][number],
  destSt: SiteIndex['stations'][number],
): Promise<TripSnapshot | null> {
  if (!origSt.feedStops || !destSt.feedStops) {
    return null;
  }
  const origFeedKeys = Object.keys(origSt.feedStops);
  const destFeedKeys = Object.keys(destSt.feedStops);
  const neededFeeds = selectReachableFeeds(
    origFeedKeys,
    destFeedKeys,
    index.feedGraph,
  );
  if (neededFeeds.length === 0) {
    return null;
  }

  const evaluator = await getWasmEvaluator();
  if (!evaluator) {
    return null;
  }

  try {
    const [, shardFlags] = await Promise.all([
      ensureWasmTransferGraphLoaded(request, evaluator),
      Promise.all(
        neededFeeds.map((f) => ensureWasmShardLoaded(request, evaluator, f)),
      ),
    ]);
    const loadedFeeds = neededFeeds.filter(
      (f, i) => shardFlags[i] && evaluator.hasShard(f.trim().toLowerCase()),
    );
    if (loadedFeeds.length === 0) {
      return null;
    }
    const loadedSet = new Set(loadedFeeds);
    const originFeedStops = Object.entries(origSt.feedStops)
      .filter(([f]) => loadedSet.has(f))
      .map(([feedId, val]) => ({
        feedId,
        stopIds: normalizeStopIdList(val),
      }));
    const destFeedStops = Object.entries(destSt.feedStops)
      .filter(([f]) => loadedSet.has(f))
      .map(([feedId, val]) => ({
        feedId,
        stopIds: normalizeStopIdList(val),
      }));
    if (originFeedStops.length === 0 || destFeedStops.length === 0) {
      return null;
    }
    return evaluator.evaluateMultihopTrip({
      originCode: origSt.code,
      originSlug: origSt.slug,
      originName: origSt.name,
      originFeedStops,
      destCode: destSt.code,
      destSlug: destSt.slug,
      destName: destSt.name,
      destFeedStops,
      feedIds: loadedFeeds,
    });
  } catch (err) {
    logEdgeEvent('wasm_multihop_eval_error', {
      originSlug: origSt.slug,
      destSlug: destSt.slug,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** Resolves a precompiled station snapshot or synthesizes one from feed shards. */
export async function resolveOrEvaluateStationEdge(
  request: Request,
  stationSlugRaw: string,
): Promise<StationHubSnapshot | null> {
  const stationSlug = stationSlugRaw.trim().toLowerCase();
  if (!stationSlug) {
    return null;
  }

  // 1. Precompiled station hub fast path
  if (isValidSlug(stationSlug)) {
    const pre = await loadEdgeJson<StationHubSnapshot>(
      request,
      `stations/${stationSlug}.json`,
    );
    if (pre) {
      return pre;
    }
  }

  // 2. Canonical slug/alias resolution + precompiled/on-demand hub synthesis
  const indexEntry = await loadEdgeIndexWithMeta(request);
  if (!indexEntry) {
    return null;
  }
  const {value: index, loadedAt} = indexEntry;

  const st = resolveStationInIndex(index, stationSlug);
  if (!st) {
    return null;
  }

  if (st.slug !== stationSlug && isValidSlug(st.slug)) {
    const preAlias = await loadEdgeJson<StationHubSnapshot>(
      request,
      `stations/${st.slug}.json`,
    );
    if (preAlias) {
      return preAlias;
    }
  }

  if (!st.feedStops) {
    return null;
  }

  const feedStops = st.feedStops;
  const feedIds = Object.keys(feedStops);
  const evaluator = await getWasmEvaluator();
  if (evaluator) {
    const loadedFlags = await Promise.all(
      feedIds.map((fid) => ensureWasmShardLoaded(request, evaluator, fid)),
    );
    const activeFeeds = feedIds.filter(
      (fid, idx) =>
        loadedFlags[idx] && evaluator.hasShard(fid.trim().toLowerCase()),
    );
    if (activeFeeds.length === feedIds.length && activeFeeds.length > 0) {
      try {
        syncWasmStationImportance(evaluator, index, loadedAt);
        return evaluator.evaluateStationHub({
          code: st.code,
          slug: st.slug,
          name: st.name,
          location: st.location,
          city: st.city,
          citySlug: st.citySlug,
          shardEntries: activeFeeds.map((fid) => ({
            feedId: fid,
            stopIds: normalizeStopIdList(feedStops[fid]),
          })),
          transferUpgradeLimit: 8,
        });
      } catch (err) {
        logEdgeEvent('wasm_station_eval_fallback', {
          stationSlug: st.slug,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const shards = await Promise.all(
    feedIds.map((fid) => loadEdgeShard(request, fid)),
  );
  const shardEntries: Array<{
    shard: FeedScheduleShard;
    stopId: string | readonly string[];
  }> = [];
  for (let i = 0; i < feedIds.length; i++) {
    const shard = shards[i];
    if (shard) {
      shardEntries.push({shard, stopId: feedStops[feedIds[i]]});
    }
  }
  if (shardEntries.length === 0) {
    return null;
  }

  const stationImportance = new Map<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >();
  for (const s of index.stations) {
    stationImportance.set(s.slug, {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    });
  }

  return evaluateStationHubFromShards({
    code: st.code,
    slug: st.slug,
    name: st.name,
    location: st.location,
    city: st.city,
    citySlug: st.citySlug,
    shardEntries,
    stationImportance,
    transferUpgradeLimit: 8,
  });
}

function tripServesAgency(
  trip: TripSnapshot,
  agencyLow: string,
  index: SiteIndex | null,
): boolean {
  const operatorMatch =
    trip.operators.some(
      (op) =>
        op.toLowerCase() === agencyLow || inferFeedIdFromName(op) === agencyLow,
    ) || trip.tiers.some((t) => t.slug.toLowerCase() === agencyLow);
  if (!operatorMatch) {
    return false;
  }
  if (index) {
    const origSt = index.stations.find((s) => s.slug === trip.originSlug);
    const destSt = index.stations.find((s) => s.slug === trip.destSlug);
    if (origSt?.feedStops && destSt?.feedStops) {
      return Boolean(
        origSt.feedStops[agencyLow] && destSt.feedStops[agencyLow],
      );
    }
  }
  return true;
}

/** Resolves an agency-specific stop-ID or alias OD pair to a TripSnapshot. */
export async function resolveOrEvaluateRawOdEdge(
  request: Request,
  agency: string,
  origRaw: string,
  destRaw: string,
): Promise<TripSnapshot | null> {
  const agencyLow = safeDecodeParam(agency).toLowerCase();
  if (!isValidSlug(agencyLow)) {
    return null;
  }

  const decodedOrig = safeDecodeParam(origRaw);
  const decodedDest = safeDecodeParam(destRaw);
  if (!decodedOrig || !decodedDest) {
    return null;
  }

  const {originSlug, destSlug} = resolveAgencyOdAlias(
    agencyLow,
    decodedOrig,
    decodedDest,
  );
  const bySlug = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (bySlug) {
    const index = await loadEdgeIndex(request);
    if (tripServesAgency(bySlug, agencyLow, index)) {
      return bySlug;
    }
  }

  const evaluator = await getWasmEvaluator();
  if (evaluator) {
    const loaded = await ensureWasmShardLoaded(request, evaluator, agencyLow);
    if (loaded && evaluator.hasShard(agencyLow)) {
      try {
        return evaluator.evaluateRawOd({
          feedId: agencyLow,
          origRaw: decodedOrig,
          destRaw: decodedDest,
        });
      } catch (err) {
        logEdgeEvent('wasm_raw_od_fallback', {
          agency: agencyLow,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const shard = await loadEdgeShard(request, agencyLow);
  if (!shard) {
    return null;
  }

  const oKey = decodedOrig.trim().toLowerCase();
  const dKey = decodedDest.trim().toLowerCase();
  const oStop = shard.stops.find(
    (s) => s.id.toLowerCase() === oKey || s.slug === oKey,
  );
  const dStop = shard.stops.find(
    (s) => s.id.toLowerCase() === dKey || s.slug === dKey,
  );
  if (!oStop || !dStop || oStop.id === dStop.id) {
    return null;
  }

  return evaluateTripAcrossShards({
    originSlug: oStop.slug,
    originName: oStop.name,
    destSlug: dStop.slug,
    destName: dStop.name,
    shardEntries: [{shard, origStopId: oStop.id, destStopId: dStop.id}],
  });
}

/** Computes a short SHA-256 ETag string for an edge response body. */
export async function computeEtag(body: string): Promise<string> {
  const encoded = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digest.slice(0, 12)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `"wg-${hex}"`;
}

/** Builds an edge-cached HTTP response with CORS headers and `304` ETag handling. */
export async function cachedEdgeResponse(
  request: Request,
  body: string,
  contentType: string,
  status = 200,
): Promise<Response> {
  const baseHeaders: Record<string, string> = {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'X-WaitGrade-Spec': '0.3',
    'Cache-Control': status === 200 ? CACHE_HEADER : 'no-store',
  };

  if (status === 200) {
    const etag = await computeEtag(body);
    baseHeaders.ETag = etag;
    if (matchesIfNoneMatch(request.headers.get('If-None-Match'), etag)) {
      return new Response(null, {status: 304, headers: baseHeaders});
    }
  }

  return new Response(body, {status, headers: baseHeaders});
}

/** Serializes a JSON payload into an edge-cached response with CORS and ETag headers. */
export async function cachedJsonResponse(
  request: Request,
  payload: unknown,
  status = 200,
): Promise<Response> {
  return cachedEdgeResponse(
    request,
    JSON.stringify(payload),
    'application/json; charset=utf-8',
    status,
  );
}

/** Returns an edge-cached SVG response with CORS and ETag headers. */
export async function cachedSvgResponse(
  request: Request,
  svg: string,
  status = 200,
): Promise<Response> {
  return cachedEdgeResponse(
    request,
    svg,
    'image/svg+xml; charset=utf-8',
    status,
  );
}

/** Selects a matching service tier evaluation from a TripSnapshot by slug or name. */
export function pickTierFromTrip(
  trip: TripSnapshot,
  serviceParam: string | null | undefined,
): ServiceTierEvaluation | null {
  const svc = (serviceParam ?? '').trim().toLowerCase();
  if (!svc || svc === 'combined' || svc === 'any' || svc === 'all') {
    return trip.combined;
  }
  const match = trip.tiers.find(
    (t) => t.slug.toLowerCase() === svc || t.name.toLowerCase() === svc,
  );
  if (match) {
    return match;
  }
  if (trip.operators.some((op) => op.toLowerCase() === svc)) {
    return trip.combined;
  }
  return null;
}

/** Picks the headline weekday/weekend grades for a station hub badge. */
export function pickStationSummaryGrades(
  station: StationHubSnapshot,
  serviceParam: string | null | undefined,
): {wd: string; we: string; operatorLabel: string} {
  const svc = (serviceParam ?? '').trim().toLowerCase();
  const rows =
    svc && svc !== 'all'
      ? station.destinations.filter(
          (d) =>
            d.operatorSlug.toLowerCase() === svc ||
            d.operator.toLowerCase() === svc,
        )
      : station.destinations;

  const operating = rows.filter((r) => r.wdGrade !== '—');
  if (operating.length === 0) {
    return {
      wd: rows[0]?.wdGrade ?? '—',
      we: rows[0]?.weGrade ?? '—',
      operatorLabel: station.name,
    };
  }
  const best = [...operating].sort(
    (a, b) =>
      displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
      displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
      (a.wdHEff ?? Number.POSITIVE_INFINITY) -
        (b.wdHEff ?? Number.POSITIVE_INFINITY),
  )[0];
  return {wd: best.wdGrade, we: best.weGrade, operatorLabel: best.operator};
}

const STOP_ALIAS_MAP: Record<string, string> = {
  // BART
  mlbr: 'millbrae',
  embr: 'sf-embarcadero',
  daly: 'daly-city',
  sfia: 'sfo-airport',
  '12th': '12th-st-oakland',
  rich: 'richmond',
  bery: 'berryessa',
  antc: 'antioch',
  sbrn: 'san-bruno',
  // Caltrain
  place_mlbr: 'millbrae',
  san_francisco: 'san-francisco-4th-king',
  san_bruno: 'san-bruno',
  broadway: 'broadway',
  palo_alto: 'palo-alto',
  sunnyvale: 'sunnyvale',
  sj_diridon: 'san-jose-diridon',
  gilroy: 'gilroy',
  // VTA
  ps_drdn: 'san-jose-diridon',
  ps_dird: 'san-jose-diridon',
  ps_berr: 'berryessa',
  ps_brrs: 'berryessa',
  ps_winc: 'winchester',
  ps_oldi: 'old-ironsides',
  '4036': 'mckee-white',
  ps_gilr: 'gilroy',
  // Amtrak
  nyp: 'ny-moynihan',
  phl: 'philadelphia-30th',
  was: 'washington-union',
  bos: 'boston-south',
  sjc: 'san-jose-diridon',
  sac: 'sacramento',
  lax: 'los-angeles-union',
  san: 'san-diego',
  chi: 'chicago-union',
  mke: 'milwaukee',
  stl: 'st-louis',
  // NYC & Chicago Regional Shorthands
  gct: 'grand-central',
  'times-sq': 'times-sq-42-st',
  times_sq: 'times-sq-42-st',
  '127': 'times-sq-42-st',
  '631': 'grand-central',
  '635': '14-st-union-sq',
  wtc: 'world-trade-center',
  '26734': 'world-trade-center',
  cus: 'chicago-union',
  otc: 'ogilvie-center',
  'clark-lake': 'clark-lake',
  '40380': 'clark-lake',
  ohare: 'ohare',
  '40890': 'ohare',
  ord: 'ohare',
  mdw: 'midway',
  // Curated
  tokyo: 'tokyo',
  shin_osaka: 'shin-osaka',
  'shin-osaka': 'shin-osaka',
};

/** Maps legacy station codes and shorthand aliases to canonical WaitGrade slugs. */
export function resolveAgencyOdAlias(
  _agency: string,
  origin: string,
  dest: string,
): {originSlug: string; destSlug: string} {
  const norm = (v: string) => {
    const clean = safeDecodeParam(v);
    return STOP_ALIAS_MAP[clean.toLowerCase()] ?? clean.toLowerCase();
  };
  return {originSlug: norm(origin), destSlug: norm(dest)};
}
