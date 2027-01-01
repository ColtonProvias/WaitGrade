/**
 * Checks that the WASM engine and the Worker bundle stay within size budgets.
 * Run after `npm run build`. Only executable files are counted (`.mjs`, `.js`,
 * `.wasm`); source maps are not uploaded as Worker code. The Worker total is
 * measured gzipped, because Cloudflare's script size limit applies to the
 * compressed upload.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import zlib from 'node:zlib';

/** Worker bundle produced by `npm run build`. */
export const WORKER_BUNDLE_DIR = '.cloudflare/output/v1/workers/default/bundle';

/** WASM engine as built by `npm run build:wasm` (CI rebuilds it fresh). */
export const WASM_PATH = 'src/core/wasm/waitgrade_wasm.wasm';

/** Budgets in bytes, set from measured sizes plus headroom. */
export interface SizeBudgets {
  readonly wasmBytes: number;
  readonly workerGzipBytes: number;
}

/**
 * Measured in December 2026: WASM 707,999 bytes (after adding
 * `evaluate_line_report`). Measured in January 2027: live Worker code
 * 800,949 bytes gzipped across 7,844 static assets after coverage expansion.
 * Removing `/data/v1/*` filenames from Astro's `manifest.assets` is tracked
 * in #564.
 */
export const BUDGETS: SizeBudgets = {
  wasmBytes: 760_000,
  workerGzipBytes: 950_000,
};

/** Measured sizes compared against {@link SizeBudgets}. */
export interface MeasuredSizes {
  readonly wasmBytes: number;
  readonly workerGzipBytes: number;
}

const CODE_EXTENSIONS = new Set(['.mjs', '.js', '.wasm']);

/** Lists executable files under `dir`, recursively, in a stable order. */
export function listCodeFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listCodeFiles(full));
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(full);
    }
  }
  return files.sort();
}

/** Returns the gzipped size of the files concatenated in order. */
export function gzippedSize(files: readonly string[]): number {
  const combined = Buffer.concat(files.map((f) => fs.readFileSync(f)));
  return zlib.gzipSync(combined, {level: 9}).length;
}

/** Returns an error message for each size over its budget. */
export function evaluateBudgets(
  sizes: MeasuredSizes,
  budgets: SizeBudgets = BUDGETS,
): string[] {
  const errors: string[] = [];
  if (sizes.wasmBytes > budgets.wasmBytes) {
    errors.push(
      `WASM is ${sizes.wasmBytes} bytes, over its ${budgets.wasmBytes}-byte budget.`,
    );
  }
  if (sizes.workerGzipBytes > budgets.workerGzipBytes) {
    errors.push(
      `Worker code is ${sizes.workerGzipBytes} bytes gzipped, over its ${budgets.workerGzipBytes}-byte budget.`,
    );
  }
  return errors;
}

function main(): void {
  const root = process.cwd();
  const bundleDir = path.join(root, WORKER_BUNDLE_DIR);
  if (!fs.existsSync(bundleDir)) {
    console.error(
      `ERROR: ${WORKER_BUNDLE_DIR} not found. Run npm run build first.`,
    );
    process.exitCode = 1;
    return;
  }
  const files = listCodeFiles(bundleDir);
  const sizes: MeasuredSizes = {
    wasmBytes: fs.statSync(path.join(root, WASM_PATH)).size,
    workerGzipBytes: gzippedSize(files),
  };
  const errors = evaluateBudgets(sizes);
  if (errors.length > 0) {
    errors.forEach((err) =>
      console.error(
        `ERROR: ${err} If the growth is expected, raise the budget in scripts/check-bundle-sizes.ts.`,
      ),
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `Bundle sizes OK: WASM ${sizes.wasmBytes} / ${BUDGETS.wasmBytes} bytes; Worker code ${sizes.workerGzipBytes} / ${BUDGETS.workerGzipBytes} bytes gzipped (${files.length} files).`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
