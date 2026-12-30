import fs from 'node:fs';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {type ExportedCueConfig} from '../scripts/verify-build-data.js';
import {verifyBuildOutput} from '../scripts/verify-build-output.js';
import {
  makeValidBuildOutputFixtures,
  writeBuildFixtureFile as writeFile,
} from './verify-build-output-fixtures.js';

const tempDirs: string[] = [];

const SAMPLE_CFG: ExportedCueConfig = {
  feeds: [{id: 'caltrain'}],
  regionMeta: {'bay-area': {}},
};

function makeValidFixtures(opts?: {readonly idBucketCount?: number}): {
  workerDir: string;
  privateDataDir: string;
} {
  return makeValidBuildOutputFixtures(tempDirs, opts);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('verifyBuildOutput', () => {
  it('passes for a valid Build Output v1 tree with private artifacts outside assets', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    expect(
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toEqual({
      feedCount: 1,
      lineSummaryCount: 1,
    });
  });

  it('rejects workersDev: true in worker.config.json', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.workersDev = true;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Expected workersDev === false');
  });

  it('rejects omitted workersDev in worker.config.json', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    delete wc.workersDev;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Expected workersDev === false');
  });

  it('rejects previewUrls: true in worker.config.json', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.previewUrls = true;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Expected previewUrls === false');
  });

  it('rejects KV bindings in worker.config.json', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.env.CACHE = {type: 'kv'};
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Expected zero KV bindings');
  });

  it('rejects shadowed dynamic SSR routes', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    writeFile(workerDir, 'assets/changes/index.html', 'shadowed');
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Dynamic SSR route shadowed by static asset');
  });

  it('rejects non-featured trip URLs in sitemap.xml', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    writeFile(
      workerDir,
      'assets/sitemap.xml',
      '<urlset><url><loc>https://waitgrade.org/trip/a/b</loc></url></urlset>',
    );
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Non-featured trip URL in sitemap.xml');
  });

  it('rejects legacy .schedule.json shards', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    writeFile(privateDataDir, 'feeds/caltrain.schedule.json', '{}');
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Unexpected legacy JSON schedule shard present');
  });

  it.each(['stations', 'trips', 'lines'])(
    'rejects retired %s/ directory in assets or private data',
    (retired) => {
      const assetCase = makeValidFixtures();
      writeFile(
        assetCase.workerDir,
        `assets/data/v1/${retired}/old.json`,
        '{}',
      );
      expect(() => verifyBuildOutput({...assetCase, cfg: SAMPLE_CFG})).toThrow(
        /Retired snapshot directory present/,
      );

      const privateCase = makeValidFixtures();
      writeFile(privateCase.privateDataDir, `${retired}/old.json`, '{}');
      expect(() =>
        verifyBuildOutput({...privateCase, cfg: SAMPLE_CFG}),
      ).toThrow(/Retired snapshot directory present/);
    },
  );

  it.each(['stations/old.json', 'trips/a/b.json', 'lines/old.json'])(
    'rejects retired manifest entry %s',
    (rel) => {
      const {workerDir, privateDataDir} = makeValidFixtures();
      const manifestPath = path.join(workerDir, 'assets/data/v1/manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifest.files[rel] = {bytes: 2, sha256: 'abc'};
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      expect(() =>
        verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
      ).toThrow(/Unexpected retired manifest entry/);
    },
  );

  it.each([
    'feeds/caltrain.schedule.capnp.bin',
    'transfers/bay-area.capnp.bin',
    'registry.capnp.bin',
    'index.json',
    'stray/nested.capnp.bin',
  ])('rejects leaked private artifact %s inside assets/data/v1', (rel) => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    writeFile(workerDir, `assets/data/v1/${rel}`, Buffer.from([1]));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/leaked into Static Assets/);
  });

  it('accepts private index.json exceeding 25 MiB when absent from assets', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const indexPath = path.join(privateDataDir, 'index.json');
    const pad = ' '.repeat(25 * 1024 * 1024 + 1024);
    fs.writeFileSync(indexPath, fs.readFileSync(indexPath, 'utf8') + pad);
    expect(
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toEqual({feedCount: 1, lineSummaryCount: 1});
  });

  it('rejects private index.json exceeding 128 MiB', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    fs.truncateSync(
      path.join(privateDataDir, 'index.json'),
      128 * 1024 * 1024 + 1,
    );
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/index\.json exceeds 128 MiB limit/);
  });

  it('rejects any public static asset exceeding 25 MiB', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const oversized = path.join(workerDir, 'assets/oversized.bin');
    fs.writeFileSync(oversized, '');
    fs.truncateSync(oversized, 25 * 1024 * 1024 + 1);
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/Static Asset exceeds 25 MiB limit/);
  });

  it('rejects missing WASM manifest declaration', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.manifest.modules = {};
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow('Missing waitgrade_wasm*.wasm module declaration');
  });

  it('accepts 3-char hex ID buckets when meta.json declares idBucketCount 1024', () => {
    const {workerDir, privateDataDir} = makeValidFixtures({
      idBucketCount: 1024,
    });
    expect(
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toEqual({
      feedCount: 1,
      lineSummaryCount: 1,
    });
  });

  it('rejects a missing partitioned ID bucket beyond index 63 for idBucketCount 256', () => {
    const {workerDir, privateDataDir} = makeValidFixtures({
      idBucketCount: 256,
    });
    fs.rmSync(path.join(workerDir, 'assets/data/v1/ids/ff.json'));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/Missing partitioned ID bucket/);
  });

  it('rejects a missing partitioned ID bucket beyond index 63 for idBucketCount 1024', () => {
    const {workerDir, privateDataDir} = makeValidFixtures({
      idBucketCount: 1024,
    });
    fs.rmSync(path.join(workerDir, 'assets/data/v1/ids/3ff.json'));
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/Missing partitioned ID bucket/);
  });
});
