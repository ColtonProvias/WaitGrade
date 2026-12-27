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

function makeValidWorkerDir(): string {
  const workerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-output-'));
  tempDirs.push(workerDir);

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
  const writeDataFile = (rel: string, content: string | Buffer): void => {
    writeFile(workerDir, `assets/data/v1/${rel}`, content);
    manifestFiles[rel] = {sha256: 'abc'};
  };

  writeDataFile(
    'index.json',
    JSON.stringify({
      stations: [{slug: 'sf-caltrain'}],
      feedMeta: {caltrain: {}},
      featuredTrips: [{originSlug: 'sf-caltrain', destSlug: 'san-jose'}],
    }),
  );
  writeDataFile(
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
  writeDataFile(
    'search/bay-area.json',
    JSON.stringify({region: 'bay-area', stations: [{slug: 'sf-caltrain'}]}),
  );
  writeDataFile(
    'entity-index.json',
    JSON.stringify({
      schemaVersion: 1,
      agencies: {caltrain: {}},
      lines: {'caltrain/mainline': {}},
    }),
  );
  writeDataFile(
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
  writeDataFile(
    'geo/bay-area.stops.json',
    JSON.stringify({
      region: 'bay-area',
      stops: [{slug: 'sf-caltrain', lat: 37.776, lon: -122.394, wdHEff: 12}],
    }),
  );
  writeDataFile(
    'geo/bay-area.places.json',
    JSON.stringify({
      region: 'bay-area',
      places: [{key: 'sf', lat: 37.7749, lon: -122.4194}],
    }),
  );
  writeDataFile(
    'agencies.json',
    JSON.stringify({
      feeds: [{id: 'caltrain'}],
      curated: [{id: 'bench-line'}],
      regions: [{id: 'bay-area'}],
    }),
  );
  writeDataFile(
    'agencies/caltrain.json',
    JSON.stringify({feedId: 'caltrain', lines: [{lineSlug: 'mainline'}]}),
  );
  writeDataFile(
    'lines/caltrain/mainline.json',
    JSON.stringify({lineSlug: 'mainline', stops: []}),
  );
  writeDataFile('locations/usoak.json', JSON.stringify({id: 'usoak'}));
  writeDataFile('changelog.json', JSON.stringify({schemaVersion: 1, days: []}));
  writeDataFile('feed-routes.json', JSON.stringify({}));
  writeDataFile(
    'meta.json',
    JSON.stringify({
      schemaVersion: 3,
      idBucketCount: 64,
      transferRegions: ['bay-area', 'cross-region'],
    }),
  );
  writeDataFile('registry.capnp.bin', Buffer.from([1, 2, 3]));
  writeDataFile('transfers/bay-area.capnp.bin', Buffer.from([1]));
  writeDataFile('transfers/cross-region.capnp.bin', Buffer.from([1]));
  writeDataFile('feeds/caltrain.schedule.capnp.bin', Buffer.from([1]));
  for (let b = 0; b < 64; b++) {
    writeDataFile(`ids/${b.toString(16).padStart(2, '0')}.json`, '{}');
  }
  writeFile(
    workerDir,
    'assets/data/v1/manifest.json',
    JSON.stringify({files: manifestFiles}),
  );

  return workerDir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('verifyBuildOutput', () => {
  it('passes for a valid Build Output v1 tree', () => {
    const workerDir = makeValidWorkerDir();
    expect(verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toEqual({
      feedCount: 1,
      lineReportCount: 1,
    });
  });

  it('rejects workersDev: true in worker.config.json', () => {
    const workerDir = makeValidWorkerDir();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.workersDev = true;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Expected workersDev === false',
    );
  });

  it('rejects omitted workersDev in worker.config.json', () => {
    const workerDir = makeValidWorkerDir();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    delete wc.workersDev;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Expected workersDev === false',
    );
  });

  it('rejects previewUrls: true in worker.config.json', () => {
    const workerDir = makeValidWorkerDir();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.previewUrls = true;
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Expected previewUrls === false',
    );
  });

  it('rejects KV bindings in worker.config.json', () => {
    const workerDir = makeValidWorkerDir();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.env.CACHE = {type: 'kv'};
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Expected zero KV bindings',
    );
  });

  it('rejects shadowed dynamic SSR routes', () => {
    const workerDir = makeValidWorkerDir();
    writeFile(workerDir, 'assets/changes/index.html', 'shadowed');
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Dynamic SSR route shadowed by static asset',
    );
  });

  it('rejects non-featured trip URLs in sitemap.xml', () => {
    const workerDir = makeValidWorkerDir();
    writeFile(
      workerDir,
      'assets/sitemap.xml',
      '<urlset><url><loc>https://waitgrade.org/trip/a/b</loc></url></urlset>',
    );
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Non-featured trip URL in sitemap.xml',
    );
  });

  it('rejects legacy .schedule.json shards', () => {
    const workerDir = makeValidWorkerDir();
    writeFile(workerDir, 'assets/data/v1/feeds/caltrain.schedule.json', '{}');
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Unexpected legacy JSON schedule shard present',
    );
  });

  it('rejects missing WASM manifest declaration', () => {
    const workerDir = makeValidWorkerDir();
    const cfgPath = path.join(workerDir, 'worker.config.json');
    const wc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    wc.manifest.modules = {};
    fs.writeFileSync(cfgPath, JSON.stringify(wc));
    expect(() => verifyBuildOutput({workerDir, cfg: SAMPLE_CFG})).toThrow(
      'Missing waitgrade_wasm*.wasm module declaration',
    );
  });
});
