import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {SYNC_BASE_FEED} from './incremental-sync-fixtures.js';
import {resolveCompilerBinary} from '../scripts/lib/cli-utils.js';
import {
  checkShardVersionsBatch,
  computeJitteredMaxAgeDays,
  parseMaxAgeDaysArg,
  runIsolatedConcurrentLoop,
  runWithPerHostConcurrency,
  stageExistingShards,
  summarizeRegistryDiffOutput,
} from '../scripts/refresh-feeds-concurrency.js';
import {computeFeedConfigSha256} from '../scripts/refresh-feeds.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, {recursive: true, force: true});
  }
});

describe('resolveCompilerBinary (Contract #2)', () => {
  it('prefers WAITGRADE_GTFS_COMPILER, then target/release-cli, then CI target/release, else builds release-cli', () => {
    const repo = '/fake/repo';
    const cliBin = join(repo, 'target', 'release-cli', 'gtfs-compiler');
    const relBin = join(repo, 'target', 'release', 'gtfs-compiler');
    const explicitBin = '/custom/bin/gtfs-compiler';

    expect(
      resolveCompilerBinary(false, {
        repoRoot: repo,
        env: {CI: 'true', WAITGRADE_GTFS_COMPILER: explicitBin},
        exists: (p) => p === explicitBin,
        build: () => {
          throw new Error('should not build');
        },
      }),
    ).toBe(explicitBin);

    expect(
      resolveCompilerBinary(false, {
        repoRoot: repo,
        env: {CI: 'true'},
        exists: (p) => p === cliBin || p === relBin,
        build: () => {
          throw new Error('should not build');
        },
      }),
    ).toBe(cliBin);

    expect(
      resolveCompilerBinary(false, {
        repoRoot: repo,
        env: {CI: 'true'},
        exists: (p) => p === relBin,
        build: () => {
          throw new Error('should not build');
        },
      }),
    ).toBe(relBin);

    let built = false;
    expect(
      resolveCompilerBinary(false, {
        repoRoot: repo,
        env: {CI: 'true'},
        exists: (p) => built && p === cliBin,
        build: () => {
          built = true;
        },
      }),
    ).toBe(cliBin);
    expect(built).toBe(true);

    let rebuilt = false;
    expect(
      resolveCompilerBinary(true, {
        repoRoot: repo,
        env: {CI: 'true'},
        exists: (p) => p === cliBin,
        build: () => {
          rebuilt = true;
        },
      }),
    ).toBe(cliBin);
    expect(rebuilt).toBe(true);
  });
});

