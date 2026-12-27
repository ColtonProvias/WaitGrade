import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {type ExportedCueConfig} from '../scripts/verify-build-data.js';
import {verifyBuildOutput} from '../scripts/verify-build-output.js';

const tempDirs: string[] = [];

const SAMPLE_CFG: ExportedCueConfig = {
  feeds: [{id: 'caltrain'}],
  curated: [{id: 'bench-line'}],
  regionMeta: {'bay-area': {}},
};

function writeFile(root: string, rel: string, content: string | Buffer): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), {recursive: true});
  fs.writeFileSync(full, content);
}

function makeValidFixtures(): {workerDir: string; privateDataDir: string} {
  const workerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-output-'));
  const privateDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-r2-'));
  tempDirs.push(workerDir, privateDataDir);

  writeFile(
    workerDir,
    'worker.config.json',
    JSON.stringify({
      name: 'waitgrade-web',
      workersDev: false,
      previewUrls: false,
      cache: {enabled: true},
      observability: {
        enabled: true,
        logs: {enabled: true},
        traces: {enabled: true},
      },
      env: {
        ASSETS: {type: 'assets'},
        DATA_BUCKET: {type: 'r2', name: 'waitgrade-snapshots'},
      },
      domains: ['waitgrade.org', {hostname: 'www.waitgrade.org'}],
      manifest: {
        modules: {
          '_astro/waitgrade_wasm_bg.wasm': {type: 'wasm'},
        },
      },
    }),
  );

  writeFile(
    workerDir,
    'bundle/_astro/waitgrade_wasm_bg.wasm',
    Buffer.from('0061736d', 'hex'),
  );

  const staticFiles = [
    '_headers',
    '_redirects',
    'robots.txt',
    'index.html',
    'agencies/index.html',
    'about/index.html',
    'methodology/index.html',
    'terms/index.html',
    'spec/index.html',
    'design/index.html',
    'explore/index.html',
  ];
  for (const rel of staticFiles) {
    writeFile(workerDir, `assets/${rel}`, 'ok');
  }

  writeFile(
    workerDir,
    'assets/sitemap.xml',
    '<urlset><url><loc>https://waitgrade.org/trip/sf-caltrain/san-jose</loc></url></urlset>',
  );

  const manifestFiles: Record<string, {sha256: string}> = {};
  const writePublicDataFile = (rel: string, content: string | Buffer): void => {
    writeFile(workerDir, `assets/data/v1/${rel}`, content);
    manifestFiles[rel] = {sha256: 'abc'};
  };
  const writePrivateDataFile = (
    rel: string,
    content: string | Buffer,
  ): void => {
    writeFile(privateDataDir, rel, content);
    manifestFiles[rel] = {sha256: 'abc'};
  };

  writePrivateDataFile(
    'index.json',
    JSON.stringify({
      stations: [{slug: 'sf-caltrain'}],
      feedMeta: {caltrain: {}},
      featuredTrips: [{originSlug: 'sf-caltrain', destSlug: 'san-jose'}],
    }),
  );
  writePrivateDataFile('registry.capnp.bin', Buffer.from([1, 2, 3]));
  writePrivateDataFile('transfers/bay-area.capnp.bin', Buffer.from([1]));
  writePrivateDataFile('transfers/cross-region.capnp.bin', Buffer.from([1]));
  writePrivateDataFile('feeds/caltrain.schedule.capnp.bin', Buffer.from([1]));

  writePublicDataFile(
    'client-index.json',
    JSON.stringify({
      totalStationCount: 1,
      stations: [{slug: 'sf-caltrain'}],
      regions: {
        'bay-area': {
          searchFile: 'search/bay-area.json',
          stationCount: 1,
        },
      },
    }),
  );
  writePublicDataFile(
    'search/bay-area.json',
    JSON.stringify({region: 'bay-area', stations: [{slug: 'sf-caltrain'}]}),
  );
  writePublicDataFile(
    'entity-index.json',
    JSON.stringify({
      schemaVersion: 1,
      agencies: {caltrain: {}},
      lines: {'caltrain/mainline': {}},
    }),
  );
  writePublicDataFile(
    'geo/index.json',
    JSON.stringify({
      regions: {
        'bay-area': {
          stopsFile: 'geo/bay-area.stops.json',
          stopCount: 1,
          placesFile: 'geo/bay-area.places.json',
        },
      },
    }),
  );
  writePublicDataFile(
    'geo/bay-area.stops.json',
    JSON.stringify({
      region: 'bay-area',
      stops: [{slug: 'sf-caltrain', lat: 37.776, lon: -122.394, wdHEff: 12}],
    }),
  );
  writePublicDataFile(
    'geo/bay-area.places.json',
    JSON.stringify({
      region: 'bay-area',
      places: [{key: 'sf', lat: 37.7749, lon: -122.4194}],
    }),
  );
  writePublicDataFile(
    'agencies.json',
    JSON.stringify({
      feeds: [{id: 'caltrain'}],
      curated: [{id: 'bench-line'}],
      regions: [{id: 'bay-area'}],
    }),
  );
  writePublicDataFile(
    'agencies/caltrain.json',
    JSON.stringify({feedId: 'caltrain', lines: [{lineSlug: 'mainline'}]}),
  );
  writePublicDataFile(
    'lines/caltrain/mainline.json',
    JSON.stringify({lineSlug: 'mainline', stops: []}),
  );
  writePublicDataFile('locations/usoak.json', JSON.stringify({id: 'usoak'}));
  writePublicDataFile(
    'changelog.json',
    JSON.stringify({schemaVersion: 1, days: []}),
  );
  writePublicDataFile('feed-routes.json', JSON.stringify({}));
  writePublicDataFile(
    'meta.json',
    JSON.stringify({
      schemaVersion: 3,
      idBucketCount: 64,
      transferRegions: ['bay-area', 'cross-region'],
    }),
  );
  writePublicDataFile(
    'station-importance.json',
    JSON.stringify({
      schemaVersion: 1,
      stations: {'sf-caltrain': {isFeatured: true, serviceCount: 3}},
    }),
  );
  writePublicDataFile(
    'featured-trips.json',
    JSON.stringify({
      schemaVersion: 1,
      keys: ['sf-caltrain__san-jose'],
    }),
  );
  for (let b = 0; b < 64; b++) {
    writePublicDataFile(`ids/${b.toString(16).padStart(2, '0')}.json`, '{}');
  }
  const manifestJson = JSON.stringify({files: manifestFiles});
  writeFile(workerDir, 'assets/data/v1/manifest.json', manifestJson);
  writeFile(privateDataDir, 'manifest.json', manifestJson);

  return {workerDir, privateDataDir};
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
      lineReportCount: 1,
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
    ).toEqual({feedCount: 1, lineReportCount: 1});
  });

  it('rejects private index.json exceeding 64 MiB', () => {
    const {workerDir, privateDataDir} = makeValidFixtures();
    fs.truncateSync(
      path.join(privateDataDir, 'index.json'),
      64 * 1024 * 1024 + 1,
    );
    expect(() =>
      verifyBuildOutput({workerDir, privateDataDir, cfg: SAMPLE_CFG}),
    ).toThrow(/index\.json exceeds 64 MiB limit/);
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
});
