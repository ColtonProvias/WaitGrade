/**
 * @fileoverview Tests that Vitest ensures the WASM binary before the suite runs (#436).
 */

import {describe, expect, it, vi} from 'vitest';
import {ensureWasmBinary} from '../scripts/ensure-wasm.js';
import config from '../vitest.config.js';
import {setup} from './ensure-wasm-global-setup.js';

vi.mock('../scripts/ensure-wasm.js', () => ({ensureWasmBinary: vi.fn()}));

describe('ensure-wasm global setup', () => {
  it('is registered as a Vitest global setup', () => {
    expect(config.test?.globalSetup).toContain(
      'testing/ensure-wasm-global-setup.ts',
    );
  });

  it('ensures the WASM binary', () => {
    setup();

    expect(ensureWasmBinary).toHaveBeenCalledOnce();
  });
});
