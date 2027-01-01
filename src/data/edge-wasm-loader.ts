import {
  ShardSchemaVersionError,
  WasmShardEvaluator,
  type WasmStationImportanceEntry,
} from '../core/wasm-evaluator.js';
import waitgradeWasmModule from '../core/wasm/waitgrade_wasm.wasm';
import {isValidSlug} from '../core/api-param-schemas.js';
import {logEdgeEvent} from './edge-logging.js';
import {
  ISOLATE_TTL_MS,
  loadEdgeBytes,
  loadEdgeMetaWithTime,
} from './edge-storage.js';

// Safe to share across requests: pure in-memory WebAssembly.instantiate of a static module
// with zero R2/ASSETS/network I/O; avoids duplicating the 48 MiB WASM linear memory per isolate.
let wasmEvaluatorPromise: Promise<WasmShardEvaluator> | null = null;
const wasmShardExpiry = new Map<string, number>();
const wasmTransferRegionExpiry = new Map<string, number>();
let wasmTransferGraphExpiry = 0;
let wasmSnapshotEpoch = '';
let wasmCacheGeneration = 0;
let wasmImportanceSyncedAt = 0;
let wasmImportanceEvaluator: WasmShardEvaluator | null = null;

/** Forgets what the host knows about the evaluator's caches, without calling into it. */
function resetWasmBookkeeping(): void {
  wasmCacheGeneration += 1;
  wasmShardExpiry.clear();
  wasmTransferRegionExpiry.clear();
  wasmTransferGraphExpiry = 0;
  wasmImportanceSyncedAt = 0;
  wasmImportanceEvaluator = null;
}

function resetWasmCaches(evaluator: WasmShardEvaluator): void {
  resetWasmBookkeeping();
  evaluator.clearShards();
}

function handleWasmLoadError(
  evaluator: WasmShardEvaluator,
  target: 'shard' | 'transfer-graph',
  err: unknown,
  meta: Record<string, string>,
): false {
  if (err instanceof ShardSchemaVersionError) {
    resetWasmCaches(evaluator);
    logEdgeEvent('wasm_schema_version_mismatch', {
      target,
      ...meta,
      ...(target === 'shard'
        ? {supportedShardSchemaVersion: evaluator.supportedShardSchemaVersion()}
        : {
            supportedTransferGraphSchemaVersion:
              evaluator.supportedTransferGraphSchemaVersion(),
          }),
      error: err.message,
    });
    return false;
  }
  logEdgeEvent(
    target === 'shard'
      ? 'wasm_shard_load_error'
      : 'wasm_transfer_graph_load_error',
    {
      ...meta,
      error: err instanceof Error ? err.message : String(err),
    },
  );
  return false;
}

