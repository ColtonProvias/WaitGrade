import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {extname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  Miniflare,
  type MiniflareOptions,
  type MiniflareWorkerConfig,
} from 'miniflare';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8788;
const DEFAULT_WORKER_DIR = join(
  REPO_ROOT,
  '.cloudflare',
  'output',
  'v1',
  'workers',
  'default',
);
const R2_SEED_CONCURRENCY = 16;

type ModuleType =
  | 'json'
  | 'text'
  | 'esm'
  | 'cjs'
  | 'python'
  | 'python-requirement'
  | 'wasm'
  | 'data'
  | 'sourcemap';

interface BuildOutputManifest {
  type: 'partial' | 'complete';
  mainModule: string;
  modules?: Record<string, {type: ModuleType}>;
}

interface BuildOutputWorkerConfig {
  name: string;
  compatibilityDate: string;
  compatibilityFlags?: string[];
  cache?: {enabled: boolean; crossVersionCache?: boolean};
  env?: MiniflareWorkerConfig['env'];
  assets?: Record<string, unknown>;
  manifest?: BuildOutputManifest;
}

/** Configuration for launching a local Miniflare v5 server from Build Output v1. */
export interface LocalWorkerServerOptions {
  /** Path to the built Worker directory containing `worker.config.json`, `bundle/`, and `assets/`. */
  workerDir?: string;
  /** Optional snapshot directory whose files are seeded into `DATA_BUCKET` under `v1/*`. */
  dataDir?: string;
  /** Optional persistence directory for local Miniflare R2 storage. */
  persistDir?: string;
  /** Interface address to bind (defaults to `127.0.0.1`). */
  host?: string;
  /** TCP port to listen on (defaults to `8788`). */
  port?: number;
  /** Optional `WAITGRADE_NOW_ISO` text binding override for deterministic dates. */
  nowIso?: string;
  /** Log label prefix for startup and R2 seeding messages. */
  logPrefix?: string;
}

