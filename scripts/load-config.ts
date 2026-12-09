import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import type {LoadedDataConfig} from '../src/core/config-types.js';

/**
 * Locates the CUE CLI binary, preferring `~/.local/bin/cue` when present before
 * falling back to `cue` on `PATH`. Does not execute the binary to verify availability.
 */
export function resolveCueBinary(): string {
  const localBin = join(homedir(), '.local', 'bin', 'cue');
  if (existsSync(localBin)) {
    return localBin;
  }
  return 'cue';
}

/**
 * Loads the validated WaitGrade data pipeline configuration as JSON.
 * Reads `explicitConfigJsonPath` or `WAITGRADE_CONFIG_JSON` when set, otherwise evaluates
 * `cue export ./config -e exportedConfig --out json` synchronously under `repoRoot`.
 */
export function loadExportedConfig(
  repoRoot: string,
  explicitConfigJsonPath?: string,
): LoadedDataConfig {
  const fromEnv = process.env.WAITGRADE_CONFIG_JSON?.trim();
  const jsonPath = explicitConfigJsonPath ?? (fromEnv || undefined);
  if (jsonPath) {
    return JSON.parse(readFileSync(jsonPath, 'utf-8')) as LoadedDataConfig;
  }

  const cueBin = resolveCueBinary();
  const stdout = execFileSync(
    cueBin,
    ['export', './config', '-e', 'exportedConfig', '--out', 'json'],
    {
      cwd: repoRoot,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return JSON.parse(stdout) as LoadedDataConfig;
}
