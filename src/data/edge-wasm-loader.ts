import {
  ShardSchemaVersionError,
  WasmShardEvaluator,
} from '../core/wasm-evaluator.js';
import waitgradeWasmModule from '../core/wasm/waitgrade_wasm.wasm';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
import {
  ISOLATE_TTL_MS,
  loadEdgeBytes,
  loadEdgeMetaWithTime,
} from './edge-storage.js';

let wasmEvaluatorPromise: Promise<WasmShardEvaluator> | null = null;
const inFlightWasmShards = new Map<string, Promise<boolean>>();
const inFlightWasmTransferRegions = new Map<string, Promise<boolean>>();
let inFlightWasmTransferGraph: Promise<boolean> | null = null;
const wasmShardExpiry = new Map<string, number>();
const wasmTransferRegionExpiry = new Map<string, number>();
let wasmTransferGraphExpiry = 0;
let wasmSnapshotEpoch = '';

function resetWasmCaches(evaluator: WasmShardEvaluator): void {
  evaluator.clearShards();
  wasmShardExpiry.clear();
  wasmTransferRegionExpiry.clear();
  wasmTransferGraphExpiry = 0;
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

/**
 * Selects the minimal regional transfer graph keys needed for `feeds`.
 * Returns `null` when `availableTransferRegions` is absent (legacy monolithic `transfers.capnp.bin` fallback).
 */
export function selectTransferRegionsForFeeds(
  feeds: readonly string[],
  feedMeta: Readonly<Record<string, {region?: string}>> | undefined,
  availableTransferRegions: readonly string[] | undefined,
): string[] | null {
  if (!availableTransferRegions) {
    return null;
  }
  const available = new Set(
    availableTransferRegions
      .map((r) => r.trim().toLowerCase())
      .filter(isValidSlug),
  );
  const distinctRegions = new Set<string>();
  for (const fid of feeds) {
    const region = feedMeta?.[fid]?.region?.trim().toLowerCase();
    if (region) {
      distinctRegions.add(region);
    }
  }
  const needed = new Set<string>();
  for (const r of distinctRegions) {
    if (available.has(r)) {
      needed.add(r);
    }
  }
  if (
    (distinctRegions.size > 1 || distinctRegions.has('national')) &&
    available.has('cross-region')
  ) {
    needed.add('cross-region');
  }
  return Array.from(needed).sort();
}

/** Lazily instantiates and caches the singleton WASM shard evaluator. */
export async function getWasmEvaluator(): Promise<WasmShardEvaluator | null> {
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

async function loadWasmKeyedAssetAfterGate(opts: {
  request: Request;
  evaluator: WasmShardEvaluator;
  key: string;
  target: 'shard' | 'transfer-graph';
  relPath: string;
  meta: Record<string, string>;
  inFlight: Map<string, Promise<boolean>>;
  expiry: Map<string, number>;
  isResident: () => boolean;
  loadBytes: (bytes: Uint8Array) => void;
}): Promise<boolean> {
  if (opts.isResident() && (opts.expiry.get(opts.key) ?? 0) > Date.now()) {
    return true;
  }
  const pending = opts.inFlight.get(opts.key);
  if (pending) {
    return pending;
  }
  const promise = (async () => {
    try {
      const bytes = await loadEdgeBytes(opts.request, opts.relPath);
      if (!bytes) {
        return false;
      }
      opts.loadBytes(bytes);
      opts.expiry.set(opts.key, Date.now() + ISOLATE_TTL_MS);
      return true;
    } catch (err) {
      return handleWasmLoadError(opts.evaluator, opts.target, err, opts.meta);
    }
  })().finally(() => {
    if (opts.inFlight.get(opts.key) === promise) {
      opts.inFlight.delete(opts.key);
    }
  });
  opts.inFlight.set(opts.key, promise);
  return promise;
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
    inFlight: inFlightWasmShards,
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
    inFlight: inFlightWasmTransferRegions,
    expiry: wasmTransferRegionExpiry,
    isResident: () => evaluator.hasTransferGraphRegion(cleanRegion),
    loadBytes: (bytes) => evaluator.loadTransferGraphRegion(cleanRegion, bytes),
  });
}

/**
 * Loads the specified regional transfer graphs (`transfers/<region>.capnp.bin`) in parallel
 * with per-region TTL & in-flight deduplication, gated by a single snapshot check.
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

/** Loads the legacy monolithic transfer graph (`transfers.capnp.bin`) with TTL deduplication. */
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
  if (inFlightWasmTransferGraph) {
    return inFlightWasmTransferGraph;
  }
  const promise = (async () => {
    try {
      const bytes = await loadEdgeBytes(request, 'transfers.capnp.bin');
      if (!bytes) {
        return false;
      }
      evaluator.loadTransferGraph(bytes);
      wasmTransferGraphExpiry = Date.now() + ISOLATE_TTL_MS;
      return true;
    } catch (err) {
      return handleWasmLoadError(evaluator, 'transfer-graph', err, {});
    }
  })().finally(() => {
    if (inFlightWasmTransferGraph === promise) {
      inFlightWasmTransferGraph = null;
    }
  });
  inFlightWasmTransferGraph = promise;
  return promise;
}
