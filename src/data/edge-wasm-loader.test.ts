/**
 * @fileoverview Tests that the edge loader replaces a WASM evaluator after it traps (#489).
 */

import {beforeEach, describe, expect, it, vi} from 'vitest';
import type * as wasmEvaluatorModule from '../core/wasm-evaluator.js';

interface Trap {
  error: Error;
  exportName: string;
  memoryBytes: number;
}

/** A stand-in evaluator whose trap the test sets, as a real one records it. */
function createTrappableEvaluator() {
  return {trap: null as Trap | null, clearShards: vi.fn()};
}

/** A trap like the ones a real evaluator records. */
function trapIn(exportName: string, memoryBytes: number): Trap {
  return {
    error: new WebAssembly.RuntimeError('unreachable'),
    exportName,
    memoryBytes,
  };
}

/** Imports a fresh loader whose evaluator factory returns `first`, then `second`. */
async function importLoaderCreating(first: object, second: object) {
  const fromModule = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  vi.resetModules();
  vi.doMock('cloudflare:workers', () => ({env: {}}));
  vi.doMock('../core/wasm/waitgrade_wasm.wasm', () => ({default: {}}));
  vi.doMock('./edge-storage.js', () => ({
    ISOLATE_TTL_MS: 5 * 60 * 1000,
    loadEdgeBytes: vi.fn(),
    loadEdgeMetaWithTime: vi.fn(),
  }));
  vi.doMock('../core/wasm-evaluator.js', async (importOriginal) => ({
    ...(await importOriginal<typeof wasmEvaluatorModule>()),
    WasmShardEvaluator: {fromModule},
  }));
  const loader = await import('./edge-wasm-loader.js');
  return {loader, fromModule};
}

describe('getWasmEvaluator', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('replaces an evaluator after it traps', async () => {
    const first = createTrappableEvaluator();
    const second = createTrappableEvaluator();
    const {loader} = await importLoaderCreating(first, second);
    await loader.getWasmEvaluator();
    first.trap = trapIn('has_shard', 120_000_000);

    const next = await loader.getWasmEvaluator();

    expect(next).toBe(second);
  });

  it('keeps an evaluator that has not trapped', async () => {
    const first = createTrappableEvaluator();
    const {loader, fromModule} = await importLoaderCreating(
      first,
      createTrappableEvaluator(),
    );
    await loader.getWasmEvaluator();

    const next = await loader.getWasmEvaluator();

    expect(next).toBe(first);
    expect(fromModule).toHaveBeenCalledTimes(1);
  });

  it('logs the trap when it replaces the evaluator', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = createTrappableEvaluator();
    const {loader} = await importLoaderCreating(
      first,
      createTrappableEvaluator(),
    );
    await loader.getWasmEvaluator();
    first.trap = trapIn('has_shard', 120_000_000);

    await loader.getWasmEvaluator();

    expect(errLog).toHaveBeenCalledWith(
      expect.stringContaining('"event":"wasm_trap_error"'),
    );
    expect(errLog).toHaveBeenCalledWith(
      expect.stringContaining('"error":"unreachable"'),
    );
    expect(errLog).toHaveBeenCalledWith(
      expect.stringContaining('"exportName":"has_shard"'),
    );
    expect(errLog).toHaveBeenCalledWith(
      expect.stringContaining('"memoryBytes":120000000'),
    );
  });

  it('does not call into the trapped evaluator', async () => {
    const first = createTrappableEvaluator();
    const {loader} = await importLoaderCreating(
      first,
      createTrappableEvaluator(),
    );
    await loader.getWasmEvaluator();
    first.trap = trapIn('has_shard', 120_000_000);

    await loader.getWasmEvaluator();

    expect(first.clearShards).not.toHaveBeenCalled();
  });
});
