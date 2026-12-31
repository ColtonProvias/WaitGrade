/**
 * Generates deterministic synthetic GTFS feeds and compiles offline PR fixtures
 * via a prebuilt `gtfs-compiler` binary (never invokes `cargo build`).
 *
 * Full mode populates `public/data/v1/`, `.cache/synthetic-gtfs/exported-config.json`,
 * and `.cache/synthetic-fixtures/syn-rail.schedule.capnp.bin`.
 * `--shard-only` writes only `.cache/synthetic-fixtures/syn-rail.schedule.capnp.bin`
 * without touching `public/data/v1/`.
 */

import {execFileSync} from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {ensureBaselineChangelog} from './changelog-diff.js';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  resolveCompilerBinary,
  takeArg,
} from './lib/cli-utils.js';
import {
  SYNTHETIC_TARGET_DATE,
  buildSyntheticExportedConfig,
  buildSyntheticFeedFiles,
  buildZipArchive,
} from './synthetic-gtfs-data.js';

/** Default directory holding generated synthetic GTFS zips and config JSON. */
export const DEFAULT_SYNTHETIC_CACHE_DIR = join(
  REPO_ROOT,
  '.cache',
  'synthetic-gtfs',
);

/** Default path to the synthetic rail schedule shard used by unit tests. */
export const DEFAULT_SYNTHETIC_SHARD_PATH = join(
  REPO_ROOT,
  '.cache',
  'synthetic-fixtures',
  'syn-rail.schedule.capnp.bin',
);

/** Default path to the generated synthetic `exported-config.json`. */
export const DEFAULT_SYNTHETIC_CONFIG_PATH = join(
  DEFAULT_SYNTHETIC_CACHE_DIR,
  'exported-config.json',
);

/** Options for {@link buildSyntheticFixtures}. */
export interface BuildSyntheticFixturesOptions {
  /** Destination directory for full `data/v1` output (ignored when `shardOnly`). */
  readonly outDir?: string;
  /** Destination file path for `syn-rail.schedule.capnp.bin`. */
  readonly shardOutPath?: string;
  /** Working cache directory for synthetic GTFS zips and `exported-config.json`. */
  readonly cacheDir?: string;
  /** Target service date (`YYYY-MM-DD`). */
  readonly targetDate?: string;
  /** When true, emit only the `syn-rail` shard without modifying `public/data/v1/`. */
  readonly shardOnly?: boolean;
  /** Optional compiler binary path override (defaults to prebuilt lookup). */
  readonly compilerBin?: string;
  /** Optional command runner override for unit testing. */
  readonly runCompiler?: (bin: string, args: readonly string[]) => void;
}

/** Summary returned by {@link buildSyntheticFixtures}. */
export interface BuildSyntheticFixturesResult {
  readonly configPath: string;
  readonly feedsDir: string;
  readonly shardOutPath: string;
  readonly outDir: string | null;
  readonly shardOnly: boolean;
}

/**
 * Resolves a prebuilt `gtfs-compiler` binary via {@link resolveCompilerBinary}
 * and fails loudly instead of invoking `cargo build`.
 */
export function resolvePrebuiltCompilerBinary(
  env: Record<string, string | undefined> = process.env,
  exists?: (filePath: string) => boolean,
): string {
  return resolveCompilerBinary(false, {
    env: {...env, CI: '1'},
    exists,
    build: () => {
      throw new Error(
        'Prebuilt gtfs-compiler binary not found. Set WAITGRADE_GTFS_COMPILER or build target/release-cli/gtfs-compiler before running build:fixtures.',
      );
    },
  });
}

/** Writes synthetic GTFS zip archives, `places.tsv`, `admin-boundaries.json`, and `exported-config.json` into `cacheDir`. */
export function writeSyntheticInputs(
  cacheDir: string,
  targetDate = SYNTHETIC_TARGET_DATE,
): {
  configPath: string;
  feedsDir: string;
  placesPath: string;
  boundariesPath: string;
} {
  const feedsDir = join(cacheDir, 'feeds');
  mkdirSync(feedsDir, {recursive: true});

  const feedFiles = buildSyntheticFeedFiles();
  for (const [feedId, files] of Object.entries(feedFiles)) {
    writeFileSync(join(feedsDir, `${feedId}.zip`), buildZipArchive(files));
  }

  const configPath = join(cacheDir, 'exported-config.json');
  const config = buildSyntheticExportedConfig(targetDate);
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  const placesPath = join(cacheDir, 'places.tsv');
  const placesTsv = [
    'kind\tkey\tlabel\tregion\tlat\tlon\taliases\tpopulation',
    'city\talpha-city-xx\tAlpha City, XX\tsyn-region\t37.78\t-122.41\talpha-city\t500000',
    'city\tbeta-town-xx\tBeta Town, XX\tsyn-region\t37.74\t-122.43\tbeta-town\t25000',
  ].join('\n');
  writeFileSync(placesPath, `${placesTsv}\n`, 'utf8');

  const boundariesPath = join(cacheDir, 'admin-boundaries.json');
  const boundaries = {
    version: 1,
    boundaries: [
      {
        wofId: 900001,
        label: 'Alpha City, XX',
        country: 'US',
        bbox: [37.76, -122.45, 37.82, -122.38],
        rings: [
          [
            [
              [-122.45, 37.76],
              [-122.38, 37.76],
              [-122.38, 37.82],
              [-122.45, 37.82],
              [-122.45, 37.76],
            ],
          ],
        ],
      },
      {
        wofId: 900002,
        label: 'Beta Town, XX',
        country: 'US',
        bbox: [37.71, -122.47, 37.76, -122.4],
        rings: [
          [
            [
              [-122.47, 37.71],
              [-122.4, 37.71],
              [-122.4, 37.76],
              [-122.47, 37.76],
              [-122.47, 37.71],
            ],
          ],
        ],
      },
    ],
  };
  writeFileSync(
    boundariesPath,
    `${JSON.stringify(boundaries, null, 2)}\n`,
    'utf8',
  );

  return {configPath, feedsDir, placesPath, boundariesPath};
}

