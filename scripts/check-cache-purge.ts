/**
 * Checks whether the current commit message or any associated pull request body
 * includes an explicit `Purge-Cache: true` directive on its own line.
 * Defaults fail-safe to `false` when context, credentials, or API calls fail.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const PURGE_CACHE_DIRECTIVE_RE = /^[ \t]*Purge-Cache:[ \t]+true[ \t]*$/m;
const GITHUB_API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

/** Options accepted by {@link checkCachePurgeForCommit}. */
export interface CachePurgeCheckOptions {
  readonly commitMessage?: string;
  readonly token?: string;
  readonly repo?: string;
  readonly headSha?: string;
  readonly fetchFn?: typeof fetch;
  readonly logger?: Pick<Console, 'warn' | 'log'>;
}

/** Result returned by {@link checkCachePurgeForCommit}. */
export interface CachePurgeCheckResult {
  readonly purgeCache: boolean;
  readonly reason: string;
  readonly prNumber?: number;
}

/**
 * Returns `true` only when `text` contains a standalone line matching
 * `Purge-Cache: true` (allowing optional surrounding spaces or tabs).
 */
export function hasPurgeCacheDirective(
  text: string | null | undefined,
): boolean {
  if (typeof text !== 'string' || text.length === 0) {
    return false;
  }
  return PURGE_CACHE_DIRECTIVE_RE.test(text);
}

/**
 * Checks `commitMessage` first and then associated pull request bodies for
 * `Purge-Cache: true`. Fails safe to `purgeCache: false` on any missing
 * context, missing token, or GitHub API error.
 */
export async function checkCachePurgeForCommit(
  opts: CachePurgeCheckOptions = {},
): Promise<CachePurgeCheckResult> {
  const commitMessage = opts.commitMessage ?? '';
  if (hasPurgeCacheDirective(commitMessage)) {
    return {purgeCache: true, reason: 'commit-message'};
  }

  const token = (opts.token ?? process.env.GITHUB_TOKEN ?? '').trim();
  const repo = (opts.repo ?? process.env.GITHUB_REPOSITORY ?? '').trim();
  const headSha = (opts.headSha ?? process.env.GITHUB_SHA ?? '').trim();
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const logger = opts.logger ?? console;

  if (!token || !repo || !headSha) {
    return {purgeCache: false, reason: 'missing-github-context'};
  }

  const url = `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(headSha)}/pulls`;
  let payload: unknown;
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        ...GITHUB_API_HEADERS,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      logger.warn(
        `[check-cache-purge] GitHub API returned HTTP ${response.status} for ${url}`,
      );
      return {purgeCache: false, reason: 'pulls-api-error'};
    }
    payload = await response.json();
  } catch (err) {
    logger.warn(`[check-cache-purge] Failed to query PRs: ${String(err)}`);
    return {purgeCache: false, reason: 'pulls-api-error'};
  }

  if (!Array.isArray(payload)) {
    return {purgeCache: false, reason: 'pulls-api-error'};
  }

  for (const pr of payload as Array<{number?: unknown; body?: unknown}>) {
    if (typeof pr?.body === 'string' && hasPurgeCacheDirective(pr.body)) {
      const prNumber = typeof pr.number === 'number' ? pr.number : undefined;
      return {purgeCache: true, reason: 'pr-body', prNumber};
    }
  }

  return {purgeCache: false, reason: 'directive-not-found'};
}

/** Appends `purge_cache=true|false` to `outputPath` when provided. */
export function writeGithubPurgeOutput(
  result: CachePurgeCheckResult,
  outputPath: string | undefined,
): void {
  if (outputPath !== undefined && outputPath.length > 0) {
    fs.appendFileSync(
      outputPath,
      `purge_cache=${result.purgeCache ? 'true' : 'false'}\n`,
    );
  }
}

function readLocalCommitMessage(): string {
  try {
    return execFileSync('git', ['log', '-1', '--format=%B'], {
      encoding: 'utf-8',
    });
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  const commitMessage =
    process.env.COMMIT_MESSAGE !== undefined
      ? process.env.COMMIT_MESSAGE
      : readLocalCommitMessage();
  const result = await checkCachePurgeForCommit({commitMessage});
  writeGithubPurgeOutput(result, process.env.GITHUB_OUTPUT);
  console.log(JSON.stringify(result));
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  await main();
}
