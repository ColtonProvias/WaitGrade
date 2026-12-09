import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  decideFeedRefreshAction,
  type FeedStateEntry,
  parseFeedStateJson,
  serializeFeedStateJson,
} from '../scripts/feed-state.js';
import {computeR2SyncPlan, type ManifestEntry} from '../scripts/r2-diff.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function makeManifestFiles(
  count: number,
  prefix = 'stations/s',
  shaSuffix = 'aa',
): Record<string, ManifestEntry> {
  const out: Record<string, ManifestEntry> = {};
  for (let i = 0; i < count; i++) {
    out[`${prefix}-${i}.json`] = {
      bytes: 100 + i,
      sha256: `${String(i).padStart(4, '0')}-${shaSuffix}`,
    };
  }
  return out;
}

describe('Incremental feed-state HTTP caching & R2 safe pruning', () => {
  it('builds conditional headers only when prior shard artifact exists', () => {
    const prev: FeedStateEntry = {
      etag: '"v123"',
      lastModified: 'Wed, 09 Dec 2026 06:00:00 GMT',
      zipSha256: 'abc123',
      bytes: 2048,
      checkedAt: '2026-12-09T06:00:00.000Z',
      updatedAt: '2026-12-09T06:00:00.000Z',
    };

    const withArtifact = buildConditionalHeaders(prev, true);
    expect(withArtifact['If-None-Match']).toBe('"v123"');
    expect(withArtifact['If-Modified-Since']).toBe(
      'Wed, 09 Dec 2026 06:00:00 GMT',
    );
    expect(withArtifact['User-Agent']).toContain('WaitGrade-GTFS-Refresh');

    const withoutArtifact = buildConditionalHeaders(prev, false);
    expect(withoutArtifact['If-None-Match']).toBeUndefined();
    expect(withoutArtifact['If-Modified-Since']).toBeUndefined();
  });

  it('skips recompilation on HTTP 304 or identical zipSha256 when shard exists', () => {
    const prev: FeedStateEntry = {
      zipSha256: 'deadbeef',
      bytes: 5000,
      checkedAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-09T00:00:00.000Z',
    };

    expect(
      decideFeedRefreshAction({
        status: 304,
        prevEntry: prev,
        hasExistingShard: true,
      }),
    ).toBe('unchanged-304');

    expect(
      decideFeedRefreshAction({
        status: 200,
        prevEntry: prev,
        newZipSha256: 'deadbeef',
        hasExistingShard: true,
      }),
    ).toBe('unchanged-hash');

    expect(
      decideFeedRefreshAction({
        status: 200,
        prevEntry: prev,
        newZipSha256: 'cafebabe',
        hasExistingShard: true,
      }),
    ).toBe('compile');

    // Missing shard must always force compile even on matching hash or 304
    expect(
      decideFeedRefreshAction({
        status: 304,
        prevEntry: prev,
        hasExistingShard: false,
      }),
    ).toBe('compile');
    expect(
      decideFeedRefreshAction({
        status: 200,
        prevEntry: prev,
        newZipSha256: 'deadbeef',
        hasExistingShard: false,
      }),
    ).toBe('compile');
  });

  it('serializes feed-state.json deterministically with sorted keys', () => {
    const raw = serializeFeedStateJson({
      specVersion: '0.1',
      feeds: {
        mta: {
          zipSha256: '111',
          bytes: 10,
          checkedAt: '2026-12-09T00:00:00.000Z',
          updatedAt: '2026-12-09T00:00:00.000Z',
        },
        bart: {
          etag: '"b"',
          zipSha256: '222',
          bytes: 20,
          checkedAt: '2026-12-09T00:00:00.000Z',
          updatedAt: '2026-12-09T00:00:00.000Z',
        },
      },
    });
    expect(raw.indexOf('"bart"')).toBeLessThan(raw.indexOf('"mta"'));
    const parsed = parseFeedStateJson(raw);
    expect(parsed.specVersion).toBe('0.3');
    expect(Object.keys(parsed.feeds)).toEqual(['bart', 'mta']);
  });

  it('plans zero-change skip, incremental uploads, stale pruning, and enforces prune safety guardrails', () => {
    const baseFiles = makeManifestFiles(100);
    const samePlan = computeR2SyncPlan(baseFiles, baseFiles);
    expect(samePlan.toUpload).toEqual([]);
    expect(samePlan.toDelete).toEqual([]);
    expect(samePlan.unchangedCount).toBe(100);
    expect(samePlan.pruneBlockedReason).toBeNull();

    // Update 1, add 1, remove 2 (2% <= 30%, 100 >= 50 local files -> safe prune)
    const nextLocal = {...baseFiles};
    nextLocal['stations/s-0.json'] = {bytes: 999, sha256: 'changed'};
    nextLocal['stations/new.json'] = {bytes: 42, sha256: 'newfile'};
    delete nextLocal['stations/s-98.json'];
    delete nextLocal['stations/s-99.json'];

    const safePlan = computeR2SyncPlan(nextLocal, baseFiles);
    expect(safePlan.toUpload).toEqual([
      'stations/new.json',
      'stations/s-0.json',
    ]);
    expect(safePlan.toDelete).toEqual([
      'stations/s-98.json',
      'stations/s-99.json',
    ]);
    expect(safePlan.pruneBlockedReason).toBeNull();

    // Broken partial build (< 50 local files) must block pruning
    const tinyLocal = makeManifestFiles(10);
    const tinyBlocked = computeR2SyncPlan(tinyLocal, baseFiles);
    expect(tinyBlocked.toDelete.length).toBe(90);
    expect(tinyBlocked.pruneBlockedReason).toContain('< 50 safety minimum');

    // Sudden > 30% deletion cap even with >= 50 local files must block pruning
    const shrunkLocal = makeManifestFiles(60);
    const ratioBlocked = computeR2SyncPlan(shrunkLocal, baseFiles);
    expect(ratioBlocked.toDelete.length).toBe(40);
    expect(ratioBlocked.pruneBlockedReason).toContain('> 30% safety cap');

    // Explicit --force-prune overrides safety guardrails
    const forced = computeR2SyncPlan(tinyLocal, baseFiles, {
      forcePrune: true,
    });
    expect(forced.pruneBlockedReason).toBeNull();
  });

  it('previews stale deletions and safety verdict in publish-r2 --dry-run', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'waitgrade-r2-dry-'));
    try {
      const dataDir = join(tempDir, 'v1');
      const stationsDir = join(dataDir, 'stations');
      execFileSync('mkdir', ['-p', stationsDir]);
      writeFileSync(join(dataDir, 'index.json'), '{"ok":true}', 'utf-8');
      writeFileSync(join(stationsDir, 'a.json'), '{"slug":"a"}', 'utf-8');

      const remoteManifest = {
        specVersion: '0.1',
        totalFiles: 3,
        totalBytes: 30,
        files: {
          'index.json': {bytes: 11, sha256: 'diff'},
          'stations/a.json': {bytes: 12, sha256: 'diff'},
          'stations/obsolete.json': {bytes: 15, sha256: 'stale'},
        },
      };
      const remoteManifestPath = join(tempDir, 'remote-manifest.json');
      writeFileSync(
        remoteManifestPath,
        JSON.stringify(remoteManifest),
        'utf-8',
      );

      const output = execFileSync(
        'npx',
        [
          'tsx',
          'scripts/publish-r2.ts',
          '--dry-run',
          '--data-dir',
          dataDir,
          '--remote-manifest',
          remoteManifestPath,
        ],
        {cwd: REPO_ROOT, encoding: 'utf-8'},
      );
      expect(output).toContain(
        'Diff vs remote: 2 upload(s), 1 stale deletion(s)',
      );
      expect(output).toContain('stations/obsolete.json');
      expect(output).toContain('Safety verdict: BLOCKED');
    } finally {
      rmSync(tempDir, {recursive: true, force: true});
    }
  });

  it('applies feed auth headers, query params, and detects missing secrets', () => {
    const baseHeaders = buildConditionalHeaders(undefined, false);

    const noAuth = applyFeedAuth('https://example.org/gtfs.zip', baseHeaders);
    expect(noAuth.url).toBe('https://example.org/gtfs.zip');
    expect(noAuth.missingEnvVar).toBeUndefined();

    const missing = applyFeedAuth(
      'https://example.org/gtfs.zip',
      baseHeaders,
      {envVar: 'TEST_TRANSIT_KEY', header: 'Authorization', prefix: 'Bearer '},
      {},
    );
    expect(missing.missingEnvVar).toBe('TEST_TRANSIT_KEY');

    const withHeader = applyFeedAuth(
      'https://example.org/gtfs.zip',
      baseHeaders,
      {envVar: 'TEST_TRANSIT_KEY', header: 'Authorization', prefix: 'Bearer '},
      {TEST_TRANSIT_KEY: '  secret-123  '},
    );
    expect(withHeader.missingEnvVar).toBeUndefined();
    expect(withHeader.headers.Authorization).toBe('Bearer secret-123');

    const withQuery = applyFeedAuth(
      'https://example.org/gtfs.zip?foo=1',
      baseHeaders,
      {envVar: 'TEST_TRANSIT_KEY', queryParam: 'api_key'},
      {TEST_TRANSIT_KEY: 'abcxyz'},
    );
    expect(withQuery.missingEnvVar).toBeUndefined();
    expect(withQuery.url).toBe(
      'https://example.org/gtfs.zip?foo=1&api_key=abcxyz',
    );
  });
});
