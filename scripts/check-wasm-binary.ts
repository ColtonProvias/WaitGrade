/**
 * Validates that a freshly built `waitgrade_wasm.wasm` binary exists, meets
 * the minimum size floor, and begins with the WebAssembly magic header.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Default path to the compiled WASM engine binary. */
export const DEFAULT_WASM_PATH = 'src/core/wasm/waitgrade_wasm.wasm';

/** Minimum expected size of a valid `waitgrade_wasm.wasm` build in bytes. */
export const MIN_WASM_BYTES = 100_000;

/** WebAssembly binary magic header (`\0asm`) encoded as lowercase hex. */
export const WASM_MAGIC_HEX = '0061736d';

/** Validation result returned by {@link verifyWasmBinary}. */
export interface WasmCheckResult {
  readonly bytes: number;
}

/**
 * Verifies that `filePath` exists, is at least {@link MIN_WASM_BYTES} bytes,
 * and starts with the WebAssembly magic header {@link WASM_MAGIC_HEX}.
 */
export function verifyWasmBinary(filePath: string): WasmCheckResult {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Invalid waitgrade_wasm.wasm binary: missing ${filePath}`);
  }
  const wasm = fs.readFileSync(filePath);
  if (
    wasm.length < MIN_WASM_BYTES ||
    wasm.subarray(0, 4).toString('hex') !== WASM_MAGIC_HEX
  ) {
    throw new Error('Invalid waitgrade_wasm.wasm binary');
  }
  return {bytes: wasm.length};
}

function parseWasmPathArg(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--path') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing file path after --path');
      }
      return value;
    }
    if (arg !== undefined && arg.startsWith('--path=')) {
      const value = arg.slice('--path='.length);
      if (!value) {
        throw new Error('Missing file path after --path=');
      }
      return value;
    }
  }
  return DEFAULT_WASM_PATH;
}

function main(): void {
  const filePath = parseWasmPathArg(process.argv.slice(2));
  const {bytes} = verifyWasmBinary(filePath);
  console.log(`Built fresh waitgrade_wasm.wasm (${bytes} bytes).`);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
