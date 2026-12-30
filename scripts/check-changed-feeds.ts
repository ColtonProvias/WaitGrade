/**
 * Fetches and compiles only GTFS feeds whose `config/feeds/<id>.cue` file was
 * added or modified on a branch so expired or broken feeds fail on the PR
 * without requiring Cloudflare credentials.
 */

import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path, {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {FeedDataConfig} from '../src/core/config-types.js';
import {REPO_ROOT, resolveCompilerBinary} from './lib/cli-utils.js';
import {loadExportedConfig} from './load-config.js';
import {fetchConditionalZip} from './refresh-feeds-fetch.js';

const FEED_CONFIG_PATH_RE = /^config\/feeds\/([a-z0-9-]+)\.cue$/;

/** Parsed CLI flags for {@link check-changed-feeds}. */
export interface ChangedFeedsArgs {
  readonly baseSha?: string;
  readonly feeds?: readonly string[];
  readonly dryRun: boolean;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

/**
 * Extracts sorted, unique feed IDs matching `config/feeds/<id>.cue` from a list
 * of repository-relative changed file paths.
 */
export function extractChangedFeedIds(
  changedFiles: readonly string[],
): string[] {
  const ids = new Set<string>();
  for (const filePath of changedFiles) {
    const match = FEED_CONFIG_PATH_RE.exec(normalizePath(filePath.trim()));
    if (match?.[1]) {
      ids.add(match[1]);
    }
  }
  return Array.from(ids).sort();
}

/** Parses CLI flags (`--base-sha`, `--feeds`, `--dry-run`). */
export function parseChangedFeedsArgs(
  argv: readonly string[],
): ChangedFeedsArgs {
  let baseSha: string | undefined;
  let feeds: string[] | undefined;
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--base-sha' && i + 1 < argv.length) {
      baseSha = argv[++i];
    } else if (arg.startsWith('--base-sha=')) {
      baseSha = arg.slice('--base-sha='.length);
    } else if (arg === '--feeds' && i + 1 < argv.length) {
      feeds = argv[++i]
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    } else if (arg.startsWith('--feeds=')) {
      feeds = arg
        .slice('--feeds='.length)
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {baseSha, feeds, dryRun};
}

function listChangedFeedIdsFromGit(baseSha: string): string[] {
  const stdout = execFileSync(
    'git',
    [
      'diff',
      '--name-only',
      '--diff-filter=AM',
      `${baseSha}...HEAD`,
      '--',
      'config/feeds/',
    ],
    {cwd: REPO_ROOT, encoding: 'utf-8'},
  );
  return extractChangedFeedIds(stdout.split(/\r?\n/));
}

async function main(): Promise<void> {
  const args = parseChangedFeedsArgs(process.argv.slice(2));
  let feedIds: string[];
  if (args.feeds !== undefined) {
    feedIds = Array.from(new Set(args.feeds)).sort();
  } else {
    const baseSha = args.baseSha?.trim();
    if (!baseSha) {
      throw new Error('Either --base-sha <sha> or --feeds <csv> is required.');
    }
    feedIds = listChangedFeedIdsFromGit(baseSha);
  }

  if (feedIds.length === 0) {
    console.log('0 modified feed configs; skipping upstream feed check.');
    return;
  }

  if (args.dryRun) {
    console.log(
      `[check-changed-feeds] Dry run: would check ${feedIds.length} feed(s): ${feedIds.join(', ')}`,
    );
    return;
  }

  const cfg = loadExportedConfig(REPO_ROOT);
  const feedById = new Map<string, FeedDataConfig>(
    cfg.feeds.map((feed) => [feed.id, feed]),
  );
  const compilerBin = resolveCompilerBinary();
  const workDir = mkdtempSync(join(tmpdir(), 'waitgrade-changed-feeds-'));

  try {
    const cfgPath = join(workDir, 'exported-config.json');
    writeFileSync(cfgPath, `${JSON.stringify(cfg)}\n`, 'utf-8');

    for (const feedId of feedIds) {
      const feed = feedById.get(feedId);
      if (!feed) {
        throw new Error(
          `Changed feed config '${feedId}' was not found in exported config.`,
        );
      }
      if (!feed.url) {
        console.warn(
          `[check-changed-feeds] Skipping ${feedId}: no upstream url configured.`,
        );
        continue;
      }
      const zipPath = join(workDir, `${feedId}.zip`);
      const outCapnp = join(workDir, `${feedId}.schedule.capnp.bin`);
      console.log(`[check-changed-feeds] Fetching ${feedId} (${feed.url})...`);
      const outcome = await fetchConditionalZip(
        feed.url,
        zipPath,
        undefined,
        false,
        feed.auth,
      );
      if (outcome.skippedMissingAuth) {
        console.warn(
          `[check-changed-feeds] Skipping ${feedId}: missing auth env var ${outcome.skippedMissingAuth}.`,
        );
        continue;
      }
      console.log(`[check-changed-feeds] Compiling ${feedId}...`);
      execFileSync(
        compilerBin,
        [
          'compile-feed',
          '--config',
          cfgPath,
          '--feed-id',
          feedId,
          '--zip',
          zipPath,
          '--out-capnp',
          outCapnp,
          '--auto-date',
          '--strict-quarantine',
        ],
        {cwd: REPO_ROOT, stdio: 'inherit'},
      );
      console.log(`[check-changed-feeds] OK: ${feedId}`);
    }
  } finally {
    rmSync(workDir, {recursive: true, force: true});
  }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err: unknown) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`[check-changed-feeds] Failed: ${detail}`);
    process.exit(1);
  });
}
