/**
 * Projects `src/core/region-meta.json` from `cue export ./config -e exportedConfig`.
 * Pass `--check` to verify the checked-in file matches CUE without writing.
 */

import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import type {RegionMetaConfig} from '../src/core/config-types.js';
import {loadExportedConfig} from './load-config.js';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const DEFAULT_OUTPUT_PATH = path.join(REPO_ROOT, 'src/core/region-meta.json');

/** Serializes `regionMeta` deterministically ordered by `order`, then region key. */
export function formatRegionMeta(
  regionMeta: Readonly<Record<string, RegionMetaConfig>>,
): string {
  const ordered = Object.fromEntries(
    Object.entries(regionMeta).sort(
      ([idA, metaA], [idB, metaB]) =>
        metaA.order - metaB.order || idA.localeCompare(idB),
    ),
  );
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** Options accepted by {@link syncRegionMeta}. */
export interface SyncRegionMetaOptions {
  readonly repoRoot?: string;
  readonly outputPath?: string;
  readonly check?: boolean;
}

/** Projects or verifies `src/core/region-meta.json` against exported CUE config. */
export function syncRegionMeta(options: SyncRegionMetaOptions = {}): {
  readonly inSync: boolean;
  readonly outputPath: string;
} {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const outputPath = options.outputPath ?? DEFAULT_OUTPUT_PATH;
  const check = options.check ?? false;

  const config = loadExportedConfig(repoRoot);
  const expected = formatRegionMeta(config.regionMeta);

  let current = '';
  try {
    current = readFileSync(outputPath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  if (current === expected) {
    return {inSync: true, outputPath};
  }
  if (!check) {
    writeFileSync(outputPath, expected, 'utf-8');
  }
  return {inSync: false, outputPath};
}

function parseCliArgs(argv: readonly string[]): {readonly check: boolean} {
  let check = false;
  for (const arg of argv) {
    if (arg === '--check') {
      check = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return {check};
}

function main(): void {
  const {check} = parseCliArgs(process.argv.slice(2));
  const {inSync, outputPath} = syncRegionMeta({check});
  const relPath = path.relative(REPO_ROOT, outputPath);
  if (check && !inSync) {
    console.error(
      `${relPath} is out of sync with config/config.cue; run npx tsx scripts/sync-region-meta.ts`,
    );
    process.exitCode = 1;
    return;
  }
  if (check) {
    console.log(`${relPath} is up to date.`);
  } else if (inSync) {
    console.log(`${relPath} already up to date.`);
  } else {
    console.log(`Updated ${relPath} from exported CUE config.`);
  }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main();
}
