import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {ensureBaselineChangelog} from './changelog-diff.js';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  resolveCompilerBinary,
  takeArg,
} from './lib/cli-utils.js';
import {loadExportedConfig} from './load-config.js';

function main(): void {
  const argv = process.argv.slice(2);
  const fromShards = argv.includes('--from-shards');
  const autoDate = argv.includes('--auto-date');
  const rebuildCompiler = argv.includes('--rebuild-compiler');

  const outArg = takeArg(argv, '--out');
  const outRoot = outArg ? resolve(outArg) : DEFAULT_DATA_V1_DIR;

  const feedsDirArg = takeArg(argv, '--feeds-dir');
  const feedsDir = resolve(
    feedsDirArg ??
      process.env.WAITGRADE_FEEDS_DIR ??
      join(REPO_ROOT, '.cache', 'feeds'),
  );

  const explicitCfg = process.env.WAITGRADE_CONFIG_JSON?.trim();
  const configPath = explicitCfg
    ? resolve(explicitCfg)
    : join(REPO_ROOT, 'target', 'exported-config.json');

  if (!explicitCfg) {
    mkdirSync(join(REPO_ROOT, 'target'), {recursive: true});
    const cfg = loadExportedConfig(REPO_ROOT);
    writeFileSync(configPath, `${JSON.stringify(cfg)}\n`, 'utf-8');
  }

  const compilerBin = resolveCompilerBinary(rebuildCompiler);
  const compilerArgs: string[] = ['compile', '--config', configPath];

  const registryBinArg = takeArg(argv, '--registry-bin');
  const registryBinPath = registryBinArg
    ? resolve(registryBinArg)
    : join(outRoot, 'registry.capnp.bin');
  compilerArgs.push('--registry-bin', registryBinPath);
  if (argv.includes('--update-registry')) {
    compilerArgs.push('--update-registry');
  }

  if (fromShards) {
    compilerArgs.push('--from-shards', join(outRoot, 'feeds'));
  } else {
    compilerArgs.push('--feeds-dir', feedsDir);
  }
  compilerArgs.push('--out', outRoot);

  const geoCacheDir = join(REPO_ROOT, '.cache', 'geo');
  const placesPath = join(geoCacheDir, 'places.tsv');
  if (existsSync(placesPath)) {
    compilerArgs.push('--places', placesPath);
  }
  const boundariesPath = join(geoCacheDir, 'admin-boundaries.json');
  if (existsSync(boundariesPath)) {
    compilerArgs.push('--boundaries', boundariesPath);
  }

  const cliTargetDate = takeArg(argv, '--target-date')?.trim();
  const envTargetDate = process.env.WAITGRADE_TARGET_DATE?.trim();
  if (autoDate || envTargetDate === 'auto') {
    compilerArgs.push('--auto-date');
  } else if (cliTargetDate) {
    compilerArgs.push('--target-date', cliTargetDate);
  } else if (envTargetDate) {
    compilerArgs.push('--target-date', envTargetDate);
  }

  execFileSync(compilerBin, compilerArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  ensureBaselineChangelog(outRoot);
}

main();
