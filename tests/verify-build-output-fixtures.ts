import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {idBucketPrefixBits, listIdBuckets} from '../src/core/id-buckets.js';

/** Writes a fixture file, creating parent directories as needed. */
export function writeBuildFixtureFile(
  root: string,
  rel: string,
  content: string | Buffer,
): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), {recursive: true});
  fs.writeFileSync(full, content);
}

/** Creates a valid Build Output v1 tree with private R2 artifacts outside static assets. */
export function makeValidBuildOutputFixtures(
  tempDirs: string[],
  opts?: {readonly idBucketCount?: number},
): {
  workerDir: string;
  privateDataDir: string;
} {
  const idBucketCount = opts?.idBucketCount ?? 256;
  const workerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-output-'));
  const privateDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-r2-'));
  tempDirs.push(workerDir, privateDataDir);

  writeBuildFixtureFile(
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

  writeBuildFixtureFile(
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
    writeBuildFixtureFile(workerDir, `assets/${rel}`, 'ok');
  }

  writeBuildFixtureFile(
    workerDir,
    'assets/sitemap.xml',
    '<urlset><url><loc>https://waitgrade.org/trip/sf-caltrain/san-jose</loc></url></urlset>',
  );

  const manifestFiles: Record<string, {sha256: string}> = {};
  const writePublicDataFile = (rel: string, content: string | Buffer): void => {
    writeBuildFixtureFile(workerDir, `assets/data/v1/${rel}`, content);
    manifestFiles[rel] = {sha256: 'abc'};
  };
  const writePrivateDataFile = (
    rel: string,
    content: string | Buffer,
  ): void => {
    writeBuildFixtureFile(privateDataDir, rel, content);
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
  const agencyUuid = '0000000001001000000000000w';
  const lineUuid = '0000000001001000000000001g';
  const usoakUuid = '00000000010010000000000104';
  writePublicDataFile(
    'entity-index.json',
    JSON.stringify({
      schemaVersion: 1,
      agencies: {[agencyUuid]: {feedId: 'caltrain', aliases: ['caltrain']}},
      agencyAliases: {caltrain: agencyUuid},
      lines: {
        [lineUuid]: {
          feedId: 'caltrain',
          lineSlug: 'mainline',
          agencyId: agencyUuid,
          aliases: ['caltrain/mainline'],
        },
      },
      lineAliases: {'caltrain/mainline': lineUuid},
      locations: {
        [usoakUuid]: {city: 'Oakland, CA', locode: 'usoak', aliases: ['usoak']},
      },
      locationAliases: {usoak: usoakUuid},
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
      feeds: [{id: 'caltrain', entityId: agencyUuid}],
      curated: [],
      regions: [{id: 'bay-area'}],
    }),
  );
  writePublicDataFile(
    `agencies/${agencyUuid}.json`,
    JSON.stringify({
      entityId: agencyUuid,
      feedId: 'caltrain',
      lines: [
        {
          entityId: lineUuid,
          lineSlug: 'mainline',
          hubsWdGrade: 'B',
          hubsWeGrade: 'C',
          floorWdGrade: 'C',
          floorWeGrade: 'D',
        },
      ],
    }),
  );
  writePublicDataFile(
    `locations/${usoakUuid}.json`,
    JSON.stringify({entityId: usoakUuid, locationSlug: usoakUuid}),
  );
  writePublicDataFile(
    'changelog.json',
    JSON.stringify({schemaVersion: 1, days: []}),
  );
  writePublicDataFile('feed-routes.json', JSON.stringify({}));
  writePublicDataFile(
    'meta.json',
    JSON.stringify({
      schemaVersion: 3,
      idBucketCount,
      idBucketPrefixBits: idBucketPrefixBits(idBucketCount),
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
  for (const hex of listIdBuckets(idBucketCount)) {
    writePublicDataFile(`ids/${hex}.json`, '{}');
  }
  const manifestJson = JSON.stringify({files: manifestFiles});
  writeBuildFixtureFile(
    workerDir,
    'assets/data/v1/manifest.json',
    manifestJson,
  );
  writeBuildFixtureFile(privateDataDir, 'manifest.json', manifestJson);

  return {workerDir, privateDataDir};
}
