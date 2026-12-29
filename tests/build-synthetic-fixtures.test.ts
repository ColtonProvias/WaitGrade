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
import {describe, expect, it} from 'vitest';
import {
  buildSyntheticFixtures,
  resolvePrebuiltCompilerBinary,
  writeSyntheticInputs,
} from '../scripts/build-synthetic-fixtures.js';
import {
  SYNTHETIC_FEED_IDS,
  SYNTHETIC_REGION_ID,
  SYNTHETIC_TARGET_DATE,
  buildSyntheticExportedConfig,
  buildSyntheticFeedFiles,
  buildZipArchive,
} from '../scripts/synthetic-gtfs-data.js';

describe('synthetic GTFS data generator', () => {
  it('builds deterministic ZIP archives with fixed headers and CRC-32', () => {
    const files = {'b.txt': 'hello\n', 'a.txt': 'world\n'};
    const first = buildZipArchive(files);
    const second = buildZipArchive(files);
    expect(first.equals(second)).toBe(true);
    expect(first.readUInt32LE(0)).toBe(0x04034b50);
  });

  it('produces exported config matching CUE schema without legacy registry fields', () => {
    const cfg = buildSyntheticExportedConfig(SYNTHETIC_TARGET_DATE) as {
      targetDate: string;
      regionMeta: Record<string, unknown>;
      cityRollupRules: Record<string, Record<string, string>>;
      feeds: Array<{id: string; mode: string}>;
      regions: Array<{
        region: string;
        crosswalks: Array<{code: string; aliases: string[]}>;
        featuredTrips: Array<{origin: string; dest: string}>;
      }>;
      transfers: Array<{fromFeed: string; toFeed: string; walkMin: number}>;
    };

    expect(cfg.targetDate).toBe(SYNTHETIC_TARGET_DATE);
    expect(Object.keys(cfg.regionMeta)).toEqual([SYNTHETIC_REGION_ID]);
    expect('cityLocodeMap' in cfg).toBe(false);
    expect(cfg.cityRollupRules).toEqual({});
    expect(cfg.feeds.map((f) => f.id)).toEqual([...SYNTHETIC_FEED_IDS]);
    expect(cfg.regions[0].region).toBe(SYNTHETIC_REGION_ID);
    expect(cfg.regions[0].crosswalks[1].aliases).toContain('beta-legacy');
    expect(cfg.transfers[0]).toMatchObject({
      fromFeed: 'syn-rail',
      toFeed: 'syn-metro',
    });
    expect('registryMetros' in cfg).toBe(false);
    expect('registryAgencies' in cfg).toBe(false);
  });

  it('includes local, skip-stop express, weekend-only stop, 24/7 metro, and bus-only stop', () => {
    const feeds = buildSyntheticFeedFiles();
    expect(feeds['syn-rail']['routes.txt']).toContain('SR_EXP');
    expect(feeds['syn-rail']['stops.txt']).toContain('SR4,Meadow Park');
    expect(feeds['syn-rail']['stop_times.txt']).toContain('SR4');
    expect(feeds['syn-rail']['stop_times.txt']).not.toMatch(/sr_loc_WD.*SR4/);
    expect(feeds['syn-metro']['stop_times.txt']).toContain('00:00:00');
    expect(feeds['syn-metro']['stop_times.txt']).toContain('23:40:00');
    expect(feeds['syn-bus']['stops.txt']).toContain('SB2,Oak Ridge Stop');
  });
});

