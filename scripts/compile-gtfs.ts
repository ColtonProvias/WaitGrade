import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {loadExportedConfig} from './load-config.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function takeArg(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}

function resolveCompilerBinary(rebuildCompiler: boolean): string {
  const explicit = process.env.WAITGRADE_GTFS_COMPILER?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    if (!existsSync(resolved)) {
      throw new Error(`WAITGRADE_GTFS_COMPILER does not exist at ${resolved}`);
    }
    return resolved;
  }

  const releaseBin = join(REPO_ROOT, 'target', 'release', 'gtfs-compiler');
  if (!existsSync(releaseBin) || rebuildCompiler || !process.env.CI) {
    execFileSync('cargo', ['build', '--release', '-p', 'gtfs-compiler'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }
  if (!existsSync(releaseBin)) {
    throw new Error(`Expected compiler binary at ${releaseBin}`);
  }
  return releaseBin;
}

function main(): void {
  const argv = process.argv.slice(2);
  const fromShards = argv.includes('--from-shards');
  const autoDate = argv.includes('--auto-date');
  const noJsonShards = argv.includes('--no-json-shards');
  const rebuildCompiler = argv.includes('--rebuild-compiler');

  const outArg = takeArg(argv, '--out');
  const outRoot = outArg
    ? resolve(outArg)
    : join(REPO_ROOT, 'public', 'data', 'v1');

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

  if (fromShards) {
    compilerArgs.push('--from-shards', join(outRoot, 'feeds'));
  } else {
    compilerArgs.push('--feeds-dir', feedsDir);
  }
  compilerArgs.push('--out', outRoot);

  const cliTargetDate = takeArg(argv, '--target-date')?.trim();
  const envTargetDate = process.env.WAITGRADE_TARGET_DATE?.trim();
  if (autoDate || envTargetDate === 'auto') {
    compilerArgs.push('--auto-date');
  } else if (cliTargetDate) {
    compilerArgs.push('--target-date', cliTargetDate);
  } else if (envTargetDate) {
    compilerArgs.push('--target-date', envTargetDate);
  }

  if (!noJsonShards) {
    compilerArgs.push('--emit-json-shards');
  }

  execFileSync(compilerBin, compilerArgs, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
}

main();
