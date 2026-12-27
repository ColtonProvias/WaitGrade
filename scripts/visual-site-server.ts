import {execFileSync} from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join} from 'node:path';
import {REGION_META} from '../src/core/constants.js';
import {
  ALL_ID_BUCKETS,
  ID_BUCKET_COUNT,
  computeIdBucketHex,
} from '../src/core/id-buckets.js';
import type {EdgeMeta, IdBucketFile} from '../src/core/snapshot-schemas.js';
import type {
  ClientSiteStation,
  LocationPageSnapshot,
} from '../src/core/types.js';
import {
  VISUAL_AGENCIES,
  VISUAL_AGENCY_REPORTS,
  VISUAL_CHANGELOG,
  VISUAL_CLIENT_SITE_INDEX,
  VISUAL_ENTITY_INDEX,
  VISUAL_FIXED_NOW_ISO,
  VISUAL_GEO_INDEX,
  VISUAL_GEO_PLACES,
  VISUAL_GEO_STOPS,
  VISUAL_LINE_REPORTS,
  VISUAL_REGION_SEARCH_FILES,
  VISUAL_SITE_INDEX,
  VISUAL_STATIONS,
  VISUAL_TRIPS,
} from '../tests/visual/fixtures.js';
import {VISUAL_LOCATION_IDS} from '../tests/visual/location-fixtures.js';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';
import {runLocalWorkerServerUntilSignal} from './local-worker-server.js';

const DEFAULT_PORT = 8789;

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), {recursive: true});
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
}

function writeVisualMetaAndBuckets(visualDataDir: string): void {
  const buckets = new Map<string, IdBucketFile>();
  for (const hex of ALL_ID_BUCKETS) {
    buckets.set(hex, {
      schemaVersion: 1,
      bucket: hex,
      stations: {},
      stationAliases: {},
      agencies: {},
      agencyAliases: {},
      lines: {},
      lineAliases: {},
      locations: {},
      locationAliases: {},
    });
  }
  const stationImportance: NonNullable<EdgeMeta['stationImportance']> = {};
  for (const st of VISUAL_SITE_INDEX.stations) {
    const slugLow = st.slug.trim().toLowerCase();
    const stBucket = buckets.get(computeIdBucketHex(slugLow));
    if (stBucket) {
      stBucket.stations[slugLow] = st;
    }
    const aliases = [
      ...(st.aliases ?? []),
      ...(st.id && st.id.toLowerCase() !== slugLow ? [st.id] : []),
    ];
    for (const alias of aliases) {
      const aliasLow = alias.trim().toLowerCase();
      if (!aliasLow || aliasLow === slugLow) {
        continue;
      }
      const b = buckets.get(computeIdBucketHex(aliasLow));
      if (b && !(aliasLow in b.stationAliases)) {
        b.stationAliases[aliasLow] = slugLow;
      }
    }
    if (st.isFeatured || st.services.length >= 2) {
      stationImportance[slugLow] = {
        ...(st.isFeatured ? {isFeatured: true} : {}),
        serviceCount: st.services.length,
      };
    }
  }
  const putAliases = (
    map: Record<string, string> | undefined,
    field: 'agencyAliases' | 'lineAliases' | 'locationAliases',
  ): void => {
    for (const [alias, id] of Object.entries(map ?? {})) {
      const aliasLow = alias.trim().toLowerCase();
      const target = buckets.get(computeIdBucketHex(aliasLow))?.[field];
      if (target && !(aliasLow in target)) {
        target[aliasLow] = id;
      }
    }
  };
  for (const [id, entry] of Object.entries(VISUAL_ENTITY_INDEX.agencies)) {
    const b = buckets.get(computeIdBucketHex(id));
    if (b) {
      b.agencies[id] = entry;
    }
    const feedLow = entry.feedId.trim().toLowerCase();
    const ab = buckets.get(computeIdBucketHex(feedLow));
    if (ab && !(feedLow in ab.agencyAliases)) {
      ab.agencyAliases[feedLow] = id;
    }
  }
  putAliases(VISUAL_ENTITY_INDEX.agencyAliases, 'agencyAliases');
  for (const [id, entry] of Object.entries(VISUAL_ENTITY_INDEX.lines)) {
    const b = buckets.get(computeIdBucketHex(id));
    if (b) {
      b.lines[id] = entry;
    }
    const key = `${entry.feedId}/${entry.lineSlug}`.trim().toLowerCase();
    const lb = buckets.get(computeIdBucketHex(key));
    if (lb && !(key in lb.lineAliases)) {
      lb.lineAliases[key] = id;
    }
  }
  putAliases(VISUAL_ENTITY_INDEX.lineAliases, 'lineAliases');
  for (const [id, entry] of Object.entries(
    VISUAL_ENTITY_INDEX.locations ?? {},
  )) {
    const b = buckets.get(computeIdBucketHex(id));
    if (b?.locations) {
      b.locations[id] = entry;
    }
  }
  putAliases(VISUAL_ENTITY_INDEX.locationAliases, 'locationAliases');

  const slimFeedMeta: EdgeMeta['feedMeta'] = {};
  for (const [id, fm] of Object.entries(VISUAL_SITE_INDEX.feedMeta ?? {})) {
    slimFeedMeta[id] = {
      name: fm.name,
      dates: fm.dates,
      stopCount: fm.stopCount,
      tripCount: fm.tripCount,
      ...(fm.region !== undefined ? {region: fm.region} : {}),
      ...(fm.mode !== undefined ? {mode: fm.mode} : {}),
      ...(fm.feedKind !== undefined ? {feedKind: fm.feedKind} : {}),
      ...(fm.agencyName !== undefined ? {agencyName: fm.agencyName} : {}),
    };
  }

  const meta: EdgeMeta = {
    metaSchemaVersion: 1,
    schemaVersion: 3,
    transferGraphSchemaVersion: 2,
    specVersion: VISUAL_SITE_INDEX.specVersion,
    generatedAt: VISUAL_SITE_INDEX.generatedAt,
    idBucketCount: ID_BUCKET_COUNT,
    idBucketPrefixBits: 31 - Math.clz32(ID_BUCKET_COUNT),
    stationCount: VISUAL_SITE_INDEX.stations.length,
    feedMeta: slimFeedMeta,
    curatedMeta: VISUAL_SITE_INDEX.curatedMeta,
    feedGraph: VISUAL_SITE_INDEX.feedGraph,
  };
  writeJsonFile(join(visualDataDir, 'meta.json'), meta);
  writeJsonFile(join(visualDataDir, 'station-importance.json'), {
    schemaVersion: 1,
    stations: stationImportance,
  });
  writeJsonFile(join(visualDataDir, 'featured-trips.json'), {
    schemaVersion: 1,
    keys: VISUAL_SITE_INDEX.featuredTrips.map(
      (t) => `${t.originSlug}__${t.destSlug}`,
    ),
  });
  for (const [hex, bucket] of buckets) {
    writeJsonFile(join(visualDataDir, 'ids', `${hex}.json`), bucket);
  }
}

