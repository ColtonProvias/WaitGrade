import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {extname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  Miniflare,
  type MiniflareOptions,
  type MiniflareWorkerConfig,
} from 'miniflare';
import {REPO_ROOT, runWithConcurrency, takeArg} from './lib/cli-utils.js';
import {
  startTcpForwarder,
  type TcpForwarderHandle,
} from './local-worker-tcp-forwarder.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8788;
const DEFAULT_WORKER_DIR = join(
  REPO_ROOT,
  '.cloudflare/output/v1/workers/default',
);
const R2_SEED_CONCURRENCY = 32;

type ManifestConfig = NonNullable<MiniflareWorkerConfig['manifest']>;
type ModuleType = ManifestConfig['modules'][string]['type'];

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
  /** When true, injects `WAITGRADE_FIXTURE_SNAPSHOTS=1` for frozen fixture visual tests. */
  fixtureSnapshots?: boolean;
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
  return ext === '.map' ? 'sourcemap' : undefined;
}

function loadMiniflareManifest(
  bundleDir: string,
  manifest: BuildOutputManifest,
): ManifestConfig {
  const entries: Record<string, {type: ModuleType}> = {};
  if (manifest.type === 'partial') {
    for (const abs of collectFiles(bundleDir)) {
      const type = inferPartialModuleType(abs);
      if (type) {
        entries[relative(bundleDir, abs).replace(/\\/g, '/')] = {type};
      }
    }
  }
  if (manifest.modules) {
    Object.assign(entries, manifest.modules);
  }
  if (!entries[manifest.mainModule]) {
    throw new Error(
      `Build Output mainModule "${manifest.mainModule}" not found in ${bundleDir}`,
    );
  }

  const modules: ManifestConfig['modules'] = {};
  for (const [rel, {type}] of Object.entries(entries)) {
    const raw = readFileSync(join(bundleDir, rel));
    modules[rel] = {
      type,
      contents:
        type === 'wasm' || type === 'data'
          ? new Uint8Array(raw)
          : raw.toString('utf-8'),
    };
  }
  return {mainModule: manifest.mainModule, modulesRoot: bundleDir, modules};
}

