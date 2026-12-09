import type {StationHubSnapshot, TripSnapshot} from './types.js';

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

/** Converts a single stop ID or list of stop IDs into a normalized array. */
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
  ];
  for (const name of required) {
    if (!(name in rawExports)) {
      throw new Error(`Missing expected WASM export: ${name}`);
    }
  }
}

/** Thin wrapper around the Rust/Cap'n Proto `waitgrade_wasm` evaluator module. */
export class WasmShardEvaluator {
  private readonly exports: WasmExports;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  private constructor(instance: WebAssembly.Instance) {
    assertWasmExports(instance.exports);
    this.exports = instance.exports;
  }

  /** Instantiates a `WasmShardEvaluator` from a precompiled `WebAssembly.Module`. */
  static async fromModule(
    mod: WebAssembly.Module,
  ): Promise<WasmShardEvaluator> {
    const instance = await WebAssembly.instantiate(mod, {});
    return new WasmShardEvaluator(instance);
  }

  /** Compiles and instantiates a `WasmShardEvaluator` from raw `.wasm` bytes. */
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

  /** Decodes and caches a binary Cap'n Proto schedule shard inside the WASM isolate LRU. */
  loadShard(feedId: string, capnpBytes: Uint8Array): void {
    const feedBytes = this.encoder.encode(feedId);
    const rc = this.withAllocatedBytes(feedBytes, (feedPtr, feedLen) =>
      this.withAllocatedBytes(capnpBytes, (dataPtr, dataLen) =>
        this.exports.load_shard(feedPtr, feedLen, dataPtr, dataLen),
      ),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || `loadShard(${feedId}) failed`);
    }
  }

  /** Checks whether a feed shard is currently resident in the WASM isolate cache. */
  hasShard(feedId: string): boolean {
    const feedBytes = this.encoder.encode(feedId);
    const hit = this.withAllocatedBytes(feedBytes, (feedPtr, feedLen) =>
      this.exports.has_shard(feedPtr, feedLen),
    );
    return hit === 1;
  }

  /** Evicts all cached schedule shards from the WASM isolate. */
  clearShards(): void {
    this.exports.clear_shards();
  }

  /** Stores station importance weights once per isolate for hub synthesis calls. */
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

  /** Evaluates an origin-destination corridor across loaded Cap'n Proto shards. */
  evaluateTrip(req: WasmTripRequest): TripSnapshot | null {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) =>
      this.exports.evaluate_trip(ptr, len),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'evaluate_trip failed');
    }
    if (rc === 0) {
      return null;
    }
    return JSON.parse(this.readResultText()) as TripSnapshot;
  }

  /** Synthesizes a multi-service station hub snapshot across loaded Cap'n Proto shards. */
  evaluateStationHub(req: WasmStationHubRequest): StationHubSnapshot {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) =>
      this.exports.evaluate_station_hub(ptr, len),
    );
    if (rc <= 0) {
      throw new Error(this.readResultText() || 'evaluate_station_hub failed');
    }
    return JSON.parse(this.readResultText()) as StationHubSnapshot;
  }

  /** Resolves and evaluates an agency stop-ID/slug O-D pair from a loaded shard. */
  evaluateRawOd(req: WasmRawOdRequest): TripSnapshot | null {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) =>
      this.exports.evaluate_raw_od(ptr, len),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'evaluate_raw_od failed');
    }
    if (rc === 0) {
      return null;
    }
    return JSON.parse(this.readResultText()) as TripSnapshot;
  }

  /** Decodes and caches the Cap'n Proto TransferGraph binary (`transfers.capnp.bin`). */
  loadTransferGraph(capnpBytes: Uint8Array): void {
    const rc = this.withAllocatedBytes(capnpBytes, (dataPtr, dataLen) =>
      this.exports.load_transfer_graph(dataPtr, dataLen),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'loadTransferGraph failed');
    }
  }

  /** Checks whether the TransferGraph binary is currently loaded in WASM memory. */
  hasTransferGraph(): boolean {
    return this.exports.has_transfer_graph() === 1;
  }

  /** Evaluates a cross-agency multi-hop itinerary via WASM Range-RAPTOR. */
  evaluateMultihopTrip(req: MultihopTripRequest): TripSnapshot | null {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) =>
      this.exports.evaluate_multihop_trip(ptr, len),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'evaluate_multihop_trip failed');
    }
    if (rc === 0) {
      return null;
    }
    return JSON.parse(this.readResultText()) as TripSnapshot;
  }
}
