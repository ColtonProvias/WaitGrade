import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  checkCachePurgeForCommit,
  hasPurgeCacheDirective,
  writeGithubPurgeOutput,
} from '../scripts/check-cache-purge.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

function makeLogger() {
  return {
    warn: vi.fn(),
    log: vi.fn(),
  };
}

describe('hasPurgeCacheDirective', () => {
  it.each([
    'Purge-Cache: true',
    '  Purge-Cache:   true  ',
    '\tPurge-Cache:\ttrue\t',
    'Fix edge caching\n\nPurge-Cache: true\n',
    'Summary line\n  Purge-Cache: true\nMore context',
  ])('returns true for standalone directive: %j', (text) => {
    expect(hasPurgeCacheDirective(text)).toBe(true);
  });

  it.each([
    null,
    undefined,
    '',
    'Purge-Cache: false',
    'Do not set Purge-Cache: true in prose',
    'Purge-Cache: true # comment',
    'purge-cache: true',
    'Purge-Cache:true',
    'Purge-Cache: 1',
  ])('returns false for non-matching text: %j', (text) => {
    expect(hasPurgeCacheDirective(text)).toBe(false);
  });
});

describe('checkCachePurgeForCommit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns true immediately when commit message contains directive', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    const result = await checkCachePurgeForCommit({
      commitMessage: 'chore: bust cache\n\nPurge-Cache: true\n',
      token: 'gh-token',
      repo: 'owner/repo',
      headSha: 'abc123',
      fetchFn,
      logger: makeLogger(),
    });

    expect(result).toEqual({purgeCache: true, reason: 'commit-message'});
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fails safe to false when GitHub context is missing', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    const result = await checkCachePurgeForCommit({
      commitMessage: 'regular commit',
      token: '',
      repo: 'owner/repo',
      headSha: 'abc123',
      fetchFn,
      logger: makeLogger(),
    });

    expect(result).toEqual({
      purgeCache: false,
      reason: 'missing-github-context',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns true when an associated PR body contains directive', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse([
        {number: 10, body: 'no directive here'},
        {number: 42, body: '## Summary\n\nPurge-Cache: true\n'},
      ]),
    );

    const result = await checkCachePurgeForCommit({
      commitMessage: 'squash commit without directive',
      token: 'gh-token',
      repo: 'owner/repo',
      headSha: 'deadbeef',
      fetchFn,
      logger: makeLogger(),
    });

    expect(result).toEqual({
      purgeCache: true,
      reason: 'pr-body',
      prNumber: 42,
    });
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.github.com/repos/owner/repo/commits/deadbeef/pulls',
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: 'Bearer gh-token',
        },
      },
    );
  });

  it('returns false when no associated PR body contains directive', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse([{number: 7, body: 'Purge-Cache: false'}]),
      );

    const result = await checkCachePurgeForCommit({
      commitMessage: 'normal change',
      token: 'gh-token',
      repo: 'owner/repo',
      headSha: 'deadbeef',
      fetchFn,
      logger: makeLogger(),
    });

    expect(result).toEqual({
      purgeCache: false,
      reason: 'directive-not-found',
    });
  });

  it('fails safe to false when GitHub pulls API returns HTTP error', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({message: 'boom'}, 500));
    const logger = makeLogger();

    const result = await checkCachePurgeForCommit({
      commitMessage: 'normal change',
      token: 'gh-token',
      repo: 'owner/repo',
      headSha: 'deadbeef',
      fetchFn,
      logger,
    });

    expect(result).toEqual({purgeCache: false, reason: 'pulls-api-error'});
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('fails safe to false when fetch throws', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('network down'));
    const logger = makeLogger();

    const result = await checkCachePurgeForCommit({
      commitMessage: 'normal change',
      token: 'gh-token',
      repo: 'owner/repo',
      headSha: 'deadbeef',
      fetchFn,
      logger,
    });

    expect(result).toEqual({purgeCache: false, reason: 'pulls-api-error'});
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('writeGithubPurgeOutput', () => {
  it('appends purge_cache output line when outputPath is provided', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-purge-output-'));
    const outFile = path.join(dir, 'github-output.txt');

    try {
      writeGithubPurgeOutput(
        {purgeCache: true, reason: 'commit-message'},
        outFile,
      );
      const written = fs.readFileSync(outFile, 'utf-8');

      expect(written).toBe('purge_cache=true\n');
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });
});
