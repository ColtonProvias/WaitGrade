/**
 * @fileoverview Tests that WasmShardEvaluator records WebAssembly traps (#489).
 */

import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {WasmShardEvaluator} from './wasm-evaluator.js';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');

const EXPORTED_FUNCTIONS = [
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
  'evaluate_line_report',
  'load_transfer_graph',
  'has_transfer_graph',
  'load_transfer_graph_region',
  'has_transfer_graph_region',
  'set_shard_cache_max_bytes',
  'shard_cache_bytes',
  'shard_cache_len',
  'evaluate_multihop_trip',
  'supported_shard_schema_version',
  'supported_transfer_graph_schema_version',
];

function name(text: string): number[] {
  return [text.length, ...new TextEncoder().encode(text)];
}

function section(id: number, body: number[]): number[] {
  return [id, body.length, ...body];
}

/**
 * A WebAssembly module that exports `memory` and every function the evaluator
 * requires, each bound to one function whose body is `unreachable`, so calling
 * any of them traps the way a Rust panic does in the WASM build.
 */
function unreachableModuleBytes(): Uint8Array<ArrayBuffer> {
  const exportsBody = [
    EXPORTED_FUNCTIONS.length + 1,
    ...name('memory'),
    0x02,
    0x00,
    ...EXPORTED_FUNCTIONS.flatMap((fn) => [...name(fn), 0x00, 0x00]),
  ];
  return new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(0x01, [0x01, 0x60, 0x00, 0x00]), // one type: () -> ()
    ...section(0x03, [0x01, 0x00]), // one function of that type
    ...section(0x05, [0x01, 0x00, 0x01]), // one memory, one page
    // The export section can exceed 127 bytes, so encode its size as LEB128.
    0x07,
    ...leb128(exportsBody.length),
    ...exportsBody,
    ...section(0x0a, [0x01, 0x03, 0x00, 0x00, 0x0b]), // body: unreachable
  ]);
}

function leb128(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    const low = rest & 0x7f;
    rest >>>= 7;
    out.push(rest === 0 ? low : low | 0x80);
  } while (rest !== 0);
  return out;
}

describe('WasmShardEvaluator trap recording', () => {
  it('records a trap with its export and memory size', async () => {
    const evaluator = await WasmShardEvaluator.fromBytes(
      unreachableModuleBytes(),
    );

    expect(() => evaluator.hasShard('feed')).toThrow(WebAssembly.RuntimeError);

    expect(evaluator.trap?.error).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(evaluator.trap?.error.message).toMatch(/unreachable/);
    // Every call first allocates its input, so alloc is the export that traps.
    expect(evaluator.trap?.exportName).toBe('alloc');
    // The module has one 64 KiB page of memory.
    expect(evaluator.trap?.memoryBytes).toBe(65536);
  });

  it('reports no trap before any call traps', async () => {
    const evaluator = await WasmShardEvaluator.fromBytes(
      unreachableModuleBytes(),
    );

    expect(evaluator.trap).toBeNull();
  });

  it('does not treat an error result from the WASM build as a trap', async () => {
    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(readFileSync(WASM_PATH)),
    );

    expect(() =>
      evaluator.evaluateTrip({
        originSlug: 'origin',
        originName: 'Origin',
        destSlug: 'dest',
        destName: 'Dest',
        shardEntries: [
          {feedId: 'missing', origStopIds: ['a'], destStopIds: ['b']},
        ],
      }),
    ).toThrow('missing shard in WASM cache');

    expect(evaluator.trap).toBeNull();
  });
});
