import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {FeedStateEntry} from '../scripts/feed-state.js';
import {
  buildCompileFeedArgs,
  buildFailedFeedStateEntry,
  buildUnchangedFeedStateEntry,
  extractQuarantineReason,
} from '../scripts/refresh-feeds-state.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function resolvePrebuiltCompiler(): string | undefined {
  const envOverride = process.env.WAITGRADE_GTFS_COMPILER?.trim();
  if (envOverride) {
    return existsSync(envOverride) ? envOverride : undefined;
  }
  const candidates = [
    join(REPO_ROOT, 'target', 'release-cli', 'gtfs-compiler'),
    join(REPO_ROOT, 'target', 'release', 'gtfs-compiler'),
    join(REPO_ROOT, 'target', 'debug', 'gtfs-compiler'),
  ];
  return candidates.find((p) => existsSync(p));
}

const PREBUILT_COMPILER = resolvePrebuiltCompiler();

function writeStoredZip(
  targetPath: string,
  entries: Array<[string, string]>,
): void {
  const py = [
    'import json, sys, zipfile',
    'out, data = sys.argv[1], json.loads(sys.argv[2])',
    'with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as zf:',
    '    for name, body in data:',
    '        zf.writestr(name, body)',
  ].join('\n');
  execFileSync('python3', ['-c', py, targetPath, JSON.stringify(entries)], {
    stdio: 'pipe',
  });
}

function writeQuarantineFixture(tmp: string): {
  cfgPath: string;
  goodZip: string;
  expiredZip: string;
  liveShard: string;
  registryBin: string;
} {
  const cfgPath = join(tmp, 'config.json');
  const goodZip = join(tmp, 'good.zip');
  const expiredZip = join(tmp, 'expired.zip');
  const liveShard = join(tmp, 'demo.schedule.capnp.bin');
  const registryBin = join(tmp, 'registry.capnp.bin');

  writeFileSync(
    cfgPath,
    JSON.stringify({
      targetDate: '2026-12-09',
      agencies: [
        {
          id: 'demo',
          name: 'Demo Transit',
          region: 'bay-area',
          websiteUrl: 'https://example.org',
          agencyUrl: 'https://example.org',
        },
      ],
      feeds: [
        {
          id: 'demo',
          agency: 'demo',
          file: 'good.zip',
          name: 'Demo Transit',
          mode: 'RAIL',
          region: 'bay-area',
          defaultCity: 'Metro',
          tzOffsetMin: -480,
          railOnly: false,
          autoIndexRail: true,
          defaultAllowTransfers: true,
          license: {
            name: 'Open Data',
            url: 'https://example.org/terms',
          },
          attributionText: 'Test fixture.',
          feedKind: 'gtfs',
          coverage: {
            includedSummary: 'All rail',
            excludedSummary: 'None',
            excludesLocalBus: false,
          },
        },
      ],
      regionMeta: {},
      cityLocodeMap: {},
      regions: [],
      transfers: [],
    }),
  );

  const commonStops =
    'stop_id,stop_name,stop_lat,stop_lon\nS1,Origin,37.70,-122.40\nS2,End,37.80,-122.40\n';
  const commonRoutes =
    'route_id,route_short_name,route_long_name,route_type\nR1,1,Main,2\n';
  const commonTrips = 'route_id,service_id,trip_id\nR1,WD,T1\n';
  const commonStopTimes =
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,S1,1\nT1,08:15:00,08:15:00,S2,2\n';

  writeStoredZip(goodZip, [
    ['stops.txt', commonStops],
    ['routes.txt', commonRoutes],
    [
      'calendar.txt',
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20261201,20270331\n',
    ],
    ['trips.txt', commonTrips],
    ['stop_times.txt', commonStopTimes],
  ]);
  writeStoredZip(expiredZip, [
    ['stops.txt', commonStops],
    ['routes.txt', commonRoutes],
    [
      'calendar.txt',
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20200101,20200229\n',
    ],
    ['trips.txt', commonTrips],
    ['stop_times.txt', commonStopTimes],
  ]);

  return {cfgPath, goodZip, expiredZip, liveShard, registryBin};
}

