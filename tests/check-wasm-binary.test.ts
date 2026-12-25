import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  MIN_WASM_BYTES,
  WASM_MAGIC_HEX,
  verifyWasmBinary,
} from '../scripts/check-wasm-binary.js';

const tempDirs: string[] = [];

function makeTempWasm(contents: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasm-check-'));
  tempDirs.push(dir);
  const filePath = path.join(dir, 'waitgrade_wasm.wasm');
  fs.writeFileSync(filePath, contents);
  return filePath;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('verifyWasmBinary', () => {
  it('accepts a file with WASM magic header at or above the minimum size', () => {
    const buf = Buffer.alloc(MIN_WASM_BYTES);
    Buffer.from(WASM_MAGIC_HEX, 'hex').copy(buf, 0);
    const filePath = makeTempWasm(buf);
    expect(verifyWasmBinary(filePath)).toEqual({bytes: MIN_WASM_BYTES});
  });

  it('rejects a missing file', () => {
    expect(() =>
      verifyWasmBinary(path.join(os.tmpdir(), 'does-not-exist-wasm.wasm')),
    ).toThrow(/Invalid waitgrade_wasm\.wasm binary/);
  });

  it('rejects a binary smaller than MIN_WASM_BYTES', () => {
    const buf = Buffer.alloc(MIN_WASM_BYTES - 1);
    Buffer.from(WASM_MAGIC_HEX, 'hex').copy(buf, 0);
    const filePath = makeTempWasm(buf);
    expect(() => verifyWasmBinary(filePath)).toThrow(
      'Invalid waitgrade_wasm.wasm binary',
    );
  });

  it('rejects a binary with an invalid magic header', () => {
    const buf = Buffer.alloc(MIN_WASM_BYTES);
    buf.writeUInt32BE(0xdeadbeef, 0);
    const filePath = makeTempWasm(buf);
    expect(() => verifyWasmBinary(filePath)).toThrow(
      'Invalid waitgrade_wasm.wasm binary',
    );
  });
});
