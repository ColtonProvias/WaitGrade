import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {WasmShardEvaluator} from '../src/core/wasm-evaluator.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

interface MockEvaluatorState {
  shards: Set<string>;
  regions: Set<string>;
  hasTransferGraph: boolean;
}

function createMockEvaluator() {
  const state: MockEvaluatorState = {
    shards: new Set<string>(),
    regions: new Set<string>(),
    hasTransferGraph: false,
  };
  const evaluator = {
    assertSnapshotCompatible: vi.fn(),
    supportedShardSchemaVersion: vi.fn(() => 1),
    supportedTransferGraphSchemaVersion: vi.fn(() => 1),
    clearShards: vi.fn(() => {
      state.shards.clear();
      state.regions.clear();
      state.hasTransferGraph = false;
    }),
    hasShard: vi.fn((id: string) => state.shards.has(id)),
    loadShard: vi.fn((id: string) => {
      state.shards.add(id);
    }),
    hasTransferGraphRegion: vi.fn((r: string) => state.regions.has(r)),
    loadTransferGraphRegion: vi.fn((r: string) => {
      state.regions.add(r);
    }),
    hasTransferGraph: vi.fn(() => state.hasTransferGraph),
    loadTransferGraph: vi.fn(() => {
      state.hasTransferGraph = true;
    }),
  };
  return {
    state,
    evaluator: evaluator as unknown as WasmShardEvaluator,
    spies: evaluator,
  };
}

const loadEdgeBytesMock =
  vi.fn<(request: Request, relPath: string) => Promise<Uint8Array | null>>();
const loadEdgeMetaWithTimeMock = vi.fn<
  (request: Request) => Promise<{
    value: {schemaVersion: number; transferGraphSchemaVersion: number};
    loadedAt: number;
    epoch: string;
  } | null>
>();

async function importFreshLoader() {
  vi.resetModules();
  vi.doMock('cloudflare:workers', () => ({env: {}}));
  vi.doMock('../src/core/wasm/waitgrade_wasm.wasm', () => ({default: {}}));
  vi.doMock('../src/data/edge-storage.js', () => ({
    ISOLATE_TTL_MS: 5 * 60 * 1000,
    loadEdgeBytes: loadEdgeBytesMock,
    loadEdgeMetaWithTime: loadEdgeMetaWithTimeMock,
  }));
  return import('../src/data/edge-wasm-loader.js');
}