describe('feed quarantine state helpers and compile-feed enforcement', () => {
  it('extracts QUARANTINE reasons from stderr, message, or string errors', () => {
    expect(
      extractQuarantineReason(
        Object.assign(new Error('Command failed'), {
          stderr:
            "[gtfs-compiler] Error: QUARANTINE: feed 'demo' calendar expired relative to 2026-12-09\n",
        }),
      ),
    ).toBe("QUARANTINE: feed 'demo' calendar expired relative to 2026-12-09");
    expect(
      extractQuarantineReason(
        new Error("QUARANTINE: feed 'demo' catastrophic stop drop (2 vs 10)"),
      ),
    ).toBe("QUARANTINE: feed 'demo' catastrophic stop drop (2 vs 10)");
    expect(
      extractQuarantineReason('QUARANTINE: feed has 0 active trips\nmore info'),
    ).toBe('QUARANTINE: feed has 0 active trips');
    expect(extractQuarantineReason(new Error('503 Service Unavailable'))).toBe(
      undefined,
    );
  });

  it('marks feed state quarantined on quarantine errors and clears it on non-quarantine errors', () => {
    const prev: FeedStateEntry = {
      zipSha256: 'abc',
      bytes: 1234,
      checkedAt: '2026-12-08T00:00:00.000Z',
      updatedAt: '2026-12-08T00:00:00.000Z',
      compiledAt: '2026-12-08T00:00:00.000Z',
      status: 'ok',
      consecutiveFailures: 0,
    };

    const quarantined = buildFailedFeedStateEntry(
      prev,
      '2026-12-09T00:00:00.000Z',
      new Error("QUARANTINE: feed 'demo' calendar expired"),
    );
    expect(quarantined).toEqual({
      ...prev,
      checkedAt: '2026-12-09T00:00:00.000Z',
      status: 'error',
      consecutiveFailures: 1,
      quarantined: true,
      quarantineReason: "QUARANTINE: feed 'demo' calendar expired",
    });

    const transient = buildFailedFeedStateEntry(
      quarantined,
      '2026-12-10T00:00:00.000Z',
      new Error('502 Bad Gateway'),
    );
    expect(transient).toEqual({
      ...prev,
      checkedAt: '2026-12-10T00:00:00.000Z',
      status: 'error',
      consecutiveFailures: 2,
    });
    expect(transient?.quarantined).toBeUndefined();
    expect(transient?.quarantineReason).toBeUndefined();
    expect(
      buildFailedFeedStateEntry(
        undefined,
        '2026-12-09T00:00:00.000Z',
        new Error('QUARANTINE: empty'),
      ),
    ).toBeUndefined();

    if (!quarantined) {
      throw new Error('expected quarantined state entry');
    }
    const recovered = buildUnchangedFeedStateEntry(
      quarantined,
      '2026-12-11T00:00:00.000Z',
      'cfg-sha',
      {etag: '"etag-2"', lastModified: 'Thu, 11 Dec 2026 00:00:00 GMT'},
    );
    expect(recovered).toEqual({
      ...prev,
      etag: '"etag-2"',
      lastModified: 'Thu, 11 Dec 2026 00:00:00 GMT',
      configSha256: 'cfg-sha',
      checkedAt: '2026-12-11T00:00:00.000Z',
      status: 'ok',
      consecutiveFailures: 0,
    });
    expect(recovered.quarantined).toBeUndefined();
    expect(recovered.quarantineReason).toBeUndefined();
  });

  it('includes --prior-shard and --strict-quarantine when priorShard is set', () => {
    // Arrange
    const opts = {
      cfgPath: '/tmp/config.json',
      feedId: 'samtrans',
      zipPath: '/tmp/samtrans.zip',
      outCapnp: '/tmp/samtrans.tmp',
      registryBin: '/tmp/registry.capnp.bin',
      priorShard: '/tmp/live/samtrans.schedule.capnp.bin',
    };

    // Act
    const args = buildCompileFeedArgs(opts);

    // Assert
    expect(args).toEqual([
      'compile-feed',
      '--config',
      '/tmp/config.json',
      '--feed-id',
      'samtrans',
      '--zip',
      '/tmp/samtrans.zip',
      '--out-capnp',
      '/tmp/samtrans.tmp',
      '--registry-bin',
      '/tmp/registry.capnp.bin',
      '--auto-date',
      '--prior-shard',
      '/tmp/live/samtrans.schedule.capnp.bin',
      '--strict-quarantine',
    ]);
  });

  it('omits --prior-shard and --strict-quarantine when priorShard is omitted', () => {
    // Arrange
    const opts = {
      cfgPath: '/tmp/config.json',
      feedId: 'samtrans',
      zipPath: '/tmp/samtrans.zip',
      outCapnp: '/tmp/samtrans.tmp',
      registryBin: '/tmp/registry.capnp.bin',
    };

    // Act
    const args = buildCompileFeedArgs(opts);

    // Assert
    expect(args).toEqual([
      'compile-feed',
      '--config',
      '/tmp/config.json',
      '--feed-id',
      'samtrans',
      '--zip',
      '/tmp/samtrans.zip',
      '--out-capnp',
      '/tmp/samtrans.tmp',
      '--registry-bin',
      '/tmp/registry.capnp.bin',
      '--auto-date',
    ]);
    expect(args).not.toContain('--prior-shard');
    expect(args).not.toContain('--strict-quarantine');
  });

  it.skipIf(!PREBUILT_COMPILER)(
    'bootstraps an expired-calendar feed cleanly when priorShard is omitted',
    () => {
      if (!PREBUILT_COMPILER) {
        return;
      }
      const compilerBin = PREBUILT_COMPILER;
      // Arrange
      const tmp = mkdtempSync(join(tmpdir(), 'waitgrade-bootstrap-only-'));
      try {
        const {cfgPath, expiredZip, liveShard, registryBin} =
          writeQuarantineFixture(tmp);
        const bootstrapArgs = buildCompileFeedArgs({
          cfgPath,
          feedId: 'demo',
          zipPath: expiredZip,
          outCapnp: liveShard,
          registryBin,
        });

        // Act
        execFileSync(compilerBin, bootstrapArgs, {
          cwd: REPO_ROOT,
          stdio: 'pipe',
        });

        // Assert
        expect(statSync(liveShard).size).toBeGreaterThan(0);
      } finally {
        rmSync(tmp, {recursive: true, force: true});
      }
    },
    60_000,
  );

  it.skipIf(!PREBUILT_COMPILER)(
    'quarantines an expired-calendar refresh once a prior shard exists',
    () => {
      if (!PREBUILT_COMPILER) {
        return;
      }
      const compilerBin = PREBUILT_COMPILER;
      // Arrange
      const tmp = mkdtempSync(
        join(tmpdir(), 'waitgrade-bootstrap-quarantine-'),
      );
      try {
        const {cfgPath, expiredZip, liveShard, registryBin} =
          writeQuarantineFixture(tmp);
        execFileSync(
          compilerBin,
          buildCompileFeedArgs({
            cfgPath,
            feedId: 'demo',
            zipPath: expiredZip,
            outCapnp: liveShard,
            registryBin,
          }),
          {cwd: REPO_ROOT, stdio: 'pipe'},
        );
        const initialBytes = readFileSync(liveShard);
        const refreshArgs = buildCompileFeedArgs({
          cfgPath,
          feedId: 'demo',
          zipPath: expiredZip,
          outCapnp: liveShard,
          registryBin,
          priorShard: liveShard,
        });

        // Act
        let caught: unknown;
        try {
          execFileSync(compilerBin, refreshArgs, {
            cwd: REPO_ROOT,
            stdio: 'pipe',
            encoding: 'utf-8',
          });
        } catch (err) {
          caught = err;
        }

        // Assert
        expect(caught).toBeDefined();
        expect(extractQuarantineReason(caught)).toContain('calendar expired');
        expect(readFileSync(liveShard)).toEqual(initialBytes);
      } finally {
        rmSync(tmp, {recursive: true, force: true});
      }
    },
    60_000,
  );

  it.skipIf(!PREBUILT_COMPILER)(
    'fails closed in compile-feed on an expired calendar while preserving the prior shard',
    () => {
      if (!PREBUILT_COMPILER) {
        return;
      }
      const tmp = mkdtempSync(join(tmpdir(), 'waitgrade-quarantine-e2e-'));
      try {
        const {cfgPath, goodZip, expiredZip, liveShard} =
          writeQuarantineFixture(tmp);

        const compilerBin = PREBUILT_COMPILER;
        execFileSync(
          compilerBin,
          [
            'compile-feed',
            '--config',
            cfgPath,
            '--feed-id',
            'demo',
            '--zip',
            goodZip,
            '--out-capnp',
            liveShard,
            '--target-date',
            '2026-12-09',
            '--strict-quarantine',
          ],
          {cwd: REPO_ROOT, stdio: 'pipe'},
        );
        const priorBytes = readFileSync(liveShard);

        let caught: unknown;
        try {
          execFileSync(
            compilerBin,
            [
              'compile-feed',
              '--config',
              cfgPath,
              '--feed-id',
              'demo',
              '--zip',
              expiredZip,
              '--out-capnp',
              liveShard,
              '--prior-shard',
              liveShard,
              '--target-date',
              '2026-12-09',
              '--strict-quarantine',
            ],
            {cwd: REPO_ROOT, stdio: 'pipe', encoding: 'utf-8'},
          );
        } catch (err) {
          caught = err;
        }

        expect(caught).toBeDefined();
        const reason = extractQuarantineReason(caught);
        expect(reason).toContain('QUARANTINE:');
        expect(reason).toContain('calendar expired');
        expect(readFileSync(liveShard)).toEqual(priorBytes);

        const state = buildFailedFeedStateEntry(
          {
            zipSha256: 'good-sha',
            bytes: priorBytes.length,
            checkedAt: '2026-12-08T00:00:00.000Z',
            updatedAt: '2026-12-08T00:00:00.000Z',
            compiledAt: '2026-12-08T00:00:00.000Z',
            status: 'ok',
            consecutiveFailures: 0,
          },
          '2026-12-09T00:00:00.000Z',
          caught,
        );
        expect(state?.status).toBe('error');
        expect(state?.quarantined).toBe(true);
        expect(state?.quarantineReason).toBe(reason);
      } finally {
        rmSync(tmp, {recursive: true, force: true});
      }
    },
    60_000,
  );
});
