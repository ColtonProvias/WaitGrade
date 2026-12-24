import type {StationHubSnapshot, TripSnapshot} from './types.js';

/** Default cap on top destinations per station hub evaluated for 1-transfer upgrades. */
export const DEFAULT_TRANSFER_UPGRADE_LIMIT = 40;

interface WasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  result_ptr: () => number;
  result_len: () => number;
  load_shard: (
    feedPtr: number,
    feedLen: number,
    dataPtr: number,
    dataLen: number,
  ) => number;
  has_shard: (feedPtr: number, feedLen: number) => number;
  clear_shards: () => void;
  set_station_importance: (reqPtr: number, reqLen: number) => number;
  evaluate_trip: (reqPtr: number, reqLen: number) => number;
  evaluate_station_hub: (reqPtr: number, reqLen: number) => number;
  evaluate_raw_od: (reqPtr: number, reqLen: number) => number;
  load_transfer_graph: (dataPtr: number, dataLen: number) => number;
  has_transfer_graph: () => number;
  evaluate_multihop_trip: (reqPtr: number, reqLen: number) => number;
  supported_shard_schema_version: () => number;
  supported_transfer_graph_schema_version: () => number;
}

/** Origin or destination stop IDs belonging to one agency feed for multi-hop routing. */
export interface MultihopFeedStopInput {
  feedId: string;
  stopIds: string[];
}

/** Input parameters for cross-agency multi-hop evaluation via WASM Range-RAPTOR. */
export interface MultihopTripRequest {
  originCode?: string;
  originSlug: string;
  originName: string;
  originFeedStops: MultihopFeedStopInput[];
  destCode?: string;
  destSlug: string;
  destName: string;
  destFeedStops: MultihopFeedStopInput[];
  feedIds: string[];
}

/** Feed entry passed to `WasmShardEvaluator.evaluateTrip`. */
export interface WasmTripShardInput {
  feedId: string;
  origStopIds: string[];
  destStopIds: string[];
}

/** Request payload for `WasmShardEvaluator.evaluateTrip`. */
export interface WasmTripRequest {
  originCode?: string;
  originSlug: string;
  originName: string;
  destCode?: string;
  destSlug: string;
  destName: string;
  shardEntries: WasmTripShardInput[];
}

/** Feed entry passed to `WasmShardEvaluator.evaluateStationHub`. */
export interface WasmHubShardInput {
  feedId: string;
  stopIds: string[];
}

/** Importance metadata for destination ranking in station hub synthesis. */
export interface WasmStationImportanceEntry {
  isFeatured?: boolean;
  serviceCount: number;
}

/** Request payload for `WasmShardEvaluator.evaluateStationHub`. */
export interface WasmStationHubRequest {
  code?: string;
  slug: string;
  name: string;
  location: string;
  city?: string;
  citySlug?: string;
  shardEntries: WasmHubShardInput[];
  stationImportance?: Record<string, WasmStationImportanceEntry>;
  maxDestinations?: number;
  transferUpgradeLimit?: number;
}

/** Request payload for `WasmShardEvaluator.evaluateRawOd`. */
export interface WasmRawOdRequest {
  feedId: string;
  origRaw: string;
  destRaw: string;
}

/**
 * Normalizes a single stop ID or stop-ID list into a freshly allocated array
 * suitable for WASM JSON request payloads.
 */
export function normalizeStopIdList(
  stopId: string | readonly string[],
): string[] {
  return typeof stopId === 'string' ? [stopId] : [...stopId];
}

function assertWasmExports(
  rawExports: WebAssembly.Exports,
): asserts rawExports is WasmExports {
  const required = [
    'memory',
    'alloc',
    'dealloc',
    'result_ptr',
    'result_len',
    'load_shard',
    'has_shard',
    'clear_shards',
    'set_station_importance',
    'evaluate_trip',
    'evaluate_station_hub',
    'evaluate_raw_od',
    'load_transfer_graph',
    'has_transfer_graph',
    'evaluate_multihop_trip',
    'supported_shard_schema_version',
    'supported_transfer_graph_schema_version',
  ];
  for (const name of required) {
    if (!(name in rawExports)) {
      throw new Error(`Missing expected WASM export: ${name}`);
    }
  }
}

const SHARD_SCHEMA_MISMATCH = /^unsupported shard schemaVersion \d+$/;

/** Error thrown when a Cap'n Proto shard or transfer graph schema version is incompatible with this WASM build. */
export class ShardSchemaVersionError extends Error {
  readonly kind: 'shard' | 'transfer-graph';
  readonly feedId?: string;

  constructor(
    kind: 'shard' | 'transfer-graph',
    message: string,
    feedId?: string,
  ) {
    super(message);
    this.name = 'ShardSchemaVersionError';
    this.kind = kind;
    this.feedId = feedId;
  }
}

/**
 * Adds a rebuild hint to a shard load error when the shard's schema version doesn't
 * match this WASM build, and returns any other error message unchanged.
 */