/** Running local Miniflare server handle with guaranteed cleanup. */
export interface LocalWorkerServerHandle {
  /** Bound HTTP URL where the local Worker is accepting requests. */
  url: URL;
  /** Shuts down Miniflare/workerd and removes any temporary persistence directory. */
  dispose: () => Promise<void>;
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

function inferPartialModuleType(filePath: string): ModuleType | undefined {
  const ext = extname(filePath);
  if (ext === '.js' || ext === '.mjs') {
    return 'esm';
  }
  if (ext === '.map') {
    return 'sourcemap';
  }
  return undefined;
}

function loadMiniflareManifest(
  bundleDir: string,
  manifest: BuildOutputManifest,
): NonNullable<MiniflareWorkerConfig['manifest']> {
  const entries: Record<string, {type: ModuleType}> = {};
  if (manifest.type === 'partial') {
    for (const abs of collectFiles(bundleDir)) {
      const type = inferPartialModuleType(abs);
      if (type) {
        const rel = relative(bundleDir, abs).replace(/\\/g, '/');
        entries[rel] = {type};
      }
    }
  }
  if (manifest.modules) {
    for (const [rel, descriptor] of Object.entries(manifest.modules)) {
      entries[rel] = descriptor;
    }
  }
  if (!entries[manifest.mainModule]) {
    throw new Error(
      `Build Output mainModule "${manifest.mainModule}" not found in ${bundleDir}`,
    );
  }

  const modules: NonNullable<MiniflareWorkerConfig['manifest']>['modules'] = {};
  for (const [rel, {type}] of Object.entries(entries)) {
    const abs = join(bundleDir, rel);
    const raw = readFileSync(abs);
    modules[rel] = {
      type,
      contents:
        type === 'wasm' || type === 'data'
          ? new Uint8Array(raw)
          : raw.toString('utf-8'),
    };
  }

  return {
    mainModule: manifest.mainModule,
    modulesRoot: bundleDir,
    modules,
  };
}

function buildWorkerConfig(
  workerDir: string,
  nowIso?: string,
): MiniflareWorkerConfig {
  const configPath = join(workerDir, 'worker.config.json');
  if (!existsSync(configPath)) {
    throw new Error(
      `Missing Build Output worker config at ${configPath} — run \`npm run build\` first.`,
    );
  }
  const raw = JSON.parse(
    readFileSync(configPath, 'utf-8'),
  ) as BuildOutputWorkerConfig;
  const bundleDir = join(workerDir, 'bundle');
  const assetsDir = join(workerDir, 'assets');
  if (!raw.manifest || !existsSync(bundleDir)) {
    throw new Error(`Missing Build Output Worker bundle at ${bundleDir}`);
  }

  const env: NonNullable<MiniflareWorkerConfig['env']> = {
    ...(raw.env ?? {}),
  };
  if (nowIso) {
    env.WAITGRADE_NOW_ISO = {type: 'text', value: nowIso};
  }

  const workerConfig: MiniflareWorkerConfig = {
    name: raw.name,
    compatibilityDate: raw.compatibilityDate,
    compatibilityFlags: raw.compatibilityFlags,
    cache: raw.cache,
    env,
    manifest: loadMiniflareManifest(bundleDir, raw.manifest),
    ...(existsSync(assetsDir)
      ? {
          assets: {
            ...(raw.assets ?? {}),
            directory: assetsDir,
            hasUserWorker: true,
          },
        }
      : {}),
  };

  return workerConfig;
}

async function seedR2Bucket(
  workerConfig: MiniflareWorkerConfig,
  persistDir: string,
  tmpDir: string,
  dataDir: string,
  logPrefix: string,
): Promise<void> {
  const files = collectFiles(dataDir);
  if (files.length === 0) {
    return;
  }

  const seeder = new Miniflare({
    host: DEFAULT_HOST,
    port: 0,
    resourcePersistencePath: persistDir,
    resourceTmpPath: tmpDir,
    telemetry: {enabled: false},
    workers: [{config: workerConfig}],
  } satisfies MiniflareOptions);

  try {
    await seeder.ready;
    const bucket = await seeder.getR2Bucket('DATA_BUCKET');
    let cursor = 0;
    const concurrency = Math.min(R2_SEED_CONCURRENCY, files.length);
    await Promise.all(
      Array.from({length: concurrency}, async () => {
        while (cursor < files.length) {
          const abs = files[cursor++];
          const rel = relative(dataDir, abs).replace(/\\/g, '/');
          const contentType = rel.endsWith('.bin')
            ? 'application/octet-stream'
            : 'application/json';
          await bucket.put(`v1/${rel}`, readFileSync(abs), {
            httpMetadata: {contentType},
          });
        }
      }),
    );
    console.log(
      `[${logPrefix}] Seeded ${files.length} local R2 objects into DATA_BUCKET.`,
    );
  } finally {
    await seeder.dispose();
  }
}

/**
 * Seeds local Miniflare R2 storage (when `dataDir` is provided) and boots a
 * Miniflare v5 HTTP server directly from a Cloudflare Build Output v1 directory.
 */
export async function startLocalWorkerServer(
  options: LocalWorkerServerOptions = {},
): Promise<LocalWorkerServerHandle> {
  const workerDir = resolve(options.workerDir ?? DEFAULT_WORKER_DIR);
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const logPrefix = options.logPrefix ?? 'local-worker';

  const ownedTempRoot = options.persistDir
    ? undefined
    : mkdtempSync(join(tmpdir(), 'waitgrade-miniflare-'));
  const persistDir = resolve(
    options.persistDir ?? join(ownedTempRoot ?? tmpdir(), 'state'),
  );
  const tmpDir = join(ownedTempRoot ?? persistDir, 'tmp');

  const cleanupTemp = (): void => {
    if (ownedTempRoot) {
      rmSync(ownedTempRoot, {recursive: true, force: true});
    }
  };

  let mf: Miniflare | undefined;
  try {
    const workerConfig = buildWorkerConfig(workerDir, options.nowIso);

    if (options.dataDir) {
      const resolvedDataDir = resolve(options.dataDir);
      if (existsSync(resolvedDataDir)) {
        await seedR2Bucket(
          workerConfig,
          persistDir,
          tmpDir,
          resolvedDataDir,
          logPrefix,
        );
      }
    }

    mf = new Miniflare({
      host,
      port,
      resourcePersistencePath: persistDir,
      resourceTmpPath: tmpDir,
      telemetry: {enabled: false},
      workers: [{config: workerConfig}],
    } satisfies MiniflareOptions);

    const url = await mf.ready;
    let disposed = false;
    const dispose = async (): Promise<void> => {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        await mf?.dispose();
      } finally {
        cleanupTemp();
      }
    };

    return {url, dispose};
  } catch (error) {
    if (mf) {
      await mf.dispose().catch(() => undefined);
    }
    cleanupTemp();
    throw error;
  }
}

/**
 * Runs a local Miniflare server until `SIGINT` or `SIGTERM`, ensuring `workerd`
 * is cleanly disposed before exit.
 */
export async function runLocalWorkerServerUntilSignal(
  options: LocalWorkerServerOptions = {},
): Promise<void> {
  const logPrefix = options.logPrefix ?? 'local-worker';
  const handle = await startLocalWorkerServer(options);
  console.log(`[${logPrefix}] Listening on ${handle.url.href}`);

  await new Promise<void>((resolveShutdown) => {
    let shuttingDown = false;
    const shutdown = (signal: NodeJS.Signals): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      console.log(`[${logPrefix}] Received ${signal}, shutting down...`);
      void handle.dispose().finally(() => resolveShutdown());
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const argv = process.argv.slice(2);
  const workerDirArg = takeArg(argv, '--worker-dir');
  const dataDirArg = takeArg(argv, '--data-dir');
  const persistDirArg = takeArg(argv, '--persist-dir');
  const hostArg = takeArg(argv, '--host');
  const portArg = takeArg(argv, '--port');
  const nowIsoArg = takeArg(argv, '--now-iso');
  const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;

  runLocalWorkerServerUntilSignal({
    workerDir: workerDirArg,
    dataDir: dataDirArg,
    persistDir: persistDirArg,
    host: hostArg,
    port:
      Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT,
    nowIso: nowIsoArg,
  }).catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