describe('edge-wasm-loader request isolation and generation guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    loadEdgeBytesMock.mockReset();
    loadEdgeMetaWithTimeMock.mockReset();
    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 1, transferGraphSchemaVersion: 1},
      loadedAt: Date.now(),
      epoch: 'epoch-1',
    });
  });

  it('isolates concurrent shard loads and skips redundant WASM decode on same generation', async () => {
    const loader = await importFreshLoader();
    const {evaluator, spies} = createMockEvaluator();
    const reqA = new Request('https://waitgrade.org/a');
    const reqB = new Request('https://waitgrade.org/b');
    const defA = createDeferred<Uint8Array | null>();
    const defB = createDeferred<Uint8Array | null>();

    loadEdgeBytesMock.mockImplementationOnce(() => defA.promise);
    loadEdgeBytesMock.mockImplementationOnce(() => defB.promise);

    const pA = loader.ensureWasmShardLoaded(reqA, evaluator, 'caltrain');
    const pB = loader.ensureWasmShardLoaded(reqB, evaluator, 'caltrain');

    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);
    });
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      1,
      reqA,
      'feeds/caltrain.schedule.capnp.bin',
    );
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      2,
      reqB,
      'feeds/caltrain.schedule.capnp.bin',
    );

    defA.resolve(new Uint8Array([1, 2]));
    expect(await pA).toBe(true);
    expect(spies.loadShard).toHaveBeenCalledTimes(1);

    defB.resolve(new Uint8Array([1, 2]));
    expect(await pB).toBe(true);
    expect(spies.loadShard).toHaveBeenCalledTimes(1);

    // Warm hit executes zero reads.
    expect(
      await loader.ensureWasmShardLoaded(
        new Request('https://waitgrade.org/warm'),
        evaluator,
        'caltrain',
      ),
    ).toBe(true);
    expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);
  });

  it('does not let a failing shard request break a concurrent request', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loader = await importFreshLoader();
    const {evaluator, spies} = createMockEvaluator();
    const defA = createDeferred<Uint8Array | null>();
    const defB = createDeferred<Uint8Array | null>();

    loadEdgeBytesMock.mockImplementationOnce(() => defA.promise);
    loadEdgeBytesMock.mockImplementationOnce(() => defB.promise);

    const pA = loader.ensureWasmShardLoaded(
      new Request('https://waitgrade.org/a'),
      evaluator,
      'bart',
    );
    const pB = loader.ensureWasmShardLoaded(
      new Request('https://waitgrade.org/b'),
      evaluator,
      'bart',
    );

    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);
    });

    defA.reject(new Error('network abort A'));
    defB.resolve(new Uint8Array([3, 4]));

    expect(await pA).toBe(false);
    expect(await pB).toBe(true);
    expect(spies.loadShard).toHaveBeenCalledTimes(1);
    expect(errLog).toHaveBeenCalledTimes(1);
  });

  it('blocks stale pre-reset shard bytes after mid-flight epoch change', async () => {
    const loader = await importFreshLoader();
    const {evaluator, spies} = createMockEvaluator();
    const staleDef = createDeferred<Uint8Array | null>();

    loadEdgeBytesMock.mockImplementationOnce(() => staleDef.promise);
    const pStale = loader.ensureWasmShardLoaded(
      new Request('https://waitgrade.org/stale'),
      evaluator,
      'caltrain',
    );

    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(1);
    });

    // Advance snapshot epoch to trigger resetWasmCaches.
    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 1, transferGraphSchemaVersion: 1},
      loadedAt: Date.now(),
      epoch: 'epoch-2',
    });
    loadEdgeBytesMock.mockResolvedValueOnce(new Uint8Array([9, 9]));
    expect(
      await loader.ensureWasmShardLoaded(
        new Request('https://waitgrade.org/fresh'),
        evaluator,
        'other',
      ),
    ).toBe(true);
    expect(spies.clearShards).toHaveBeenCalledTimes(1);

    staleDef.resolve(new Uint8Array([1, 1]));
    expect(await pStale).toBe(false);
    expect(spies.loadShard).not.toHaveBeenCalledWith(
      'caltrain',
      expect.anything(),
    );

    // Next request reloads caltrain cleanly under epoch-2.
    loadEdgeBytesMock.mockResolvedValueOnce(new Uint8Array([2, 2]));
    expect(
      await loader.ensureWasmShardLoaded(
        new Request('https://waitgrade.org/reload'),
        evaluator,
        'caltrain',
      ),
    ).toBe(true);
    expect(spies.loadShard).toHaveBeenCalledWith(
      'caltrain',
      new Uint8Array([2, 2]),
    );
  });

  it('isolates concurrent regional transfer graph loads and handles mid-flight epoch reset', async () => {
    const loader = await importFreshLoader();
    const {evaluator, spies} = createMockEvaluator();
    const reqA = new Request('https://waitgrade.org/a');
    const reqB = new Request('https://waitgrade.org/b');
    const defA = createDeferred<Uint8Array | null>();
    const defB = createDeferred<Uint8Array | null>();

    loadEdgeBytesMock.mockImplementationOnce(() => defA.promise);
    loadEdgeBytesMock.mockImplementationOnce(() => defB.promise);

    const pA = loader.ensureWasmTransferGraphsLoaded(reqA, evaluator, [
      'bay-area',
    ]);
    const pB = loader.ensureWasmTransferGraphsLoaded(reqB, evaluator, [
      'bay-area',
    ]);

    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);
    });
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      1,
      reqA,
      'transfers/bay-area.capnp.bin',
    );
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      2,
      reqB,
      'transfers/bay-area.capnp.bin',
    );

    defA.resolve(null);
    defB.resolve(new Uint8Array([7, 7]));

    expect(await pA).toBe(false);
    expect(await pB).toBe(true);
    expect(spies.loadTransferGraphRegion).toHaveBeenCalledTimes(1);

    // Warm hit executes zero reads.
    expect(
      await loader.ensureWasmTransferGraphsLoaded(reqB, evaluator, [
        'bay-area',
      ]),
    ).toBe(true);
    expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);

    // Stale pre-reset region load is rejected after epoch bump.
    const staleDef = createDeferred<Uint8Array | null>();
    loadEdgeBytesMock.mockImplementationOnce(() => staleDef.promise);
    const pStale = loader.ensureWasmTransferGraphsLoaded(reqA, evaluator, [
      'socal',
    ]);
    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(3);
    });

    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 1, transferGraphSchemaVersion: 1},
      loadedAt: Date.now(),
      epoch: 'epoch-2',
    });
    loadEdgeBytesMock.mockResolvedValueOnce(new Uint8Array([8, 8]));
    expect(
      await loader.ensureWasmTransferGraphsLoaded(reqB, evaluator, ['nyc']),
    ).toBe(true);

    staleDef.resolve(new Uint8Array([5, 5]));
    expect(await pStale).toBe(false);
    expect(spies.loadTransferGraphRegion).not.toHaveBeenCalledWith(
      'socal',
      expect.anything(),
    );
  });

  it('isolates concurrent legacy transfer graph loads and rejects stale pre-reset bytes', async () => {
    const loader = await importFreshLoader();
    const {evaluator, spies} = createMockEvaluator();
    const reqA = new Request('https://waitgrade.org/a');
    const reqB = new Request('https://waitgrade.org/b');
    const defA = createDeferred<Uint8Array | null>();
    const defB = createDeferred<Uint8Array | null>();

    loadEdgeBytesMock.mockImplementationOnce(() => defA.promise);
    loadEdgeBytesMock.mockImplementationOnce(() => defB.promise);

    const pA = loader.ensureWasmTransferGraphLoaded(reqA, evaluator);
    const pB = loader.ensureWasmTransferGraphLoaded(reqB, evaluator);

    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);
    });
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      1,
      reqA,
      'transfers.capnp.bin',
    );
    expect(loadEdgeBytesMock).toHaveBeenNthCalledWith(
      2,
      reqB,
      'transfers.capnp.bin',
    );

    defA.resolve(new Uint8Array([1, 2, 3]));
    expect(await pA).toBe(true);
    defB.resolve(new Uint8Array([1, 2, 3]));
    expect(await pB).toBe(true);
    expect(spies.loadTransferGraph).toHaveBeenCalledTimes(1);

    // Warm hit executes zero reads.
    expect(await loader.ensureWasmTransferGraphLoaded(reqB, evaluator)).toBe(
      true,
    );
    expect(loadEdgeBytesMock).toHaveBeenCalledTimes(2);

    // Epoch change mid-flight blocks stale bytes.
    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 1, transferGraphSchemaVersion: 1},
      loadedAt: Date.now(),
      epoch: 'epoch-2',
    });
    const staleDef = createDeferred<Uint8Array | null>();
    loadEdgeBytesMock.mockImplementationOnce(() => staleDef.promise);
    const pStale = loader.ensureWasmTransferGraphLoaded(reqA, evaluator);
    await vi.waitFor(() => {
      expect(loadEdgeBytesMock).toHaveBeenCalledTimes(3);
    });

    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 1, transferGraphSchemaVersion: 1},
      loadedAt: Date.now(),
      epoch: 'epoch-3',
    });
    loadEdgeBytesMock.mockResolvedValueOnce(new Uint8Array([9]));
    expect(await loader.ensureWasmShardLoaded(reqB, evaluator, 'x')).toBe(true);

    staleDef.resolve(new Uint8Array([4, 5, 6]));
    expect(await pStale).toBe(false);
    expect(spies.loadTransferGraph).toHaveBeenCalledTimes(1);
  });
});