export function withShardVersionHint(feedId: string, message: string): string {
  if (!SHARD_SCHEMA_MISMATCH.test(message)) {
    return message;
  }
  return `${message} in shard '${feedId}'. The shard and this WASM build use different schema versions: recompile the shards with this build's gtfs-compiler (npm run compile:shards), or redeploy the Worker if the shards are newer.`;
}

/**
 * TypeScript host wrapper around the `waitgrade_wasm` Rust/Cap'n Proto WebAssembly module.
 *
 * Contract:
 * - Allocates request buffers inside WASM linear memory via `alloc`/`dealloc` and frees them in `finally`.
 * - Negative FFI return codes (`rc < 0`) reject/throw with the error string from WASM `result_ptr`/`result_len`.
 * - Single-instance stateful LRU shard cache (capacity 64) and optional loaded transfer graph.
 */
export class WasmShardEvaluator {
  private readonly exports: WasmExports;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  private constructor(instance: WebAssembly.Instance) {
    assertWasmExports(instance.exports);
    this.exports = instance.exports;
  }

  /** Instantiates an evaluator from a precompiled `WebAssembly.Module`. Throws if required exports are missing. */
  static async fromModule(
    mod: WebAssembly.Module,
  ): Promise<WasmShardEvaluator> {
    const instance = await WebAssembly.instantiate(mod, {});
    return new WasmShardEvaluator(instance);
  }

  /** Compiles raw `.wasm` bytes and returns an instantiated {@link WasmShardEvaluator}. */
  static async fromBytes(bytes: BufferSource): Promise<WasmShardEvaluator> {
    const compiled = await WebAssembly.compile(bytes);
    return WasmShardEvaluator.fromModule(compiled);
  }

  /** Returns the current linear memory allocation of the WASM instance in bytes. */
  memoryByteLength(): number {
    return this.exports.memory.buffer.byteLength;
  }

  private readResultText(): string {
    const len = this.exports.result_len();
    if (len === 0) {
      return '';
    }
    const ptr = this.exports.result_ptr();
    const view = new Uint8Array(this.exports.memory.buffer, ptr, len);
    return this.decoder.decode(view);
  }

  private withAllocatedBytes<T>(
    bytes: Uint8Array,
    fn: (ptr: number, len: number) => T,
  ): T {
    const len = bytes.byteLength;
    const ptr = this.exports.alloc(len);
    try {
      if (len > 0) {
        new Uint8Array(this.exports.memory.buffer, ptr, len).set(bytes);
      }
      return fn(ptr, len);
    } finally {
      this.exports.dealloc(ptr, len);
    }
  }

