/**
 * Removes private compiled GTFS artifacts from the public Cloudflare Static
 * Assets directory after `astro build` so they are served exclusively via R2
 * inside the Worker runtime.
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Default Cloudflare Build Output v1 public Static Assets directory. */
export const DEFAULT_STATIC_ASSETS_DIR =
  '.cloudflare/output/v1/workers/default/assets';

/** Relative paths under `assets/` that must remain private in R2 only. */
export const PRIVATE_STATIC_ASSET_PATHS = [
  'data/v1/feeds',
  'data/v1/transfers',
  'data/v1/registry.capnp.bin',
  'data/v1/index.json',
] as const;

/** Result returned by {@link prunePrivateStaticAssets}. */
export interface PrunePrivateStaticAssetsResult {
  readonly assetsDir: string;
  readonly removed: readonly string[];
}

/**
 * Deletes every entry listed in {@link PRIVATE_STATIC_ASSET_PATHS} from
 * `assetsDir` and returns the relative paths that existed and were removed.
 */
export function prunePrivateStaticAssets(
  assetsDir: string = DEFAULT_STATIC_ASSETS_DIR,
): PrunePrivateStaticAssetsResult {
  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    throw new Error(`Static assets directory does not exist: ${assetsDir}`);
  }
  const removed: string[] = [];
  for (const relPath of PRIVATE_STATIC_ASSET_PATHS) {
    const target = path.join(assetsDir, relPath);
    if (fs.existsSync(target)) {
      fs.rmSync(target, {recursive: true, force: true});
      removed.push(relPath);
    }
  }
  return {assetsDir, removed};
}

function main(): void {
  const assetsDir = process.argv[2] ?? DEFAULT_STATIC_ASSETS_DIR;
  const {removed} = prunePrivateStaticAssets(assetsDir);
  console.log(
    `Pruned ${removed.length} private artifact path(s) from ${assetsDir}: ${removed.join(', ') || 'none'}`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  main();
}
