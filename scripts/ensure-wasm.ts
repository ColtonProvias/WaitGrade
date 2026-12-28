/**
 * Ensures the untracked `src/core/wasm/waitgrade_wasm.wasm` binary exists and
 * is newer than its Rust, Cap'n Proto schema, and build inputs.
 */

import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DEFAULT_WASM_PATH} from './check-wasm-binary.js';
import {REPO_ROOT} from './lib/cli-utils.js';

const INPUT_DIRS = ['crates/waitgrade-core', 'crates/waitgrade-wasm'] as const;
const INPUT_FILES = [
  'Cargo.toml',
  'Cargo.lock',
  'rust-toolchain.toml',
  'scripts/build-wasm.sh',
] as const;

function newestMtimeMsInDir(dirPath: string): number {
  if (!existsSync(dirPath)) {
    return 0;
  }
  let newest = 0;
  for (const entry of readdirSync(dirPath, {withFileTypes: true})) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, newestMtimeMsInDir(fullPath));
    } else if (entry.isFile()) {
      newest = Math.max(newest, statSync(fullPath).mtimeMs);
    }
  }
  return newest;
}

function newestCapnpSchemaMtimeMs(schemasDir: string): number {
  if (!existsSync(schemasDir)) {
    return 0;
  }
  let newest = 0;
  for (const entry of readdirSync(schemasDir, {withFileTypes: true})) {
    if (entry.isFile() && entry.name.endsWith('.capnp')) {
      newest = Math.max(newest, statSync(join(schemasDir, entry.name)).mtimeMs);
    }
  }
  return newest;
}

function newestWasmInputMtimeMs(repoRoot: string): number {
  let newest = newestCapnpSchemaMtimeMs(join(repoRoot, 'schemas'));
  for (const relDir of INPUT_DIRS) {
    newest = Math.max(newest, newestMtimeMsInDir(join(repoRoot, relDir)));
  }
  for (const relFile of INPUT_FILES) {
    const fullPath = join(repoRoot, relFile);
    if (existsSync(fullPath)) {
      newest = Math.max(newest, statSync(fullPath).mtimeMs);
    }
  }
  return newest;
}

/**
 * Ensures `src/core/wasm/waitgrade_wasm.wasm` is present and up to date.
 *
 * When `WAITGRADE_SKIP_ENSURE_WASM=1`, verifies the binary exists without
 * rebuilding. Otherwise runs `./scripts/build-wasm.sh` when the binary is
 * missing or older than any Rust, schema, or toolchain input.
 */
export function ensureWasmBinary(repoRoot: string = REPO_ROOT): void {
  const wasmPath = join(repoRoot, DEFAULT_WASM_PATH);
  const wasmExists = existsSync(wasmPath);

  if (process.env.WAITGRADE_SKIP_ENSURE_WASM === '1') {
    if (!wasmExists) {
      throw new Error(
        `WAITGRADE_SKIP_ENSURE_WASM=1 is set, but ${DEFAULT_WASM_PATH} is missing. Run \`npm run build:wasm\` or download the waitgrade-wasm artifact first.`,
      );
    }
    return;
  }

  const shouldBuild =
    !wasmExists ||
    statSync(wasmPath).mtimeMs < newestWasmInputMtimeMs(repoRoot);

  if (!shouldBuild) {
    return;
  }

  const reason = wasmExists ? 'outdated' : 'missing';
  console.log(
    `[ensure-wasm] ${DEFAULT_WASM_PATH} is ${reason}; running scripts/build-wasm.sh...`,
  );
  execFileSync(join(repoRoot, 'scripts', 'build-wasm.sh'), [], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  ensureWasmBinary();
}
