import type {
  LineReportSnapshot,
  StationHubSnapshot,
  TripSnapshot,
} from './types.js';

/** Default cap on top destinations per station hub evaluated for 1-transfer upgrades. */
export const DEFAULT_TRANSFER_UPGRADE_LIMIT = 40;

type KeyedBytesFn = (
  keyPtr: number,
  keyLen: number,
  dataPtr: number,
  dataLen: number,
) => number;
type SliceFn = (ptr: number, len: number) => number;

interface WasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  result_ptr: () => number;
  result_len: () => number;
  load_shard: KeyedBytesFn;
  has_shard: SliceFn;
  clear_shards: () => void;
  set_station_importance: SliceFn;
  evaluate_trip: SliceFn;
  evaluate_station_hub: SliceFn;
  evaluate_raw_od: SliceFn;
  evaluate_line_report: SliceFn;
  load_transfer_graph: SliceFn;
  has_transfer_graph: () => number;
  load_transfer_graph_region: KeyedBytesFn;
  has_transfer_graph_region: SliceFn;
  set_shard_cache_max_bytes: (maxBytes: number) => number;
  shard_cache_bytes: () => number;
  shard_cache_len: () => number;
  evaluate_multihop_trip: SliceFn;
  supported_shard_schema_version: () => number;
  supported_transfer_graph_schema_version: () => number;
}

import type {StationImportanceMeta as WasmStationImportanceEntry} from './generated/core-types.js';
import type {
  EvaluateMultihopTripRequest as MultihopTripRequest,
  LineReportRequest as WasmLineReportRequest,
  RawOdRequest as WasmRawOdRequest,
  StationHubRequest as WasmStationHubRequest,
  TripRequest as WasmTripRequest,
} from './generated/wasm-requests.js';

/** Input parameters for cross-agency multi-hop evaluation via WASM Range-RAPTOR. */
export type {MultihopTripRequest};

/** Request payload for `WasmShardEvaluator.evaluateTrip`. */
export type {WasmTripRequest};

/** Importance metadata for destination ranking in station hub synthesis. */
export type {WasmStationImportanceEntry};

/** Request payload for `WasmShardEvaluator.evaluateStationHub`. */
export type {WasmStationHubRequest};

/** Request payload for `WasmShardEvaluator.evaluateRawOd`. */
export type {WasmRawOdRequest};

/** Request payload for `WasmShardEvaluator.evaluateLineReport`. */
export type {WasmLineReportRequest};

/** Normalizes a single stop ID or stop-ID list into a freshly allocated array for WASM payloads. */
export function normalizeStopIdList(
  stopId: string | readonly string[],
): string[] {
  return typeof stopId === 'string' ? [stopId] : [...stopId];
}

const REQUIRED_WASM_EXPORTS = (
  'memory alloc dealloc result_ptr result_len load_shard has_shard clear_shards ' +
  'set_station_importance evaluate_trip evaluate_station_hub evaluate_raw_od ' +
  'evaluate_line_report load_transfer_graph has_transfer_graph ' +
  'load_transfer_graph_region has_transfer_graph_region ' +
  'set_shard_cache_max_bytes shard_cache_bytes shard_cache_len ' +
  'evaluate_multihop_trip supported_shard_schema_version ' +
  'supported_transfer_graph_schema_version'
).split(' ');