async function gateWasmSnapshot(
  request: Request,
  evaluator: WasmShardEvaluator,
  target: 'shard' | 'transfer-graph',
): Promise<boolean> {
  const metaEntry = await loadEdgeMetaWithTime(request);
  if (!metaEntry) {
    return true;
  }
  const {value: meta, epoch} = metaEntry;
  try {
    evaluator.assertSnapshotCompatible(meta);
  } catch (err) {
    resetWasmCaches(evaluator);
    logEdgeEvent('wasm_schema_version_mismatch', {
      target,
      shardSchemaVersion: meta.schemaVersion,
      supportedShardSchemaVersion: evaluator.supportedShardSchemaVersion(),
      transferGraphSchemaVersion: meta.transferGraphSchemaVersion,
      supportedTransferGraphSchemaVersion:
        evaluator.supportedTransferGraphSchemaVersion(),
      epoch,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
  if (epoch && wasmSnapshotEpoch && wasmSnapshotEpoch !== epoch) {
    resetWasmCaches(evaluator);
  }
  if (epoch) {
    wasmSnapshotEpoch = epoch;
  }
  return true;
}

async function ensureBatchResident(
  uniqueKeys: readonly string[],
  maxPasses: number,
  isResident: (key: string) => boolean,
  expiryMap: ReadonlyMap<string, number>,
  loadOne: (key: string) => Promise<boolean>,
): Promise<boolean> {
  const now = Date.now();
  for (let pass = 0; pass < maxPasses; pass++) {
    const missing = uniqueKeys.filter(
      (k) => !isResident(k) || (expiryMap.get(k) ?? 0) <= now,
    );
    if (missing.length === 0) {
      return true;
    }
    const results =
      pass === 0
        ? await Promise.all(missing.map(loadOne))
        : await (async () => {
            const seq: boolean[] = [];
            for (const k of missing) {
              seq.push(await loadOne(k));
            }
            return seq;
          })();
    if (results.some((ok) => !ok)) {
      return false;
    }
    if (uniqueKeys.every(isResident)) {
      return true;
    }
  }
  return uniqueKeys.every(isResident);
}

export {selectTransferRegionsForFeeds} from '../core/feed-routing.js';

/**
 * Lazily instantiates and caches the singleton WASM shard evaluator, replacing
 * it once it has trapped (see {@link WasmShardEvaluator.trap}).
 */
export async function getWasmEvaluator(): Promise<WasmShardEvaluator | null> {
  const pending = wasmEvaluatorPromise;
  if (pending) {
    const current = await pending.catch(() => null);
    // A concurrent request may already have replaced it.
    if (current?.trap && wasmEvaluatorPromise === pending) {
      logEdgeEvent('wasm_trap_error', {
        error: current.trap.error.message,
        exportName: current.trap.exportName,
        memoryBytes: current.trap.memoryBytes,
      });
      wasmEvaluatorPromise = null;
      resetWasmBookkeeping();
    }
  }
  if (!wasmEvaluatorPromise) {
    wasmEvaluatorPromise = WasmShardEvaluator.fromModule(
      waitgradeWasmModule,
    ).catch((err: unknown) => {
      wasmEvaluatorPromise = null;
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

/**
 * Syncs station importance metadata into the WASM evaluator, skipping redundant
 * writes when the same evaluator instance already received the same `loadedAt > 0`.
 * Passing `loadedAt === 0` always writes and clears prior memoization.
 */
export function syncWasmStationImportance(
  evaluator: WasmShardEvaluator,
  importance: Record<string, WasmStationImportanceEntry>,
  loadedAt: number,
): void {
  // Skip memoizing loadedAt === 0 (absent/invalid sidecar fallback).
  if (
    loadedAt > 0 &&
    wasmImportanceEvaluator === evaluator &&
    wasmImportanceSyncedAt === loadedAt
  ) {
    return;
  }
  evaluator.setStationImportance(importance);
  wasmImportanceEvaluator = evaluator;
  wasmImportanceSyncedAt = loadedAt;
}

async function loadWasmKeyedAssetAfterGate(opts: {
  request: Request;
  evaluator: WasmShardEvaluator;
  key: string;
  target: 'shard' | 'transfer-graph';
  relPath: string;
  meta: Record<string, string>;
  expiry: Map<string, number>;
  isResident: () => boolean;
  loadBytes: (bytes: Uint8Array) => void;
}): Promise<boolean> {
  if (opts.isResident() && (opts.expiry.get(opts.key) ?? 0) > Date.now()) {
    return true;
  }
  const loadGeneration = wasmCacheGeneration;
  try {
    const bytes = await loadEdgeBytes(opts.request, opts.relPath);
    if (!bytes) {
      return false;
    }
    if (loadGeneration !== wasmCacheGeneration) {
      return false;
    }
    // Skip redundant WASM decode if a concurrent same-generation request already loaded it.
    if (opts.isResident() && (opts.expiry.get(opts.key) ?? 0) > Date.now()) {
      return true;
    }
    opts.loadBytes(bytes);
    opts.expiry.set(opts.key, Date.now() + ISOLATE_TTL_MS);
    return true;
  } catch (err) {
    return handleWasmLoadError(opts.evaluator, opts.target, err, opts.meta);
  }
}

function loadWasmShardAfterGate(
  request: Request,
  evaluator: WasmShardEvaluator,
  clean: string,
): Promise<boolean> {
  return loadWasmKeyedAssetAfterGate({
    request,
    evaluator,
    key: clean,
    target: 'shard',
    relPath: `feeds/${clean}.schedule.capnp.bin`,
    meta: {feedId: clean},
    expiry: wasmShardExpiry,
    isResident: () => evaluator.hasShard(clean),
    loadBytes: (bytes) => evaluator.loadShard(clean, bytes),
  });
}

/** Loads a single feed's Cap'n Proto schedule shard into the WASM evaluator cache. */
export async function ensureWasmShardLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  feedId: string,
): Promise<boolean> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return false;
  }
  if (!(await gateWasmSnapshot(request, evaluator, 'shard'))) {
    return false;
  }
  return loadWasmShardAfterGate(request, evaluator, clean);
}

/**
 * Ensures all `feedIds` are simultaneously resident in the WASM LRU cache right before synchronous
 * evaluation, re-loading sequentially if a concurrent request evicted an entry mid-`Promise.all`.
 */
export async function ensureAllWasmShardsLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  feedIds: readonly string[],
): Promise<boolean> {
  const unique = Array.from(
    new Set(feedIds.map((f) => f.trim().toLowerCase()).filter(isValidSlug)),
  );
  if (unique.length === 0) {
    return true;
  }
  if (!(await gateWasmSnapshot(request, evaluator, 'shard'))) {
    return false;
  }
  return ensureBatchResident(
    unique,
    3,
    (fid) => evaluator.hasShard(fid),
    wasmShardExpiry,
    (fid) => loadWasmShardAfterGate(request, evaluator, fid),
  );
}

function loadWasmTransferRegionAfterGate(
  request: Request,
  evaluator: WasmShardEvaluator,
  cleanRegion: string,
): Promise<boolean> {
  return loadWasmKeyedAssetAfterGate({
    request,
    evaluator,
    key: cleanRegion,
    target: 'transfer-graph',
    relPath: `transfers/${cleanRegion}.capnp.bin`,
    meta: {region: cleanRegion},
    expiry: wasmTransferRegionExpiry,
    isResident: () => evaluator.hasTransferGraphRegion(cleanRegion),
    loadBytes: (bytes) => evaluator.loadTransferGraphRegion(cleanRegion, bytes),
  });
}

/**
 * Loads the specified regional transfer graphs (`transfers/<region>.capnp.bin`) in parallel
 * with per-region TTL caching, gated by a single snapshot check.
 */
export async function ensureWasmTransferGraphsLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
  regionKeys: readonly string[],
): Promise<boolean> {
  const unique = Array.from(
    new Set(regionKeys.map((r) => r.trim().toLowerCase()).filter(isValidSlug)),
  );
  if (unique.length === 0) {
    return true;
  }
  if (!(await gateWasmSnapshot(request, evaluator, 'transfer-graph'))) {
    return false;
  }
  return ensureBatchResident(
    unique,
    2,
    (r) => evaluator.hasTransferGraphRegion(r),
    wasmTransferRegionExpiry,
    (r) => loadWasmTransferRegionAfterGate(request, evaluator, r),
  );
}

/** Loads the legacy monolithic transfer graph (`transfers.capnp.bin`) with TTL caching. */
export async function ensureWasmTransferGraphLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
): Promise<boolean> {
  if (!(await gateWasmSnapshot(request, evaluator, 'transfer-graph'))) {
    return false;
  }
  if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > Date.now()) {
    return true;
  }
  const loadGeneration = wasmCacheGeneration;
  try {
    const bytes = await loadEdgeBytes(request, 'transfers.capnp.bin');
    if (!bytes) {
      return false;
    }
    if (loadGeneration !== wasmCacheGeneration) {
      return false;
    }
    // Skip redundant WASM decode if a concurrent same-generation request already loaded it.
    if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > Date.now()) {
      return true;
    }
    evaluator.loadTransferGraph(bytes);
    wasmTransferGraphExpiry = Date.now() + ISOLATE_TTL_MS;
    return true;
  } catch (err) {
    return handleWasmLoadError(evaluator, 'transfer-graph', err, {});
  }
}
