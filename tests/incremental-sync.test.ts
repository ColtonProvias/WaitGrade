import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import {
  buildRegistryBackupRelPath,
  deleteRemoteObject,
  executePublishPhases,
  filterPrunableR2Paths,
  isProtectedR2Path,
  isTransientR2Error,
  partitionPublishPhases,
  REGISTRY_BIN_REL_PATH,
  uploadSnapshotFile,
  withR2Retry,
} from '../scripts/publish-r2.js';
import {computeR2SyncPlan, type ManifestEntry} from '../scripts/r2-diff.js';
import {
  computeFeedConfigSha256,
  finalizeCompiledShard,
  isShardDateStale,
  runIsolatedFeedLoop,
  validateAssembledSnapshots,
} from '../scripts/refresh-feeds.js';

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
    expect(parsed.specVersion).toBe('0.4');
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

  it('invalidates cached shards on configSha256 mismatch or >14d date staleness', () => {
    const baseFeed = {
      id: 'lametro-brt',
      file: 'lametro-bus.zip',
      name: 'LA Metro BRT',
      mode: 'BRT' as const,
      region: 'los-angeles' as const,
      defaultCity: 'Los Angeles, CA',
      defaultLocode: 'USLAX',
      tzOffsetMin: -480,
      railOnly: true,
      autoIndexRail: true,
      brtRouteShortNames: ['G', 'J'],
      defaultAllowTransfers: true,
      agencyName: 'LA Metro',
      agencyUrl: 'https://developer.metro.net',
      termsUrl: 'https://developer.metro.net/terms',
      licenseName: 'Open Data',
      attributionText: 'Data provided by LA Metro.',
      feedKind: 'gtfs-static-regular' as const,
      coverage: {
        includedSummary: 'G and J Line BRT.',
        excludedSummary: 'Local bus routes.',
        excludesLocalBus: true,
      },
    };
    const shaA = computeFeedConfigSha256(baseFeed);
    const shaB = computeFeedConfigSha256({
      ...baseFeed,
      brtRouteIds: ['901-13201'],
    });
    const shaC = computeFeedConfigSha256({
      ...baseFeed,
      brtRouteIdPrefixes: ['901-', '910-'],
    });
    expect(shaA).not.toBe(shaB);
    expect(shaA).not.toBe(shaC);
    expect(shaB).not.toBe(shaC);

    const shaCivicAdded = computeFeedConfigSha256({
      ...baseFeed,
      publicCommentUrl: 'https://boardagendas.metro.net/contact/',
      publicCommentLabel: 'LA Metro Board Public Comment',
      riderAdvocacyUrl: 'https://www.movela.org/our_successes',
      riderAdvocacyLabel: 'Move LA',
    });
    const shaCivicChanged = computeFeedConfigSha256({
      ...baseFeed,
      publicCommentUrl: 'https://example.org/comment',
      publicCommentLabel: 'Changed Comment Label',
      riderAdvocacyUrl: 'https://example.org/advocacy',
      riderAdvocacyLabel: 'Changed Advocacy Label',
    });
    expect(shaCivicAdded).toBe(shaA);
    expect(shaCivicChanged).toBe(shaA);

    const prev: FeedStateEntry = {
      zipSha256: 'same-zip',
      configSha256: shaA,
      bytes: 1000,
      checkedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      compiledAt: '2026-12-01T00:00:00.000Z',
    };
    expect(
      decideFeedRefreshAction({
        status: 304,
        prevEntry: prev,
        configSha256: shaA,
        isDateStale: isShardDateStale(
          prev,
          Date.parse('2026-12-09T00:00:00.000Z'),
        ),
        hasExistingShard: true,
      }),
    ).toBe('unchanged-304');

    expect(
      decideFeedRefreshAction({
        status: 304,
        prevEntry: prev,
        configSha256: shaB,
        isDateStale: false,
        hasExistingShard: true,
      }),
    ).toBe('compile');

    expect(isShardDateStale(prev, Date.parse('2026-12-20T00:00:00.000Z'))).toBe(
      true,
    );
    expect(
      decideFeedRefreshAction({
        status: 200,
        prevEntry: prev,
        newZipSha256: 'same-zip',
        configSha256: shaA,
        isDateStale: true,
        hasExistingShard: true,
      }),
    ).toBe('compile');
  });

  it('isolates failing feeds in runIsolatedFeedLoop and validates per-feed non-empty counts', async () => {
    const succeeded: string[] = [];
    const failures = await runIsolatedFeedLoop(
      [{id: 'feed-ok-1'}, {id: 'feed-bad'}, {id: 'feed-ok-2'}],
      async (item) => {
        if (item.id === 'feed-bad') {
          throw new Error('503 Upstream unavailable');
        }
        succeeded.push(item.id);
      },
    );
    expect(succeeded).toEqual(['feed-ok-1', 'feed-ok-2']);
    expect(failures).toHaveLength(1);
    expect(failures[0].feedId).toBe('feed-bad');

    const tempDir = mkdtempSync(join(tmpdir(), 'waitgrade-validate-'));
    try {
      const capnpPath = join(tempDir, 'bart.schedule.capnp.bin');
      writeFileSync(capnpPath, Buffer.alloc(600, 1));
      const feedCfg = [
        {
          id: 'bart',
          file: 'bart.zip',
          name: 'BART',
          mode: 'METRO' as const,
          region: 'bay-area' as const,
          defaultCity: 'San Francisco, CA',
          defaultLocode: 'USSFO',
          tzOffsetMin: -480,
          railOnly: true,
          autoIndexRail: true,
          defaultAllowTransfers: true,
          agencyName: 'BART',
          agencyUrl: 'https://www.bart.gov/schedules/developers/gtfs',
          termsUrl: 'https://www.bart.gov/siteinfo/api_dev_license',
          licenseName: 'BART Developer License',
          attributionText: 'Data provided by BART.',
          feedKind: 'gtfs-static-regular' as const,
          coverage: {
            includedSummary: 'BART rapid transit.',
            excludedSummary: 'AC Transit buses.',
            excludesLocalBus: true,
          },
        },
      ];
      expect(() =>
        validateAssembledSnapshots(
          {
            generatedAt: '2026-12-09T00:00:00.000Z',
            specVersion: '0.4',
            feedMeta: {
              bart: {
                name: 'BART',
                dates: {
                  weekday: '2026-12-09',
                  saturday: '2026-12-12',
                  sunday: '2026-12-13',
                },
                stopCount: 50,
                tripCount: 0,
              },
            },
            stations: [
              {
                code: 'EMBR',
                slug: 'ussfo-embr',
                name: 'Embarcadero',
                city: 'San Francisco',
                citySlug: 'ussfo',
                location: 'San Francisco, CA',
                services: ['BART'],
                modes: ['METRO'],
                destinationCount: 1,
                weekdayTrips: 10,
              },
            ],
            featuredTrips: [],
          },
          feedCfg,
          tempDir,
          {},
        ),
      ).toThrow(/empty counts/);
    } finally {
      rmSync(tempDir, {recursive: true, force: true});
    }
  });

  it('orders R2 publish into Phase 1 data files, Phase 2 pointers, Phase 3 stale deletes, then manifest.json last', async () => {
    const phases = partitionPublishPhases([
      'manifest.json',
      'index.json',
      'client-index.json',
      'entity-index.json',
      REGISTRY_BIN_REL_PATH,
      'geo/index.json',
      'geo/bay-area.stops.json',
      'geo/bay-area.places.json',
      'regions/bay-area.search.json',
      'agencies.json',
      'changelog.json',
      'trips/a__b.json',
      'feed-state.json',
      'feeds/bart.schedule.capnp.bin',
      'stations/ussfo-embr.json',
      'transfers.capnp.bin',
    ]);
    expect(phases.pointerFiles).toEqual([
      'agencies.json',
      'changelog.json',
      'client-index.json',
      'entity-index.json',
      'feed-state.json',
      'geo/index.json',
      'index.json',
      'registry.capnp.bin',
    ]);
    expect(phases.dataFiles).toEqual([
      'feeds/bart.schedule.capnp.bin',
      'geo/bay-area.places.json',
      'geo/bay-area.stops.json',
      'regions/bay-area.search.json',
      'stations/ussfo-embr.json',
      'transfers.capnp.bin',
      'trips/a__b.json',
    ]);

    const backupRel = buildRegistryBackupRelPath(
      'ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      new Date('2026-12-22T15:30:00.000Z'),
    );
    expect(backupRel).toBe(
      'registry-history/2026-12-22-abcdef012345.capnp.bin',
    );
    expect(() => buildRegistryBackupRelPath('not-a-sha')).toThrow(
      /Invalid SHA-256/,
    );
    expect(isProtectedR2Path(backupRel)).toBe(true);
    expect(isProtectedR2Path(`/${backupRel}`)).toBe(true);
    expect(isProtectedR2Path('stations/old.json')).toBe(false);
    expect(
      filterPrunableR2Paths([
        backupRel,
        'stations/old.json',
        'registry-history/2026-12-21-001122334455.capnp.bin',
      ]),
    ).toEqual(['stations/old.json']);

    const events: string[] = [];
    await executePublishPhases({
      filesToUploadRel: [
        'manifest.json',
        'index.json',
        'client-index.json',
        REGISTRY_BIN_REL_PATH,
        'geo/index.json',
        'geo/bay-area.stops.json',
        'regions/bay-area.search.json',
        'feed-state.json',
        'feeds/bart.schedule.capnp.bin',
        'stations/ussfo-embr.json',
      ],
      staleToDelete: [
        'stations/old.json',
        'registry-history/2026-12-21-001122334455.capnp.bin',
      ],
      concurrency: 2,
      beforePointerRollout: async () => {
        events.push(`put:${backupRel}`);
      },
      uploadFile: async (rel) => {
        events.push(`put:${rel}`);
      },
      deleteFile: async (rel) => {
        events.push(`del:${rel}`);
      },
      uploadManifest: async () => {
        events.push('put:manifest.json');
      },
    });

    const dataIdxMax = Math.max(
      events.indexOf('put:feeds/bart.schedule.capnp.bin'),
      events.indexOf('put:geo/bay-area.stops.json'),
      events.indexOf('put:regions/bay-area.search.json'),
      events.indexOf('put:stations/ussfo-embr.json'),
    );
    const backupIdx = events.indexOf(`put:${backupRel}`);
    const clientIndexIdx = events.indexOf('put:client-index.json');
    const feedStateIdx = events.indexOf('put:feed-state.json');
    const geoIndexIdx = events.indexOf('put:geo/index.json');
    const indexIdx = events.indexOf('put:index.json');
    const registryIdx = events.indexOf('put:registry.capnp.bin');
    const pointerIdxMin = Math.min(
      clientIndexIdx,
      feedStateIdx,
      geoIndexIdx,
      indexIdx,
      registryIdx,
    );
    const pointerIdxMax = Math.max(
      clientIndexIdx,
      feedStateIdx,
      geoIndexIdx,
      indexIdx,
      registryIdx,
    );
    const delIdx = events.indexOf('del:stations/old.json');
    const manifestIdx = events.indexOf('put:manifest.json');

    expect(dataIdxMax).toBeLessThan(backupIdx);
    expect(backupIdx).toBeLessThan(pointerIdxMin);
    expect(clientIndexIdx).toBeLessThan(feedStateIdx);
    expect(feedStateIdx).toBeLessThan(geoIndexIdx);
    expect(geoIndexIdx).toBeLessThan(indexIdx);
    expect(indexIdx).toBeLessThan(registryIdx);
    expect(pointerIdxMax).toBeLessThan(delIdx);
    expect(delIdx).toBeLessThan(manifestIdx);
    expect(manifestIdx).toBe(events.length - 1);
    expect(events.some((ev) => ev.startsWith('del:registry-history/'))).toBe(
      false,
    );
  });

  it('rejects missing or undersized temp shards in finalizeCompiledShard without overwriting prior shards', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'waitgrade-finalize-'));
    try {
      const target = join(tempDir, 'lametro-brt.schedule.capnp.bin');
      const tmp = join(tempDir, 'lametro-brt.schedule.capnp.bin.tmp');
      const priorPayload = Buffer.alloc(700, 7);
      writeFileSync(target, priorPayload);

      expect(() => finalizeCompiledShard(tmp, target)).toThrow(
        /missing or below 500 bytes/,
      );
      expect(readFileSync(target)).toEqual(priorPayload);

      writeFileSync(tmp, Buffer.alloc(120, 1));
      expect(() => finalizeCompiledShard(tmp, target)).toThrow(
        /missing or below 500 bytes/,
      );
      expect(existsSync(tmp)).toBe(false);
      expect(readFileSync(target)).toEqual(priorPayload);

      const nextPayload = Buffer.alloc(900, 9);
      writeFileSync(tmp, nextPayload);
      finalizeCompiledShard(tmp, target);
      expect(existsSync(tmp)).toBe(false);
      expect(readFileSync(target)).toEqual(nextPayload);
    } finally {
      rmSync(tempDir, {recursive: true, force: true});
    }
  });

  it('retries transient R2 500 and code 10001 errors with exponential backoff before succeeding', async () => {
    const delays: number[] = [];
    let attempts = 0;

    const result = await withR2Retry(
      async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error('HTTP 500 Internal Server Error');
        }
        if (attempts === 2) {
          throw Object.assign(
            new Error(
              'Command failed: npx wrangler r2 object put waitgrade-snapshots/v1/index.json --remote',
            ),
            {
              stderr:
                'We encountered an internal error. Please try again. (err code: 10001)',
            },
          );
        }
        return 'ok';
      },
      {
        maxAttempts: 3,
        baseDelayMs: 50,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(delays).toEqual([50, 100]);

    let putAttempts = 0;
    const putArgsSeen: string[][] = [];
    await uploadSnapshotFile('/tmp/index.json', 'index.json', '--remote', {
      baseDelayMs: 0,
      sleep: async () => {},
      onRetry: () => {},
      exec: async (_file, args) => {
        putAttempts++;
        putArgsSeen.push([...args]);
        if (putAttempts === 1) {
          throw Object.assign(new Error('wrangler failed'), {
            stderr: 'Cloudflare API error code 10001',
          });
        }
        return {stdout: '', stderr: ''};
      },
    });
    expect(putAttempts).toBe(2);
    expect(putArgsSeen[0]).toEqual([
      'wrangler',
      'r2',
      'object',
      'put',
      'waitgrade-snapshots/v1/index.json',
      '--file',
      '/tmp/index.json',
      '--content-type',
      'application/json',
      '--remote',
    ]);

    let delAttempts = 0;
    await deleteRemoteObject('stations/old.json', '--remote', {
      baseDelayMs: 0,
      sleep: async () => {},
      onRetry: () => {},
      exec: async () => {
        delAttempts++;
        if (delAttempts === 1) {
          throw new Error('503 Service Unavailable');
        }
        return {stdout: '', stderr: ''};
      },
    });
    expect(delAttempts).toBe(2);
  });

  it('fails after exhausting max attempts on persistent transient R2 errors', async () => {
    const delays: number[] = [];
    let attempts = 0;

    await expect(
      withR2Retry(
        async () => {
          attempts++;
          throw new Error(`502 Bad Gateway (attempt ${attempts})`);
        },
        {
          maxAttempts: 3,
          baseDelayMs: 10,
          sleep: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    ).rejects.toThrow(/502 Bad Gateway \(attempt 3\)/);
    expect(attempts).toBe(3);
    expect(delays).toEqual([10, 20]);

    let networkAttempts = 0;
    await expect(
      uploadSnapshotFile(
        '/tmp/shard.bin',
        'feeds/bart.schedule.capnp.bin',
        '--remote',
        {
          maxAttempts: 3,
          baseDelayMs: 0,
          sleep: async () => {},
          onRetry: () => {},
          exec: async () => {
            networkAttempts++;
            throw Object.assign(new Error('read ECONNRESET'), {
              code: 'ECONNRESET',
            });
          },
        },
      ),
    ).rejects.toThrow(/ECONNRESET/);
    expect(networkAttempts).toBe(3);
  });

  it('fails fast without retrying permanent 4xx or invalid-argument R2 errors', async () => {
    expect(
      isTransientR2Error(new Error('HTTP 500 Internal Server Error')),
    ).toBe(true);
    expect(isTransientR2Error(new Error('502 Bad Gateway'))).toBe(true);
    expect(isTransientR2Error(new Error('503 Service Unavailable'))).toBe(true);
    expect(isTransientR2Error(new Error('504 Gateway Timeout'))).toBe(true);
    expect(isTransientR2Error(new Error('API error code 10001'))).toBe(true);
    expect(
      isTransientR2Error(
        Object.assign(new Error('reset'), {code: 'ECONNRESET'}),
      ),
    ).toBe(true);
    expect(isTransientR2Error(new Error('connect ETIMEDOUT'))).toBe(true);
    expect(isTransientR2Error(new Error('getaddrinfo EAI_AGAIN'))).toBe(true);
    expect(isTransientR2Error(new Error('socket hang up'))).toBe(true);

    expect(isTransientR2Error(new Error('HTTP 400 Bad Request'))).toBe(false);
    expect(isTransientR2Error(new Error('401 Unauthorized'))).toBe(false);
    expect(isTransientR2Error(new Error('403 Forbidden'))).toBe(false);
    expect(isTransientR2Error(new Error('404 Not Found'))).toBe(false);
    expect(isTransientR2Error(new Error('Unknown argument: --bogus'))).toBe(
      false,
    );
    expect(isTransientR2Error(new Error('Invalid argument: key'))).toBe(false);
    expect(
      isTransientR2Error(
        Object.assign(
          new Error(
            'Command failed: npx wrangler r2 object put waitgrade-snapshots/v1/stations/500.json --remote',
          ),
          {stderr: 'Unknown argument: --bad-flag'},
        ),
      ),
    ).toBe(false);

    let sleepCalls = 0;
    let putAttempts = 0;
    await expect(
      uploadSnapshotFile('/tmp/index.json', 'index.json', '--remote', {
        baseDelayMs: 0,
        sleep: async () => {
          sleepCalls++;
        },
        onRetry: () => {},
        exec: async () => {
          putAttempts++;
          throw Object.assign(new Error('wrangler put failed'), {
            stderr: 'HTTP 403 Forbidden',
          });
        },
      }),
    ).rejects.toThrow(/wrangler put failed/);
    expect(putAttempts).toBe(1);
    expect(sleepCalls).toBe(0);

    let delAttempts = 0;
    await expect(
      deleteRemoteObject('stations/old.json', '--remote', {
        baseDelayMs: 0,
        sleep: async () => {
          sleepCalls++;
        },
        onRetry: () => {},
        exec: async () => {
          delAttempts++;
          throw Object.assign(new Error('wrangler delete failed'), {
            stderr: 'Unknown argument: bogus',
          });
        },
      }),
    ).rejects.toThrow(/wrangler delete failed/);
    expect(delAttempts).toBe(1);
    expect(sleepCalls).toBe(0);
  });
});