/**
 * Builds synthetic GTFS fixtures using a prebuilt `gtfs-compiler`.
 * In `--shard-only` mode, writes only `syn-rail.schedule.capnp.bin` without
 * touching `public/data/v1/`.
 */
export function buildSyntheticFixtures(
  opts: BuildSyntheticFixturesOptions = {},
): BuildSyntheticFixturesResult {
  const shardOnly = opts.shardOnly ?? false;
  const cacheDir = resolve(opts.cacheDir ?? DEFAULT_SYNTHETIC_CACHE_DIR);
  const shardOutPath = resolve(
    opts.shardOutPath ?? DEFAULT_SYNTHETIC_SHARD_PATH,
  );
  const targetDate = opts.targetDate ?? SYNTHETIC_TARGET_DATE;
  const compilerBin = opts.compilerBin ?? resolvePrebuiltCompilerBinary();
  const runCompiler =
    opts.runCompiler ??
    ((bin: string, args: readonly string[]) => {
      execFileSync(bin, [...args], {cwd: REPO_ROOT, stdio: 'inherit'});
    });

  const {configPath, feedsDir, placesPath, boundariesPath} =
    writeSyntheticInputs(cacheDir, targetDate);

  const compileOutDir = shardOnly
    ? mkdtempSync(join(cacheDir, 'shard-tmp-'))
    : resolve(opts.outDir ?? DEFAULT_DATA_V1_DIR);

  try {
    if (!shardOnly) {
      rmSync(compileOutDir, {recursive: true, force: true});
    }
    mkdirSync(compileOutDir, {recursive: true});

    const args = [
      'compile',
      '--config',
      configPath,
      '--registry-bin',
      join(compileOutDir, 'registry.capnp.bin'),
      '--update-registry',
      '--feeds-dir',
      feedsDir,
      '--out',
      compileOutDir,
      '--places',
      placesPath,
      '--boundaries',
      boundariesPath,
      '--target-date',
      targetDate,
    ];
    runCompiler(compilerBin, args);

    const builtShard = join(
      compileOutDir,
      'feeds',
      'syn-rail.schedule.capnp.bin',
    );
    if (!existsSync(builtShard)) {
      throw new Error(`Expected compiled synthetic shard at ${builtShard}`);
    }
    mkdirSync(dirname(shardOutPath), {recursive: true});
    copyFileSync(builtShard, shardOutPath);

    if (!shardOnly) {
      ensureBaselineChangelog(compileOutDir);
    }

    return {
      configPath,
      feedsDir,
      shardOutPath,
      outDir: shardOnly ? null : compileOutDir,
      shardOnly,
    };
  } finally {
    if (shardOnly) {
      rmSync(compileOutDir, {recursive: true, force: true});
    }
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  const shardOnly = argv.includes('--shard-only');
  const outArg = takeArg(argv, '--out');
  const shardOutArg = takeArg(argv, '--shard-out');
  const cacheArg = takeArg(argv, '--cache-dir');
  const dateArg = takeArg(argv, '--target-date');

  const result = buildSyntheticFixtures({
    shardOnly,
    outDir: outArg ? resolve(outArg) : undefined,
    shardOutPath: shardOutArg ? resolve(shardOutArg) : undefined,
    cacheDir: cacheArg ? resolve(cacheArg) : undefined,
    targetDate: dateArg ?? undefined,
  });

  const scope = result.shardOnly
    ? `shard -> ${result.shardOutPath}`
    : `full -> ${result.outDir}, shard -> ${result.shardOutPath}`;
  console.log(`[build-fixtures] Built synthetic fixtures (${scope}).`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  try {
    main();
  } catch (err) {
    console.error('[build-fixtures] Failed:', err);
    process.exit(1);
  }
}
