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
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';
import {runLocalWorkerServerUntilSignal} from './local-worker-server.js';

const DEFAULT_PORT = 8789;

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), {recursive: true});
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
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
  for (const [feedId, report] of Object.entries(VISUAL_AGENCY_REPORTS)) {
    writeJsonFile(join(visualDataDir, 'agencies', `${feedId}.json`), report);
  }
  for (const lineReport of Object.values(VISUAL_LINE_REPORTS)) {
    writeJsonFile(
      join(
        visualDataDir,
        'lines',
        lineReport.feedId,
        `${lineReport.lineSlug}.json`,
      ),
      lineReport,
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
    logPrefix: 'visual-site',
  });
}

const portArg = takeArg(process.argv.slice(2), '--port');
const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;
const targetPort =
  Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;

await startVisualSiteServer(targetPort);
