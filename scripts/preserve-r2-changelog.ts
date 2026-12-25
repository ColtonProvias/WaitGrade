/**
 * Preserves the live `v1/changelog.json` stored in Cloudflare R2 when it is
 * newer than (or populated relative to) the local snapshot baseline, then
 * refreshes the local R2 manifest dry-run before build and deploy.
 */

import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Default R2 object path for the live changelog. */
export const R2_CHANGELOG_OBJECT = 'waitgrade-snapshots/v1/changelog.json';

/** Default local changelog path under `public/data/v1`. */
export const DEFAULT_LOCAL_CHANGELOG_PATH = 'public/data/v1/changelog.json';

/** Minimal shape required to compare changelog snapshots. */
export interface ChangelogSummary {
  readonly schemaVersion: number;
  readonly days: readonly unknown[];
  readonly lastCheckedAt: string;
}

/** Command execution result used by {@link preserveR2Changelog}. */
export interface ExecOutputResult {
  readonly status: number;
  readonly stdout: string;
}

/** Command runner signature for fetching R2 objects and running dry-runs. */
export type ExecWithOutputFn = (
  cmd: string,
  args: readonly string[],
) => ExecOutputResult;

/** Injectable options for {@link preserveR2Changelog}. */
export interface PreserveR2ChangelogOptions {
  readonly localPath?: string;
  readonly r2Object?: string;
  readonly exec?: ExecWithOutputFn;
  readonly log?: (message: string) => void;
}

/** Outcome of {@link preserveR2Changelog}. */
export interface PreserveR2ChangelogResult {
  readonly preserved: boolean;
  readonly reason:
    'preserved' | 'r2-unavailable' | 'r2-invalid' | 'local-newer';
  readonly lastCheckedAt?: string;
}

function isValidChangelog(value: unknown): value is ChangelogSummary {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.schemaVersion === 1 &&
    Array.isArray(record.days) &&
    typeof record.lastCheckedAt === 'string'
  );
}

/**
 * Returns true when the R2 changelog payload should replace the local file.
 * Preserves R2 when its timestamp is at least as recent as local, or when R2
 * contains entries and the local snapshot has none.
 */
export function shouldPreserveR2Changelog(
  r2: unknown,
  local: unknown,
): boolean {
  if (!isValidChangelog(r2)) {
    return false;
  }
  if (typeof local !== 'object' || local === null) {
    return true;
  }
  const localRecord = local as Record<string, unknown>;
  const localLastCheckedAt =
    typeof localRecord.lastCheckedAt === 'string'
      ? localRecord.lastCheckedAt
      : '';
  const localDays = Array.isArray(localRecord.days) ? localRecord.days : [];
  return (
    r2.lastCheckedAt >= localLastCheckedAt ||
    (r2.days.length > 0 && localDays.length === 0)
  );
}

function defaultExec(cmd: string, args: readonly string[]): ExecOutputResult {
  const result = spawnSync(cmd, [...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: result.status ?? 1,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
  };
}

function readLocalChangelog(localPath: string): unknown {
  if (!fs.existsSync(localPath)) {
    return undefined;
  }
  try {
    return JSON.parse(fs.readFileSync(localPath, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Downloads the live R2 changelog to a temporary file, copies it over the
 * local baseline when newer, and runs `npm run publish:r2 -- --dry-run`.
 * Always cleans up the temporary file and fails gracefully when R2 is absent
 * or returns invalid JSON.
 */
export function preserveR2Changelog(
  opts: PreserveR2ChangelogOptions = {},
): PreserveR2ChangelogResult {
  const localPath = opts.localPath ?? DEFAULT_LOCAL_CHANGELOG_PATH;
  const r2Object = opts.r2Object ?? R2_CHANGELOG_OBJECT;
  const exec = opts.exec ?? defaultExec;
  const log = opts.log ?? console.log;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-changelog-'));
  const tempFile = path.join(tempDir, 'changelog.json');

  try {
    const fetchResult = exec('npx', [
      'wrangler',
      'r2',
      'object',
      'get',
      r2Object,
      '--remote',
      '--pipe',
    ]);
    if (fetchResult.status !== 0 || fetchResult.stdout.trim().length === 0) {
      log('No existing v1/changelog.json on R2; keeping snapshot baseline.');
      return {preserved: false, reason: 'r2-unavailable'};
    }

    fs.writeFileSync(tempFile, fetchResult.stdout, 'utf8');

    let parsedR2: unknown;
    try {
      parsedR2 = JSON.parse(fs.readFileSync(tempFile, 'utf8'));
    } catch {
      log('R2 v1/changelog.json is not valid JSON; keeping snapshot baseline.');
      return {preserved: false, reason: 'r2-invalid'};
    }

    if (!isValidChangelog(parsedR2)) {
      log('R2 v1/changelog.json failed validation; keeping snapshot baseline.');
      return {preserved: false, reason: 'r2-invalid'};
    }

    const localData = readLocalChangelog(localPath);
    if (!shouldPreserveR2Changelog(parsedR2, localData)) {
      return {
        preserved: false,
        reason: 'local-newer',
        lastCheckedAt: parsedR2.lastCheckedAt,
      };
    }

    fs.mkdirSync(path.dirname(localPath), {recursive: true});
    fs.copyFileSync(tempFile, localPath);
    log(`Preserved live R2 v1/changelog.json (${parsedR2.lastCheckedAt})`);

    const dryRun = exec('npm', ['run', 'publish:r2', '--', '--dry-run']);
    if (dryRun.status !== 0) {
      log(
        `Warning: npm run publish:r2 -- --dry-run exited with status ${dryRun.status}.`,
      );
    }

    return {
      preserved: true,
      reason: 'preserved',
      lastCheckedAt: parsedR2.lastCheckedAt,
    };
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
}

function main(): void {
  preserveR2Changelog();
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