function buildWorkerConfig(
  workerDir: string,
  nowIso?: string,
  fixtureSnapshots?: boolean,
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

  const env: NonNullable<MiniflareWorkerConfig['env']> = {...(raw.env ?? {})};
  if (nowIso) {
    env.WAITGRADE_NOW_ISO = {type: 'text', value: nowIso};
  }
  if (fixtureSnapshots === true) {
    env.WAITGRADE_FIXTURE_SNAPSHOTS = {type: 'text', value: '1'};
  }
  return {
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
}

function validateDataDir(dataDir: string): string {
  const trimmed = dataDir.trim();
  if (!trimmed) {
    throw new Error('Explicit dataDir must be a non-empty directory path.');
  }
  const resolved = resolve(trimmed);
  const stats = statSync(resolved, {throwIfNoEntry: false});
  if (!stats) {
    throw new Error(`Snapshot dataDir does not exist: ${resolved}`);
  }
  if (!stats.isDirectory()) {
    throw new Error(`Snapshot dataDir is not a directory: ${resolved}`);
  }
  return resolved;
}

async function seedR2Bucket(
  mf: Miniflare,
  dataDir: string,
  files: readonly string[],
  logPrefix: string,
): Promise<void> {
  const bucket = await mf.getR2Bucket('DATA_BUCKET');
  await runWithConcurrency(files, R2_SEED_CONCURRENCY, async (abs) => {
    const rel = relative(dataDir, abs).replace(/\\/g, '/');
    const contentType = rel.endsWith('.bin')
      ? 'application/octet-stream'
      : 'application/json';
    const body = await readFile(abs);
    await bucket.put(`v1/${rel}`, body, {httpMetadata: {contentType}});
  });
  console.log(
    `[${logPrefix}] Seeded ${files.length} local R2 objects into DATA_BUCKET.`,
  );
}

/**
 * Boots a single Miniflare v5 HTTP server from a Cloudflare Build Output v1 directory,
 * seeding `DATA_BUCKET` before opening the configured listening port so readiness
 * checks never observe partially seeded R2 state.
 */
export async function startLocalWorkerServer(
  options: LocalWorkerServerOptions = {},
): Promise<LocalWorkerServerHandle> {
  const workerDir = resolve(options.workerDir ?? DEFAULT_WORKER_DIR);
  const resolvedDataDir =
    options.dataDir !== undefined
      ? validateDataDir(options.dataDir)
      : undefined;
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
  let forwarder: TcpForwarderHandle | undefined;
  try {
    const workerConfig = buildWorkerConfig(
      workerDir,
      options.nowIso,
      options.fixtureSnapshots,
    );
    const seedFiles = resolvedDataDir ? collectFiles(resolvedDataDir) : [];
    const deferPublicBind = seedFiles.length > 0 && port !== 0;

    mf = new Miniflare({
      host,
      port: deferPublicBind ? 0 : port,
      resourcePersistencePath: persistDir,
      resourceTmpPath: tmpDir,
      telemetry: {enabled: false},
      workers: [{config: workerConfig}],
    } satisfies MiniflareOptions);

    const innerUrl = await mf.ready;
    if (resolvedDataDir && seedFiles.length > 0) {
      await seedR2Bucket(mf, resolvedDataDir, seedFiles, logPrefix);
    }

    const url = deferPublicBind
      ? (forwarder = await startTcpForwarder(host, port, innerUrl)).url
      : innerUrl;

    let disposed = false;
    const dispose = async (): Promise<void> => {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        await forwarder?.close();
        await mf?.dispose();
      } finally {
        cleanupTemp();
      }
    };

    return {url, dispose};
  } catch (error) {
    await forwarder?.close().catch(() => undefined);
    if (mf) {
      await mf.dispose().catch(() => undefined);
    }
    cleanupTemp();
    throw error;
  }
}

/**
 * Waits for `SIGINT` or `SIGTERM`, disposes `handle` once, logs any disposal
 * error to `stderr`, and sets a non-zero exit code without unhandled rejections.
 */
export async function waitForServerShutdownSignal(
  handle: Pick<LocalWorkerServerHandle, 'dispose'>,
  logPrefix = 'local-worker',
  signalTarget: {
    once: (event: NodeJS.Signals, listener: () => void) => unknown;
    off: (event: NodeJS.Signals, listener: () => void) => unknown;
  } = process,
): Promise<void> {
  await new Promise<void>((resolveShutdown) => {
    let shuttingDown = false;
    const onSigint = (): void => {
      void shutdown('SIGINT');
    };
    const onSigterm = (): void => {
      void shutdown('SIGTERM');
    };
    const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      signalTarget.off('SIGINT', onSigint);
      signalTarget.off('SIGTERM', onSigterm);
      console.log(`[${logPrefix}] Received ${signal}, shutting down...`);
      try {
        await handle.dispose();
      } catch (error: unknown) {
        console.error(
          `[${logPrefix}] Error while disposing local worker server:`,
          error,
        );
        process.exitCode = 1;
      } finally {
        resolveShutdown();
      }
    };
    signalTarget.once('SIGINT', onSigint);
    signalTarget.once('SIGTERM', onSigterm);
  });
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
  await waitForServerShutdownSignal(handle, logPrefix);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const argv = process.argv.slice(2);
  const portArg = takeArg(argv, '--port');
  const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;

  runLocalWorkerServerUntilSignal({
    workerDir: takeArg(argv, '--worker-dir'),
    dataDir: argv.includes('--data-dir')
      ? (takeArg(argv, '--data-dir') ?? '')
      : undefined,
    persistDir: takeArg(argv, '--persist-dir'),
    host: takeArg(argv, '--host'),
    port:
      Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT,
    nowIso: takeArg(argv, '--now-iso'),
  })
    .then(() => {
      if (process.exitCode && process.exitCode !== 0) {
        process.exit(process.exitCode);
      }
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
