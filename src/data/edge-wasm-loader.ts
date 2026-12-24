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
let inFlightWasmTransferGraph: Promise<boolean> | null = null;
const wasmShardExpiry = new Map<string, number>();
let wasmTransferGraphExpiry = 0;
let wasmSnapshotEpoch = '';

function resetWasmCaches(evaluator: WasmShardEvaluator): void {
  evaluator.clearShards();
  wasmShardExpiry.clear();
  wasmTransferGraphExpiry = 0;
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
  const now = Date.now();
  const exp = wasmShardExpiry.get(clean) ?? 0;
  if (evaluator.hasShard(clean) && exp > now) {
    return true;
  }
  const pending = inFlightWasmShards.get(clean);
  if (pending) {
    return pending;
  }
  const promise = (async () => {
    try {
      const bytes = await loadEdgeBytes(
        request,
        `feeds/${clean}.schedule.capnp.bin`,
      );
      if (!bytes) {
        return false;
      }
      evaluator.loadShard(clean, bytes);
      wasmShardExpiry.set(clean, Date.now() + ISOLATE_TTL_MS);
      return true;
    } catch (err) {
      if (err instanceof ShardSchemaVersionError) {
        resetWasmCaches(evaluator);
        logEdgeEvent('wasm_schema_version_mismatch', {
          target: 'shard',
          feedId: clean,
          supportedShardSchemaVersion: evaluator.supportedShardSchemaVersion(),
          error: err.message,
        });
        return false;
      }
      logEdgeEvent('wasm_shard_load_error', {
        feedId: clean,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  })().finally(() => {
    if (inFlightWasmShards.get(clean) === promise) {
      inFlightWasmShards.delete(clean);
    }
  });
  inFlightWasmShards.set(clean, promise);
  return promise;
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
  for (let pass = 0; pass < 3; pass++) {
    const missing = unique.filter((fid) => !evaluator.hasShard(fid));
    if (missing.length === 0) {
      return true;
    }
    const results =
      pass === 0
        ? await Promise.all(
            missing.map((fid) =>
              ensureWasmShardLoaded(request, evaluator, fid),
            ),
          )
        : await (async () => {
            const seq: boolean[] = [];
            for (const fid of missing) {
              seq.push(await ensureWasmShardLoaded(request, evaluator, fid));
            }
            return seq;
          })();
    if (results.some((ok) => !ok)) {
      return false;
    }
    if (unique.every((fid) => evaluator.hasShard(fid))) {
      return true;
    }
  }
  return unique.every((fid) => evaluator.hasShard(fid));
}

/** Loads the cross-feed transfer graph into the WASM evaluator cache with TTL deduplication. */
export async function ensureWasmTransferGraphLoaded(
  request: Request,
  evaluator: WasmShardEvaluator,
): Promise<boolean> {
  if (!(await gateWasmSnapshot(request, evaluator, 'transfer-graph'))) {
    return false;
  }
  const now = Date.now();
  if (evaluator.hasTransferGraph() && wasmTransferGraphExpiry > now) {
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
      if (err instanceof ShardSchemaVersionError) {
        resetWasmCaches(evaluator);
        logEdgeEvent('wasm_schema_version_mismatch', {
          target: 'transfer-graph',
          supportedTransferGraphSchemaVersion:
            evaluator.supportedTransferGraphSchemaVersion(),
          error: err.message,
        });
        return false;
      }
      logEdgeEvent('wasm_transfer_graph_load_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  })().finally(() => {
    if (inFlightWasmTransferGraph === promise) {
      inFlightWasmTransferGraph = null;
    }
  });
  inFlightWasmTransferGraph = promise;
  return promise;
}
