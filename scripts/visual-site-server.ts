import {type ChildProcess, execFileSync, spawn} from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {getPlatformProxy} from 'wrangler';
import {
  VISUAL_AGENCIES,
  VISUAL_AGENCY_REPORTS,
  VISUAL_CHANGELOG,
  VISUAL_CLIENT_SITE_INDEX,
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
import {writeChangelogAtomXml} from './changelog-rss.js';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';

const DEFAULT_PORT = 8789;

function writeJsonFile(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), {recursive: true});
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
}

function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function writeVisualDataFixtures(visualDataDir: string): void {
  rmSync(visualDataDir, {recursive: true, force: true});
  mkdirSync(visualDataDir, {recursive: true});

  writeJsonFile(join(visualDataDir, 'index.json'), VISUAL_SITE_INDEX);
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

async function seedVisualR2(
  wranglerCfgPath: string,
  r2Dir: string,
  visualDataDir: string,
): Promise<void> {
  rmSync(r2Dir, {recursive: true, force: true});
  mkdirSync(r2Dir, {recursive: true});

  const proxy = await getPlatformProxy<Env>({
    configPath: wranglerCfgPath,
    remoteBindings: false,
    persist: {path: join(r2Dir, 'v3')},
  });

  try {
    const bucket = proxy.env.DATA_BUCKET;
    if (!bucket) {
      throw new Error(
        'Missing DATA_BUCKET binding in dist-visual wrangler.json',
      );
    }
    const files = collectFiles(visualDataDir);
    for (const abs of files) {
      const rel = relative(visualDataDir, abs).replace(/\\/g, '/');
      const contentType = rel.endsWith('.bin')
        ? 'application/octet-stream'
        : 'application/json';
      await bucket.put(`v1/${rel}`, readFileSync(abs), {
        httpMetadata: {contentType},
      });
    }
    console.log(`[visual-site] Seeded ${files.length} fixture R2 objects.`);
  } finally {
    await proxy.dispose();
  }
}

/**
 * Builds Astro into `dist-visual/` using frozen visual fixture snapshots, seeds
 * local Miniflare R2 storage, and launches `wrangler dev` for full-page visual tests.
 */
export async function startVisualSiteServer(
  port = DEFAULT_PORT,
): Promise<void> {
  const visualDataDir = join(REPO_ROOT, '.cache', 'visual-data');
  const r2Dir = join(REPO_ROOT, '.cache', 'visual-r2');
  const distVisualDir = join(REPO_ROOT, 'dist-visual');
  const clientDataDir = join(distVisualDir, 'client', 'data', 'v1');
  const changesXmlPath = join(distVisualDir, 'client', 'changes.xml');
  const wranglerCfgPath = join(distVisualDir, 'server', 'wrangler.json');

  console.log('[visual-site] Writing deterministic fixture snapshots...');
  writeVisualDataFixtures(visualDataDir);

  rmSync(distVisualDir, {recursive: true, force: true});
  console.log('[visual-site] Building Astro site into dist-visual/...');
  execFileSync('npx', ['astro', 'build', '--outDir', 'dist-visual'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      WAITGRADE_DATA_DIR: visualDataDir,
      WAITGRADE_NOW_ISO: VISUAL_FIXED_NOW_ISO,
    },
  });

  if (!existsSync(wranglerCfgPath)) {
    throw new Error(`Missing built Wrangler config at ${wranglerCfgPath}`);
  }

  rmSync(clientDataDir, {recursive: true, force: true});
  cpSync(visualDataDir, clientDataDir, {recursive: true});
  writeChangelogAtomXml(visualDataDir, changesXmlPath, false);

  await seedVisualR2(wranglerCfgPath, r2Dir, visualDataDir);

  console.log(
    `[visual-site] Starting wrangler dev on http://127.0.0.1:${port}...`,
  );
  const child: ChildProcess = spawn(
    'npx',
    [
      'wrangler',
      'dev',
      '--config',
      wranglerCfgPath,
      '--persist-to',
      r2Dir,
      '--port',
      String(port),
      '--ip',
      '127.0.0.1',
      '--var',
      `WAITGRADE_NOW_ISO:${VISUAL_FIXED_NOW_ISO}`,
    ],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: 'false',
      },
    },
  );

  let exiting = false;
  const terminateChild = (signal: NodeJS.Signals) => {
    if (exiting) {
      return;
    }
    exiting = true;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  };

  process.on('SIGINT', () => terminateChild('SIGINT'));
  process.on('SIGTERM', () => terminateChild('SIGTERM'));

  await new Promise<void>((resolvePromise, rejectPromise) => {
    child.on('error', rejectPromise);
    child.on('exit', (code) => {
      if (exiting || code === 0 || code === null) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`wrangler dev exited with status ${code}`));
      }
    });
  });
}

const portArg = takeArg(process.argv.slice(2), '--port');
const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;
const targetPort =
  Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;

await startVisualSiteServer(targetPort);