  private invokeJsonEndpoint<T>(
    opName: string,
    req: unknown,
    wasmFn: (ptr: number, len: number) => number,
    throwOnEmpty: true,
  ): T;
  private invokeJsonEndpoint<T>(
    opName: string,
    req: unknown,
    wasmFn: (ptr: number, len: number) => number,
    throwOnEmpty: false,
  ): T | null;
  private invokeJsonEndpoint<T>(
    opName: string,
    req: unknown,
    wasmFn: (ptr: number, len: number) => number,
    throwOnEmpty: boolean,
  ): T | null {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) => wasmFn(ptr, len));
    if (rc < 0 || (throwOnEmpty && rc === 0)) {
      throw new Error(this.readResultText() || `${opName} failed`);
    }
    if (rc === 0) {
      return null;
    }
    return JSON.parse(this.readResultText()) as T;
  }

  /** Returns the Cap'n Proto schedule shard schema version supported by this WASM build. */
  supportedShardSchemaVersion(): number {
    return this.exports.supported_shard_schema_version();
  }

  /** Returns the Cap'n Proto transfer graph schema version supported by this WASM build. */
  supportedTransferGraphSchemaVersion(): number {
    return this.exports.supported_transfer_graph_schema_version();
  }

  /** Returns `true` when `version` matches this WASM build's supported schedule shard schema version. */
  isShardSchemaSupported(version: number): boolean {
    return version === this.supportedShardSchemaVersion();
  }

  /** Returns `true` when `version` matches this WASM build's supported transfer graph schema version. */
  isTransferGraphSchemaSupported(version: number): boolean {
    return version === this.supportedTransferGraphSchemaVersion();
  }

  /**
   * Asserts that `meta.json` shard and transfer graph schema versions match this WASM build.
   * Throws {@link ShardSchemaVersionError} on mismatch.
   */
  assertSnapshotCompatible(meta: {
    schemaVersion: number;
    transferGraphSchemaVersion: number;
  }): void {
    if (!this.isShardSchemaSupported(meta.schemaVersion)) {
      throw new ShardSchemaVersionError(
        'shard',
        `unsupported shard schemaVersion ${meta.schemaVersion} (WASM supports ${this.supportedShardSchemaVersion()})`,
      );
    }
    if (!this.isTransferGraphSchemaSupported(meta.transferGraphSchemaVersion)) {
      throw new ShardSchemaVersionError(
        'transfer-graph',
        `unsupported transfer graph schemaVersion ${meta.transferGraphSchemaVersion} (WASM supports ${this.supportedTransferGraphSchemaVersion()})`,
      );
    }
  }

  /**
   * Decodes and caches a binary Cap'n Proto schedule shard under normalized `feedId`
   * in the WASM isolate LRU cache. Throws {@link ShardSchemaVersionError} on `-2`
   * schema mismatch or `Error` if `feedId` is empty or decoding fails.
   */
  loadShard(feedId: string, capnpBytes: Uint8Array): void {
    const feedBytes = this.encoder.encode(feedId);
    const rc = this.withAllocatedBytes(feedBytes, (feedPtr, feedLen) =>
      this.withAllocatedBytes(capnpBytes, (dataPtr, dataLen) =>
        this.exports.load_shard(feedPtr, feedLen, dataPtr, dataLen),
      ),
    );
    if (rc < 0) {
      const msg = withShardVersionHint(
        feedId,
        this.readResultText() || `loadShard(${feedId}) failed`,
      );
      if (rc === -2) {
        throw new ShardSchemaVersionError('shard', msg, feedId);
      }
      throw new Error(msg);
    }
  }

  /** Returns `true` if `feedId` (case-insensitive) is currently resident in the WASM LRU cache. */
  hasShard(feedId: string): boolean {
    const feedBytes = this.encoder.encode(feedId);
    const hit = this.withAllocatedBytes(feedBytes, (feedPtr, feedLen) =>
      this.exports.has_shard(feedPtr, feedLen),
    );
    return hit === 1;
  }

  /** Evicts all cached schedule shards, station importance metadata, and the transfer graph. */
  clearShards(): void {
    this.exports.clear_shards();
  }

  /**
   * Stores station importance weights inside the WASM instance for subsequent
   * {@link evaluateStationHub} calls. Throws if JSON serialization or parsing fails.
   */
  setStationImportance(
    stationImportance: Record<string, WasmStationImportanceEntry>,
  ): void {
    const payload = this.encoder.encode(JSON.stringify(stationImportance));
    const rc = this.withAllocatedBytes(payload, (ptr, len) =>
      this.exports.set_station_importance(ptr, len),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'set_station_importance failed');
    }
  }

  /**
   * Evaluates an origin-destination corridor across preloaded Cap'n Proto shards.
   * Returns `null` when zero itineraries connect the pair; throws if a required shard
   * is missing from the WASM cache or input JSON is invalid.
   */
  evaluateTrip(req: WasmTripRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint<TripSnapshot>(
      'evaluate_trip',
      req,
      (ptr, len) => this.exports.evaluate_trip(ptr, len),
      false,
    );
  }

  /**
   * Synthesizes a multi-service station hub snapshot across preloaded shards.
   * Throws if any referenced shard is missing or request serialization fails.
   */
  evaluateStationHub(req: WasmStationHubRequest): StationHubSnapshot {
    return this.invokeJsonEndpoint<StationHubSnapshot>(
      'evaluate_station_hub',
      req,
      (ptr, len) => this.exports.evaluate_station_hub(ptr, len),
      true,
    );
  }

  /**
   * Resolves agency stop IDs/slugs within a preloaded shard and evaluates the direct/transfer OD pair.
   * Returns `null` when stops are absent or equal; throws if the shard is not loaded.
   */
  evaluateRawOd(req: WasmRawOdRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint<TripSnapshot>(
      'evaluate_raw_od',
      req,
      (ptr, len) => this.exports.evaluate_raw_od(ptr, len),
      false,
    );
  }

  /**
   * Decodes and stores the cross-agency Cap'n Proto TransferGraph (`transfers.capnp.bin`).
   * Throws if the binary payload is malformed.
   */
  loadTransferGraph(capnpBytes: Uint8Array): void {
    const rc = this.withAllocatedBytes(capnpBytes, (dataPtr, dataLen) =>
      this.exports.load_transfer_graph(dataPtr, dataLen),
    );
    if (rc < 0) {
      const msg = this.readResultText() || 'loadTransferGraph failed';
      if (rc === -2) {
        throw new ShardSchemaVersionError('transfer-graph', msg);
      }
      throw new Error(msg);
    }
  }

  /** Returns `true` when a TransferGraph binary is currently loaded in WASM memory. */
  hasTransferGraph(): boolean {
    return this.exports.has_transfer_graph() === 1;
  }

  /**
   * Evaluates a cross-agency multi-hop itinerary via WASM Range-RAPTOR.
   * Returns `null` when no valid multi-hop chain connects the stops; throws if any
   * listed `feedIds` shard is missing from the WASM cache.
   */
  evaluateMultihopTrip(req: MultihopTripRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint<TripSnapshot>(
      'evaluate_multihop_trip',
      req,
      (ptr, len) => this.exports.evaluate_multihop_trip(ptr, len),
      false,
    );
  }
}