function writeVisualDataFixtures(visualDataDir: string): void {
  rmSync(visualDataDir, {recursive: true, force: true});
  mkdirSync(visualDataDir, {recursive: true});

  writeJsonFile(join(visualDataDir, 'index.json'), VISUAL_SITE_INDEX);
  writeJsonFile(join(visualDataDir, 'entity-index.json'), VISUAL_ENTITY_INDEX);
  writeJsonFile(
    join(visualDataDir, 'client-index.json'),
    VISUAL_CLIENT_SITE_INDEX,
  );
  writeJsonFile(join(visualDataDir, 'agencies.json'), VISUAL_AGENCIES);
  writeJsonFile(join(visualDataDir, 'changelog.json'), VISUAL_CHANGELOG);
  writeVisualMetaAndBuckets(visualDataDir);

  for (const [reg, searchFile] of Object.entries(VISUAL_REGION_SEARCH_FILES)) {
    writeJsonFile(
      join(visualDataDir, 'regions', `${reg}.search.json`),
      searchFile,
    );
  }
  writeJsonFile(join(visualDataDir, 'geo', 'index.json'), VISUAL_GEO_INDEX);
  for (const [reg, stopsFile] of Object.entries(VISUAL_GEO_STOPS)) {
    writeJsonFile(join(visualDataDir, 'geo', `${reg}.stops.json`), stopsFile);
  }
  for (const [reg, placesFile] of Object.entries(VISUAL_GEO_PLACES)) {
    writeJsonFile(join(visualDataDir, 'geo', `${reg}.places.json`), placesFile);
  }

  for (const [slug, station] of Object.entries(VISUAL_STATIONS)) {
    writeJsonFile(join(visualDataDir, 'stations', `${slug}.json`), station);
  }
  for (const [key, trip] of Object.entries(VISUAL_TRIPS)) {
    writeJsonFile(join(visualDataDir, 'trips', `${key}.json`), trip);
  }
  for (const report of Object.values(VISUAL_AGENCY_REPORTS)) {
    writeJsonFile(
      join(visualDataDir, 'agencies', `${report.entityId}.json`),
      report,
    );
  }
  for (const lineReport of Object.values(VISUAL_LINE_REPORTS)) {
    writeJsonFile(
      join(visualDataDir, 'lines', `${lineReport.entityId}.json`),
      lineReport,
    );
  }

  const byCitySlug = new Map<string, ClientSiteStation[]>();
  for (const st of VISUAL_SITE_INDEX.stations) {
    if (!st.citySlug) {
      continue;
    }
    const {feedStops: _omit, ...clientSt} = st;
    const list = byCitySlug.get(st.citySlug);
    if (list) {
      list.push(clientSt);
    } else {
      byCitySlug.set(st.citySlug, [clientSt]);
    }
  }
  for (const [legacyKey, matching] of byCitySlug) {
    const entityId = VISUAL_LOCATION_IDS[legacyKey];
    if (!entityId) {
      continue;
    }
    const locMeta = VISUAL_ENTITY_INDEX.locations?.[entityId];
    const stations = [...matching].sort(
      (a, b) =>
        (b.weekdayTrips ?? 0) - (a.weekdayTrips ?? 0) ||
        a.name.localeCompare(b.name),
    );
    const primaryRegionId = stations[0]?.region;
    const primaryRegionLabel = primaryRegionId
      ? (REGION_META[primaryRegionId]?.label ?? primaryRegionId)
      : undefined;
    const snapshot: LocationPageSnapshot = {
      specVersion: VISUAL_SITE_INDEX.specVersion,
      generatedAt: VISUAL_SITE_INDEX.generatedAt,
      entityId,
      locationSlug: entityId,
      city: stations[0]?.city ?? legacyKey,
      ...(locMeta?.locode ? {locode: locMeta.locode} : {}),
      ...(primaryRegionId ? {primaryRegionId} : {}),
      ...(primaryRegionLabel ? {primaryRegionLabel} : {}),
      serviceList: Array.from(
        new Set(stations.flatMap((s) => s.services)),
      ).slice(0, 8),
      stations,
    };
    writeJsonFile(
      join(visualDataDir, 'locations', `${entityId}.json`),
      snapshot,
    );
  }
}