describe('refresh-feeds concurrency, jitter, batch shard checks & diff capping', () => {
  it('deterministically jitters maxAgeDays in [14, 20] and parses --max-age-days overrides', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const feedId = `feed-${i}`;
      const a = computeJitteredMaxAgeDays(feedId);
      const b = computeJitteredMaxAgeDays(feedId);
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(14);
      expect(a).toBeLessThanOrEqual(20);
      seen.add(a);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);

    expect(parseMaxAgeDaysArg([])).toBeUndefined();
    expect(parseMaxAgeDaysArg(['--max-age-days', '21'])).toBe(21);
    expect(parseMaxAgeDaysArg(['--max-age-days=7'])).toBe(7);
    expect(() => parseMaxAgeDaysArg(['--max-age-days', '0'])).toThrow(
      /Invalid --max-age-days/,
    );
    expect(() => parseMaxAgeDaysArg(['--max-age-days'])).toThrow(
      /requires a positive number/,
    );
  });

  it('serializes same-host fetches while running distinct hosts concurrently and sorts failures deterministically', async () => {
    const items = [
      {id: 'a1', url: 'https://shared.example.com/1.zip'},
      {id: 'b1', url: 'https://other1.example.com/1.zip'},
      {id: 'a2', url: 'https://shared.example.com/2.zip'},
      {id: 'c1', url: 'https://other2.example.com/1.zip'},
      {id: 'a3', url: 'https://shared.example.com/3.zip'},
    ];
    const activeByHost = new Map<string, number>();
    let maxPerHost = 0;
    let activeGlobal = 0;
    let maxGlobal = 0;
    const sharedOrder: string[] = [];

    const failures = await runWithPerHostConcurrency(items, 3, async (item) => {
      const host = new URL(item.url).host;
      activeGlobal++;
      maxGlobal = Math.max(maxGlobal, activeGlobal);
      const hostCount = (activeByHost.get(host) ?? 0) + 1;
      activeByHost.set(host, hostCount);
      maxPerHost = Math.max(maxPerHost, hostCount);
      if (host === 'shared.example.com') {
        sharedOrder.push(item.id);
      }
      await new Promise((r) => setTimeout(r, 15));
      activeByHost.set(host, (activeByHost.get(host) ?? 1) - 1);
      activeGlobal--;
      if (item.id === 'a2' || item.id === 'c1') {
        throw new Error(`boom-${item.id}`);
      }
    });

    expect(maxPerHost).toBe(1);
    expect(maxGlobal).toBeGreaterThanOrEqual(2);
    expect(sharedOrder).toEqual(['a1', 'a2', 'a3']);
    expect(failures.map((f) => f.feedId)).toEqual(['a2', 'c1']);
  });

  it('bounds compile loop concurrency and preserves deterministic failure order', async () => {
    let active = 0;
    let peak = 0;
    const failures = await runIsolatedConcurrentLoop(
      [{id: 'f0'}, {id: 'f1'}, {id: 'f2'}, {id: 'f3'}, {id: 'f4'}],
      2,
      async (item) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, item.id === 'f0' ? 25 : 5));
        active--;
        if (item.id === 'f0' || item.id === 'f3') {
          throw new Error(item.id);
        }
      },
    );
    expect(peak).toBeLessThanOrEqual(2);
    expect(failures.map((f) => f.feedId)).toEqual(['f0', 'f3']);
  });

  it('batches check-shard-version in a single spawn and falls back cleanly for legacy binaries', () => {
    const calls: string[][] = [];
    const map = checkShardVersionsBatch(
      '/bin/gtfs-compiler',
      ['/a', '/b', '/c'],
      {
        exists: (p) => p !== '/c',
        exec: (_bin, args) => {
          calls.push([...args]);
          return JSON.stringify({
            expected: 3,
            results: {
              '/a': {version: 3, current: true},
              '/b': {version: 2, current: false},
            },
          });
        },
      },
    );
    expect(calls).toEqual([['check-shard-version', '--batch', '/a', '/b']]);
    expect(map.get('/a')).toBe(true);
    expect(map.get('/b')).toBe(false);
    expect(map.get('/c')).toBe(false);

    const legacyCalls: string[][] = [];
    const fallbackMap = checkShardVersionsBatch(
      '/bin/gtfs-compiler',
      ['/a', '/b'],
      {
        exists: () => true,
        exec: (_bin, args) => {
          legacyCalls.push([...args]);
          if (args.includes('--batch')) {
            throw new Error('usage error');
          }
          if (args[1] === '/b') {
            throw new Error('stale');
          }
          return '3\n';
        },
      },
    );
    expect(legacyCalls).toHaveLength(3);
    expect(fallbackMap.get('/a')).toBe(true);
    expect(fallbackMap.get('/b')).toBe(false);
  });

  it('copies only .schedule.capnp.bin shards when deferred staging is invoked and caps large registry diffs', () => {
    const dir = makeTempDir('waitgrade-stage-');
    const src = join(dir, 'feeds');
    const dst = join(dir, 'staging-feeds');
    mkdirSync(src, {recursive: true});
    writeFileSync(join(src, 'bart.schedule.capnp.bin'), 'shard-bytes');
    writeFileSync(join(src, 'ignore.json'), '{}');

    expect(existsSync(dst)).toBe(false);
    expect(stageExistingShards(src, dst)).toBe(1);
    expect(existsSync(join(dst, 'bart.schedule.capnp.bin'))).toBe(true);
    expect(existsSync(join(dst, 'ignore.json'))).toBe(false);

    const dumpPath = join(dir, 'registry-diff.log');
    const bigDiff = Array.from({length: 120}, (_, i) => `line-${i}`).join('\n');
    const summarized = summarizeRegistryDiffOutput(bigDiff, {
      maxLines: 20,
      previewLines: 10,
      dumpPath,
    });
    expect(summarized.split('\n')).toHaveLength(11);
    expect(summarized).toContain('110 more line(s) omitted');
    expect(readFileSync(dumpPath, 'utf-8').trim()).toBe(bigDiff);
  });

  it('includes frequentBuses, transferClass, and minGuaranteedConnMin in computeFeedConfigSha256', () => {
    const baseFeed = {...SYNC_BASE_FEED, agency: 'la-metro'};
    const baseSha = computeFeedConfigSha256(baseFeed);
    const freqBusSha = computeFeedConfigSha256({
      ...baseFeed,
      frequentBuses: {
        enabled: true,
        minWeekdayTripsPerDir: 45,
        maxDaytimeHeadwayMin: 15,
        daytimeStartMin: 420,
        daytimeEndMin: 1140,
        oppositeSidePairMaxMeters: 75,
      },
    });
    const transferClassSha = computeFeedConfigSha256({
      ...baseFeed,
      transferClass: 'reserved-intercity',
    });
    const minConnSha = computeFeedConfigSha256({
      ...baseFeed,
      minGuaranteedConnMin: 30,
    });
    expect(
      new Set([baseSha, freqBusSha, transferClassSha, minConnSha]).size,
    ).toBe(4);
  });
});