function assertWasmExports(
  rawExports: WebAssembly.Exports,
): asserts rawExports is WasmExports {
  for (const name of REQUIRED_WASM_EXPORTS) {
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

/** Adds a rebuild hint to a shard load error when its schema version doesn't match this WASM build. */
export function withShardVersionHint(feedId: string, message: string): string {
  if (!SHARD_SCHEMA_MISMATCH.test(message)) {
    return message;
  }
  return `${message} in shard '${feedId}'. The shard and this WASM build use different schema versions: recompile the shards with this build's gtfs-compiler (npm run compile:shards), or redeploy the Worker if the shards are newer.`;
}

/** A trap raised by an exported WASM function (see {@link WasmShardEvaluator.trap}). */
interface WasmTrap {
  error: Error;
  /** The export that trapped. */
  exportName: string;
  /** The instance's linear memory size when it trapped, in bytes. */
  memoryBytes: number;
}

/**
 * TypeScript host wrapper around the `waitgrade_wasm` Rust/Cap'n Proto WebAssembly module.
 *
 * Contract:
 * - Allocates request buffers inside WASM linear memory via `alloc`/`dealloc` and frees them in `finally`.
 * - Negative FFI return codes (`rc < 0`) throw with the error string from WASM `result_ptr`/`result_len`.
 * - Byte-budgeted LRU shard cache (48 MiB default) and regional transfer graph LRU cache (16 MiB default).
 */
export class WasmShardEvaluator {
  private readonly exports: WasmExports;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private firstTrap: WasmTrap | null = null;

  private constructor(instance: WebAssembly.Instance) {
    assertWasmExports(instance.exports);
    this.exports = this.recordingTraps(instance.exports);
  }

  /**
   * The first error an exported function threw, with the export's name and the
   * instance's memory size at that moment, or `null`.
   *
   * The module has no imports, so an export only throws when it ends abnormally:
   * a trap such as a Rust panic (`panic = "abort"`), or a stack overflow. Either
   * skips Rust cleanup, so state like a `RefCell` borrow can stay held in linear
   * memory and make later calls trap too. Replace the instance once this is set.
   * Error results that the Rust code returns are not traps.
   */
  get trap(): WasmTrap | null {
    return this.firstTrap;
  }

  /** Wraps each exported function so that a trap is recorded before it propagates. */
  private recordingTraps(raw: WasmExports): WasmExports {
    const wrapped: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(raw)) {
      wrapped[name] =
        typeof value === 'function'
          ? (...args: number[]): unknown => {
              try {
                return (value as (...fnArgs: number[]) => unknown)(...args);
              } catch (err) {
                this.firstTrap ??= {
                  error: err instanceof Error ? err : new Error(String(err)),
                  exportName: name,
                  memoryBytes: raw.memory.buffer.byteLength,
                };
                throw err;
              }
            }
          : value;
    }
    return wrapped as WasmExports;
  }

  /** Instantiates an evaluator from a precompiled `WebAssembly.Module`. */
  static async fromModule(
    mod: WebAssembly.Module,
  ): Promise<WasmShardEvaluator> {
    return new WasmShardEvaluator(await WebAssembly.instantiate(mod, {}));
  }

  /** Compiles raw `.wasm` bytes and returns an instantiated {@link WasmShardEvaluator}. */
  static async fromBytes(bytes: BufferSource): Promise<WasmShardEvaluator> {
    return WasmShardEvaluator.fromModule(await WebAssembly.compile(bytes));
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
    const view = new Uint8Array(
      this.exports.memory.buffer,
      this.exports.result_ptr(),
      len,
    );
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

  private invokeKeyedBytes(
    key: string,
    payload: Uint8Array,
    wasmFn: KeyedBytesFn,
  ): number {
    return this.withAllocatedBytes(this.encoder.encode(key), (kp, kl) =>
      this.withAllocatedBytes(payload, (dp, dl) => wasmFn(kp, kl, dp, dl)),
    );
  }

  private invokeKeyCheck(key: string, wasmFn: SliceFn): boolean {
    return (
      this.withAllocatedBytes(this.encoder.encode(key), (p, l) =>
        wasmFn(p, l),
      ) === 1
    );
  }

  private invokeJsonEndpoint<T>(
    opName: string,
    req: unknown,
    wasmFn: SliceFn,
    throwOnEmpty = false,
  ): T | null {
    const payload = this.encoder.encode(JSON.stringify(req));
    const rc = this.withAllocatedBytes(payload, (ptr, len) => wasmFn(ptr, len));
    if (rc < 0 || (throwOnEmpty && rc === 0)) {
      throw new Error(this.readResultText() || `${opName} failed`);
    }
    return rc === 0 ? null : (JSON.parse(this.readResultText()) as T);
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

  /** Asserts that `meta.json` shard and transfer graph schema versions match this WASM build. */
  assertSnapshotCompatible(meta: {
    schemaVersion: number;
    transferGraphSchemaVersion: number;
  }): void {
    const shVer = this.supportedShardSchemaVersion();
    if (meta.schemaVersion !== shVer) {
      throw new ShardSchemaVersionError(
        'shard',
        `unsupported shard schemaVersion ${meta.schemaVersion} (WASM supports ${shVer})`,
      );
    }
    const tgVer = this.supportedTransferGraphSchemaVersion();
    if (meta.transferGraphSchemaVersion !== tgVer) {
      throw new ShardSchemaVersionError(
        'transfer-graph',
        `unsupported transfer graph schemaVersion ${meta.transferGraphSchemaVersion} (WASM supports ${tgVer})`,
      );
    }
  }

  private throwLoadError(
    rc: number,
    kind: 'shard' | 'transfer-graph',
    fallback: string,
    id?: string,
  ): never {
    const raw = this.readResultText() || fallback;
    const msg = kind === 'shard' && id ? withShardVersionHint(id, raw) : raw;
    throw rc === -2
      ? new ShardSchemaVersionError(kind, msg, id)
      : new Error(msg);
  }

  /** Decodes and caches a binary Cap'n Proto schedule shard under normalized `feedId`. */
  loadShard(feedId: string, capnpBytes: Uint8Array): void {
    const rc = this.invokeKeyedBytes(
      feedId,
      capnpBytes,
      this.exports.load_shard,
    );
    if (rc < 0) {
      this.throwLoadError(rc, 'shard', `loadShard(${feedId}) failed`, feedId);
    }
  }

  /** Returns `true` if `feedId` (case-insensitive) is currently resident in the WASM LRU cache. */
  hasShard(feedId: string): boolean {
    return this.invokeKeyCheck(feedId, this.exports.has_shard);
  }

  /** Evicts all cached schedule shards, station importance metadata, and all transfer graphs. */
  clearShards(): void {
    this.exports.clear_shards();
  }

  /** Sets the shard LRU cache byte budget, evicting LRU entries, and returns resulting cached bytes. */
  setShardCacheMaxBytes(maxBytes: number): number {
    return this.exports.set_shard_cache_max_bytes(maxBytes);
  }

  /** Returns estimated RAM bytes currently accounted in the WASM shard LRU cache. */
  shardCacheBytes(): number {
    return this.exports.shard_cache_bytes();
  }

  /** Returns the number of schedule shards currently resident in the WASM shard LRU cache. */
  shardCacheLen(): number {
    return this.exports.shard_cache_len();
  }

  /** Stores station importance weights inside the WASM instance for {@link evaluateStationHub}. */
  setStationImportance(
    stationImportance: Record<string, WasmStationImportanceEntry>,
  ): void {
    const payload = this.encoder.encode(JSON.stringify(stationImportance));
    const rc = this.withAllocatedBytes(payload, (p, l) =>
      this.exports.set_station_importance(p, l),
    );
    if (rc < 0) {
      throw new Error(this.readResultText() || 'set_station_importance failed');
    }
  }

  /** Evaluates an origin-destination corridor across preloaded Cap'n Proto shards. */
  evaluateTrip(req: WasmTripRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint(
      'evaluate_trip',
      req,
      this.exports.evaluate_trip,
    );
  }

  /** Synthesizes a multi-service station hub snapshot across preloaded shards. */
  evaluateStationHub(req: WasmStationHubRequest): StationHubSnapshot {
    const res = this.invokeJsonEndpoint<StationHubSnapshot>(
      'evaluate_station_hub',
      req,
      this.exports.evaluate_station_hub,
      true,
    );
    if (!res) {
      throw new Error('evaluate_station_hub failed');
    }
    return res;
  }

  /** Resolves agency stop IDs/slugs within a preloaded shard and evaluates the OD pair. */
  evaluateRawOd(req: WasmRawOdRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint(
      'evaluate_raw_od',
      req,
      this.exports.evaluate_raw_od,
    );
  }

  /** Evaluates a line strip-map report card from a preloaded single-feed shard. */
  evaluateLineReport(req: WasmLineReportRequest): LineReportSnapshot | null {
    return this.invokeJsonEndpoint(
      'evaluate_line_report',
      req,
      this.exports.evaluate_line_report,
    );
  }

  /** Decodes and stores a regional Cap'n Proto TransferGraph (`transfers/<region>.capnp.bin`). */
  loadTransferGraphRegion(region: string, capnpBytes: Uint8Array): void {
    const rc = this.invokeKeyedBytes(
      region,
      capnpBytes,
      this.exports.load_transfer_graph_region,
    );
    if (rc < 0) {
      this.throwLoadError(
        rc,
        'transfer-graph',
        `loadTransferGraphRegion(${region}) failed`,
        region,
      );
    }
  }

  /** Returns `true` when `region` is currently resident in the WASM transfer-graph LRU cache. */
  hasTransferGraphRegion(region: string): boolean {
    return this.invokeKeyCheck(region, this.exports.has_transfer_graph_region);
  }

  /** Decodes and stores the legacy global cross-agency Cap'n Proto TransferGraph. */
  loadTransferGraph(capnpBytes: Uint8Array): void {
    const rc = this.withAllocatedBytes(capnpBytes, (p, l) =>
      this.exports.load_transfer_graph(p, l),
    );
    if (rc < 0) {
      this.throwLoadError(rc, 'transfer-graph', 'loadTransferGraph failed');
    }
  }

  /** Returns `true` when the legacy global TransferGraph binary is currently loaded in WASM memory. */
  hasTransferGraph(): boolean {
    return this.exports.has_transfer_graph() === 1;
  }

  /** Evaluates a cross-agency multi-hop itinerary via WASM Range-RAPTOR. */
  evaluateMultihopTrip(req: MultihopTripRequest): TripSnapshot | null {
    return this.invokeJsonEndpoint(
      'evaluate_multihop_trip',
      req,
      this.exports.evaluate_multihop_trip,
    );
  }
}