function buildIsolatedVisualOutput(
  visualDataDir: string,
  visualOutputDir: string,
): string {
  const cfOutputDir = join(REPO_ROOT, '.cloudflare', 'output');
  const backupOutputDir = join(
    REPO_ROOT,
    '.cache',
    `visual-cf-output-backup-${process.pid}`,
  );
  const visualDistDir = join(REPO_ROOT, '.cache', 'visual-dist');
  const hadExistingOutput = existsSync(cfOutputDir);

  rmSync(backupOutputDir, {recursive: true, force: true});
  rmSync(visualDistDir, {recursive: true, force: true});
  rmSync(visualOutputDir, {recursive: true, force: true});

  if (hadExistingOutput) {
    mkdirSync(dirname(backupOutputDir), {recursive: true});
    renameSync(cfOutputDir, backupOutputDir);
  }

  try {
    console.log(
      '[visual-site] Building Astro site with deterministic visual fixtures...',
    );
    execFileSync('npx', ['astro', 'build', '--outDir', visualDistDir], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        WAITGRADE_DATA_DIR: visualDataDir,
        WAITGRADE_NOW_ISO: VISUAL_FIXED_NOW_ISO,
        WAITGRADE_FIXTURE_SNAPSHOTS: '1',
      },
    });

    const builtV1Dir = join(cfOutputDir, 'v1');
    if (!existsSync(builtV1Dir)) {
      throw new Error(`Missing Build Output v1 directory at ${builtV1Dir}`);
    }
    mkdirSync(visualOutputDir, {recursive: true});
    renameSync(builtV1Dir, join(visualOutputDir, 'v1'));
  } finally {
    rmSync(cfOutputDir, {recursive: true, force: true});
    rmSync(visualDistDir, {recursive: true, force: true});
    if (hadExistingOutput && existsSync(backupOutputDir)) {
      mkdirSync(dirname(cfOutputDir), {recursive: true});
      renameSync(backupOutputDir, cfOutputDir);
    }
  }

  return join(visualOutputDir, 'v1', 'workers', 'default');
}

/**
 * Builds Astro into an isolated `.cache/visual-output/` Build Output v1 tree
 * using frozen visual fixture snapshots (without disturbing `.cloudflare/output/`),
 * seeds local Miniflare R2 storage, and serves the Worker for full-page visual tests.
 */
export async function startVisualSiteServer(
  port = DEFAULT_PORT,
): Promise<void> {
  const visualDataDir = join(REPO_ROOT, '.cache', 'visual-data');
  const r2Dir = join(REPO_ROOT, '.cache', 'visual-r2');
  const visualOutputDir = join(REPO_ROOT, '.cache', 'visual-output');

  console.log('[visual-site] Writing deterministic fixture snapshots...');
  writeVisualDataFixtures(visualDataDir);

  const visualWorkerDir = buildIsolatedVisualOutput(
    visualDataDir,
    visualOutputDir,
  );
  const assetsDataDir = join(visualWorkerDir, 'assets', 'data', 'v1');
  rmSync(assetsDataDir, {recursive: true, force: true});
  cpSync(visualDataDir, assetsDataDir, {recursive: true});

  rmSync(r2Dir, {recursive: true, force: true});
  mkdirSync(r2Dir, {recursive: true});

  console.log(
    `[visual-site] Starting Miniflare v5 server on http://127.0.0.1:${port}...`,
  );
  await runLocalWorkerServerUntilSignal({
    workerDir: visualWorkerDir,
    dataDir: visualDataDir,
    persistDir: r2Dir,
    port,
    nowIso: VISUAL_FIXED_NOW_ISO,
    fixtureSnapshots: true,
    logPrefix: 'visual-site',
  });
}

const portArg = takeArg(process.argv.slice(2), '--port');
const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;
const targetPort =
  Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;

await startVisualSiteServer(targetPort);