describe('buildSyntheticFixtures', () => {
  it('fails loudly instead of invoking cargo build when no prebuilt compiler exists', () => {
    expect(() => resolvePrebuiltCompilerBinary({}, () => false)).toThrow(
      /Prebuilt gtfs-compiler binary not found/,
    );
  });

  it('writes zip archives and exported-config.json into cacheDir', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-syn-inputs-'));
    try {
      const {configPath, feedsDir} = writeSyntheticInputs(root);
      expect(existsSync(configPath)).toBe(true);
      for (const feedId of SYNTHETIC_FEED_IDS) {
        expect(existsSync(join(feedsDir, `${feedId}.zip`))).toBe(true);
      }
      const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as {
        feeds: unknown[];
      };
      expect(parsed.feeds).toHaveLength(3);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('supports --shard-only without touching outDir', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-syn-shard-'));
    try {
      const cacheDir = join(root, 'cache');
      const publicDir = join(root, 'public-v1');
      const shardOutPath = join(root, 'shards', 'syn-rail.schedule.capnp.bin');
      mkdirSync(publicDir, {recursive: true});
      writeFileSync(join(publicDir, 'sentinel.txt'), 'keep');

      let capturedArgs: readonly string[] = [];
      const result = buildSyntheticFixtures({
        shardOnly: true,
        cacheDir,
        outDir: publicDir,
        shardOutPath,
        compilerBin: '/bin/fake-compiler',
        runCompiler: (_bin, args) => {
          capturedArgs = args;
          const outIdx = args.indexOf('--out');
          const out = args[outIdx + 1];
          mkdirSync(join(out, 'feeds'), {recursive: true});
          writeFileSync(
            join(out, 'feeds', 'syn-rail.schedule.capnp.bin'),
            Buffer.from([1, 2, 3, 4]),
          );
        },
      });

      expect(result.shardOnly).toBe(true);
      expect(result.outDir).toBeNull();
      expect(capturedArgs).toContain('compile');
      expect(existsSync(shardOutPath)).toBe(true);
      expect(readFileSync(join(publicDir, 'sentinel.txt'), 'utf8')).toBe(
        'keep',
      );
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('populates outDir, shardOutPath, and baseline changelog in full mode', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-syn-full-'));
    try {
      const cacheDir = join(root, 'cache');
      const outDir = join(root, 'public-v1');
      const shardOutPath = join(root, 'shards', 'syn-rail.schedule.capnp.bin');

      const result = buildSyntheticFixtures({
        shardOnly: false,
        cacheDir,
        outDir,
        shardOutPath,
        compilerBin: '/bin/fake-compiler',
        runCompiler: (_bin, args) => {
          const outIdx = args.indexOf('--out');
          const out = args[outIdx + 1];
          mkdirSync(join(out, 'feeds'), {recursive: true});
          writeFileSync(
            join(out, 'feeds', 'syn-rail.schedule.capnp.bin'),
            Buffer.from([9, 8, 7]),
          );
        },
      });

      expect(result.outDir).toBe(outDir);
      expect(existsSync(shardOutPath)).toBe(true);
      expect(existsSync(join(outDir, 'changelog.json'))).toBe(true);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('writes admin-boundaries.json in GeoJSON [lon, lat] format and passes --boundaries to compiler', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-syn-boundaries-'));
    try {
      const cacheDir = join(root, 'cache');
      const outDir = join(root, 'public-v1');
      const shardOutPath = join(root, 'shards', 'syn-rail.schedule.capnp.bin');
      let capturedArgs: readonly string[] = [];

      buildSyntheticFixtures({
        shardOnly: true,
        cacheDir,
        outDir,
        shardOutPath,
        compilerBin: '/bin/fake-compiler',
        runCompiler: (_bin, args) => {
          capturedArgs = args;
          const outIdx = args.indexOf('--out');
          const out = args[outIdx + 1];
          mkdirSync(join(out, 'feeds'), {recursive: true});
          writeFileSync(
            join(out, 'feeds', 'syn-rail.schedule.capnp.bin'),
            Buffer.from([1, 2, 3]),
          );
        },
      });

      const boundariesIdx = capturedArgs.indexOf('--boundaries');
      const boundariesPath = capturedArgs[boundariesIdx + 1];
      const parsed = JSON.parse(readFileSync(boundariesPath, 'utf8')) as {
        version: number;
        boundaries: Array<{
          wofId: number;
          label: string;
          country: string;
          bbox: [number, number, number, number];
          rings: number[][][][];
        }>;
      };

      expect(boundariesIdx).toBeGreaterThan(-1);
      expect(parsed.version).toBe(1);
      expect(parsed.boundaries.length).toBeGreaterThanOrEqual(2);
      expect(parsed.boundaries[0].rings[0][0][0][0]).toBeLessThan(-100);
      expect(parsed.boundaries[0].rings[0][0][0][1]).toBeGreaterThan(30);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });
});
