/**
 * @fileoverview Vitest global setup that ensures the untracked WASM binary before the
 * suite runs, as `dev`, `build`, and `preview` do (#436).
 */
import {ensureWasmBinary} from '../scripts/ensure-wasm.js';

/**
 * Builds `src/core/wasm/waitgrade_wasm.wasm` when it is missing or outdated; with
 * `WAITGRADE_SKIP_ENSURE_WASM=1`, only checks that it exists.
 */
export function setup(): void {
  ensureWasmBinary();
}
