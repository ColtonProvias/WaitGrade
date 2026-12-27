/**
 * Pulls baseline SHA-256 verified snapshot artifacts before builds or refreshes.
 * Prefers R2 when Cloudflare credentials are present, falls back to HTTP
 * snapshot mirrors, and seeds `registry.capnp.bin` from the pinned fixture
 * archive when bootstrapping an empty directory.
 */

import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {resolveR2S3Config} from './publish-r2-s3.js';

/** Default directory holding compiled public snapshot assets. */
export const DEFAULT_SNAPSHOT_DIR = 'public/data/v1';

/** Path to the pinned fixture archive used for initial bootstrapping. */
export const DEFAULT_FIXTURE_TARBALL = 'tests/fixtures/ci-snapshots.tar.gz';

/** Parsed CLI flags for pulling baseline snapshots. */
export interface PullBaselineArgs {
  readonly dataUrl?: string;
  readonly requireS3?: boolean;
}

/** Command execution signature used by {@link pullBaselineSnapshots}. */
export type ExecCommandFn = (cmd: string, args: readonly string[]) => number;

/** Injectable dependencies and options for {@link pullBaselineSnapshots}. */
export interface PullBaselineSnapshotsOptions {
  readonly dataUrl?: string;
  readonly requireS3?: boolean;
  readonly snapshotDir?: string;
  readonly fixtureTarball?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly exec?: ExecCommandFn;
  readonly existsSync?: (targetPath: string) => boolean;
  readonly mkdirSync?: (targetPath: string) => void;
  readonly log?: (message: string) => void;
}

/** Outcome returned by {@link pullBaselineSnapshots}. */
export interface PullBaselineSnapshotsResult {
  readonly usedSource: string | undefined;
  readonly seededRegistryFromFixture: boolean;
}

function defaultExec(cmd: string, args: readonly string[]): number {
  const res = spawnSync(cmd, [...args], {stdio: 'inherit'});
  return res.status ?? 1;
}

/** Parses `--data-url` and `--require-s3` CLI flags. */
export function parsePullArgs(argv: readonly string[]): PullBaselineArgs {
  let dataUrl: string | undefined;
  let requireS3 = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--data-url' && i + 1 < argv.length) {
      dataUrl = argv[i + 1];
      i++;
    } else if (arg.startsWith('--data-url=')) {
      dataUrl = arg.slice('--data-url='.length);
    } else if (arg === '--require-s3') {
      requireS3 = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return requireS3 ? {dataUrl, requireS3} : {dataUrl};
}

/**
 * Returns `true` when either R2 S3 credentials (`CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
 * `R2_SECRET_ACCESS_KEY`) or Wrangler API credentials (`CLOUDFLARE_API_TOKEN`,
 * `CLOUDFLARE_ACCOUNT_ID`) are configured.
 */
export function hasR2PullCredentials(env: NodeJS.ProcessEnv): boolean {
  if (resolveR2S3Config(env).config !== null) {
    return true;
  }
  return (
    Boolean(env.CLOUDFLARE_API_TOKEN?.trim()) &&
    Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim())
  );
}

/** Builds ordered `npm run pull:data` attempts matching CI and refresh flows. */
export function buildPullAttempts(
  dataUrl: string | undefined,
  useR2: boolean,
  requireS3 = false,
): Array<{readonly label: string; readonly args: readonly string[]}> {
  const attempts: Array<{
    readonly label: string;
    readonly args: readonly string[];
  }> = [];

  if (useR2) {
    attempts.push({
      label: 'r2',
      args: requireS3
        ? ['run', 'pull:data', '--', '--r2', '--require-s3']
        : ['run', 'pull:data', '--', '--r2'],
    });
  }

  if (dataUrl !== undefined && dataUrl.length > 0) {
    attempts.push({
      label: dataUrl,
      args: ['run', 'pull:data', '--', '--url', dataUrl],
    });
  } else {
    attempts.push({
      label: 'default',
      args: ['run', 'pull:data'],
    });
  }

  return attempts;
}

/**
 * Runs ordered snapshot pull attempts and seeds `registry.capnp.bin` from the
 * pinned fixture tarball if it is still absent afterwards.
 */
export function pullBaselineSnapshots(
  opts: PullBaselineSnapshotsOptions = {},
): PullBaselineSnapshotsResult {
  const env = opts.env ?? process.env;
  const requireS3 = opts.requireS3 ?? false;
  if (requireS3) {
    const {config, missing} = resolveR2S3Config(env);
    if (!config) {
      throw new Error(
        `--require-s3 specified but missing R2 S3 environment variable(s): ${missing.join(', ')}`,
      );
    }
  }

  const exec = opts.exec ?? defaultExec;
  const existsSync = opts.existsSync ?? fs.existsSync;
  const mkdirSync =
    opts.mkdirSync ??
    ((targetPath: string) => fs.mkdirSync(targetPath, {recursive: true}));
  const log = opts.log ?? console.log;

  const snapshotDir = opts.snapshotDir ?? DEFAULT_SNAPSHOT_DIR;
  const fixtureTarball = opts.fixtureTarball ?? DEFAULT_FIXTURE_TARBALL;

  const attempts = buildPullAttempts(
    opts.dataUrl,
    hasR2PullCredentials(env),
    requireS3,
  );

  let usedSource: string | undefined;
  for (const attempt of attempts) {
    if (exec('npm', attempt.args) === 0) {
      usedSource = attempt.label;
      break;
    }
  }

  const registryPath = path.join(snapshotDir, 'registry.capnp.bin');
  let seededRegistryFromFixture = false;
  if (!existsSync(registryPath)) {
    log(
      `Bootstrapping initial ${registryPath} from pinned fixture seed (${fixtureTarball}).`,
    );
    mkdirSync(snapshotDir);
    const status = exec('tar', [
      '-xzf',
      fixtureTarball,
      '-C',
      snapshotDir,
      'registry.capnp.bin',
    ]);
    if (status !== 0) {
      throw new Error(
        `Failed to extract registry.capnp.bin from ${fixtureTarball} (exit ${status}).`,
      );
    }
    seededRegistryFromFixture = true;
  }

  return {usedSource, seededRegistryFromFixture};
}

function main(): void {
  const parsed = parsePullArgs(process.argv.slice(2));
  pullBaselineSnapshots({
    dataUrl: parsed.dataUrl,
    requireS3: parsed.requireS3,
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
