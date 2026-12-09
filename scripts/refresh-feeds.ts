import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {join, resolve} from 'node:path';
import type {FeedAuthConfig} from '../src/core/config-types.js';
import type {SiteIndex} from '../src/core/types.js';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  decideFeedRefreshAction,
  type FeedStateEntry,
  type FeedStateFile,
  parseFeedStateJson,
  serializeFeedStateJson,
} from './feed-state.js';
import {loadExportedConfig} from './load-config.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const BUCKET_NAME = 'waitgrade-snapshots';
const STATE_KEY = 'v1/feed-state.json';

function resolveCompilerBinary(): string {
  const explicit = process.env.WAITGRADE_GTFS_COMPILER?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    if (!existsSync(resolved)) {
      throw new Error(`WAITGRADE_GTFS_COMPILER does not exist at ${resolved}`);
    }
    return resolved;
  }
  const releaseBin = join(REPO_ROOT, 'target', 'release', 'gtfs-compiler');
  if (!existsSync(releaseBin) || !process.env.CI) {
    execFileSync('cargo', ['build', '--release', '-p', 'gtfs-compiler'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }
  return releaseBin;
}

function loadPreviousState(
  localStatePath: string,
  fetchRemote: boolean,
): FeedStateFile {
  if (fetchRemote) {
    try {
      const stdout = execFileSync(
        'npx',
        [
          'wrangler',
          'r2',
          'object',
          'get',
          `${BUCKET_NAME}/${STATE_KEY}`,
          '--remote',
          '--pipe',
        ],
        {cwd: REPO_ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe']},
      );
      return parseFeedStateJson(stdout);
    } catch {
      // Fall back to local cache if remote state does not exist yet
    }
  }
  if (existsSync(localStatePath)) {
    return parseFeedStateJson(readFileSync(localStatePath, 'utf-8'));
  }
  return {specVersion: '0.3', feeds: {}};
}

function sha256Buffer(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function isValidZipMagic(buf: Uint8Array): boolean {
  return (
    buf.length >= 1024 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}

interface DownloadOutcome {
  status: number;
  zipSha256?: string;
  bytes?: number;
  etag?: string;
  lastModified?: string;
  skippedMissingAuth?: string;
}

function shardNeedsBrtRecompile(
  outJsonPath: string,
  hasBrtConfig: boolean,
): boolean {
  if (!hasBrtConfig || !existsSync(outJsonPath)) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(outJsonPath, 'utf-8')) as {
      routes?: Array<{mode?: string}>;
    };
    return !(parsed.routes?.some((r) => r.mode === 'BRT') === true);
  } catch {
    return true;
  }
}

function parseFeedFilter(rawArgs: string[]): Set<string> | undefined {
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--feeds' && i + 1 < rawArgs.length) {
      return new Set(
        rawArgs[i + 1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }
    if (arg.startsWith('--feeds=')) {
      return new Set(
        arg
          .slice('--feeds='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }
  }
  return undefined;
}

async function fetchConditionalZip(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  hasExistingShard: boolean,
  auth?: FeedAuthConfig,
): Promise<DownloadOutcome> {
  const baseHeaders = buildConditionalHeaders(prev, hasExistingShard);
  const applied = applyFeedAuth(url, baseHeaders, auth);
  if (applied.missingEnvVar) {
    return {status: 0, skippedMissingAuth: applied.missingEnvVar};
  }
  const res = await fetch(applied.url, {headers: applied.headers});
  if (res.status === 304) {
    return {
      status: 304,
      etag: res.headers.get('etag') ?? prev?.etag,
      lastModified: res.headers.get('last-modified') ?? prev?.lastModified,
    };
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (!isValidZipMagic(buf)) {
    throw new Error(
      `Downloaded payload from ${url} is not a valid GTFS .zip archive (${buf.length} bytes)`,
    );
  }
  const tmpPath = `${destPath}.tmp`;
  writeFileSync(tmpPath, buf);
  renameSync(tmpPath, destPath);
  return {
    status: res.status,
    zipSha256: sha256Buffer(buf),
    bytes: buf.length,
    etag: res.headers.get('etag') ?? undefined,
    lastModified: res.headers.get('last-modified') ?? undefined,
  };
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const publishRemote = args.has('--publish-r2');
  const remoteState = args.has('--remote-state') || publishRemote;
  const skipDownload = args.has('--skip-download');
  const forceAll = args.has('--force');
  const onlyMissing = args.has('--only-missing');
  const feedFilter = parseFeedFilter(rawArgs);

  const cacheDir = resolve(
    process.env.WAITGRADE_FEEDS_DIR?.trim() ||
      join(REPO_ROOT, '.cache', 'feeds'),
  );
  const dataRoot = join(REPO_ROOT, 'public', 'data', 'v1');
  const feedsOutDir = join(dataRoot, 'feeds');
  const localStatePath = join(cacheDir, 'feed-state.json');

  mkdirSync(cacheDir, {recursive: true});
  mkdirSync(feedsOutDir, {recursive: true});

  const cfg = loadExportedConfig(REPO_ROOT);
  const targetDir = join(REPO_ROOT, 'target');
  mkdirSync(targetDir, {recursive: true});
  const cfgPath = join(targetDir, 'exported-config.json');
  writeFileSync(cfgPath, `${JSON.stringify(cfg)}\n`, 'utf-8');

  const compilerBin = resolveCompilerBinary();
  const prevState = loadPreviousState(localStatePath, remoteState);
  const nextFeedsState: Record<string, FeedStateEntry> = {...prevState.feeds};
  const nowIso = new Date().toISOString();
  const changedFeeds: string[] = [];

  for (const f of cfg.feeds) {
    if (feedFilter && !feedFilter.has(f.id)) {
      continue;
    }
    const zipPath = join(cacheDir, f.file);
    const outCapnp = join(feedsOutDir, `${f.id}.schedule.capnp.bin`);
    const outJson = join(feedsOutDir, `${f.id}.schedule.json`);
    const hasExistingShard = existsSync(outCapnp) && existsSync(outJson);
    const hasBrtConfig =
      (f.brtRouteIds?.length ?? 0) > 0 ||
      (f.brtRouteShortNames?.length ?? 0) > 0;
    const brtStale = shardNeedsBrtRecompile(outJson, hasBrtConfig);
    if (onlyMissing && !forceAll && hasExistingShard && !brtStale) {
      console.log(
        `[refresh-gtfs] ${f.id}: existing shard up to date (--only-missing), skipped`,
      );
      continue;
    }
    const effectiveExistingShard = hasExistingShard && !forceAll && !brtStale;
    const prevEntry = prevState.feeds[f.id];

    if (skipDownload) {
      if (!existsSync(zipPath)) {
        if (effectiveExistingShard) {
          console.log(
            `[refresh-gtfs] ${f.id}: using pre-existing shard (--skip-download)`,
          );
          continue;
        }
        throw new Error(
          `Missing cached feed zip ${zipPath} with --skip-download`,
        );
      }
      const zipBuf = readFileSync(zipPath);
      const newSha = sha256Buffer(zipBuf);
      const decision = decideFeedRefreshAction({
        status: 200,
        prevEntry: effectiveExistingShard ? prevEntry : undefined,
        newZipSha256: newSha,
        hasExistingShard: effectiveExistingShard,
      });
      if (decision === 'unchanged-hash') {
        console.log(
          `[refresh-gtfs] ${f.id}: zip SHA-256 unchanged (${newSha.slice(0, 12)}), skipping compile`,
        );
        if (prevEntry) {
          nextFeedsState[f.id] = {...prevEntry, checkedAt: nowIso};
        }
        continue;
      }
      nextFeedsState[f.id] = {
        etag: prevEntry?.etag,
        lastModified: prevEntry?.lastModified,
        zipSha256: newSha,
        bytes: zipBuf.length,
        checkedAt: nowIso,
        updatedAt: nowIso,
      };
    } else if (f.url) {
      console.log(`[refresh-gtfs] Checking ${f.name} (${f.url})...`);
      const outcome = await fetchConditionalZip(
        f.url,
        zipPath,
        effectiveExistingShard ? prevEntry : undefined,
        effectiveExistingShard,
        f.auth,
      );
      if (outcome.skippedMissingAuth) {
        console.warn(
          `[refresh-gtfs] ${f.id}: skipping download because auth env var ${outcome.skippedMissingAuth} is not set.`,
        );
        continue;
      }
      const decision = decideFeedRefreshAction({
        status: outcome.status,
        prevEntry: effectiveExistingShard ? prevEntry : undefined,
        newZipSha256: outcome.zipSha256,
        hasExistingShard: effectiveExistingShard,
      });

      if (decision === 'unchanged-304') {
        console.log(`[refresh-gtfs] ${f.id}: HTTP 304 Not Modified, skipped`);
        if (prevEntry) {
          nextFeedsState[f.id] = {
            ...prevEntry,
            etag: outcome.etag ?? prevEntry.etag,
            lastModified: outcome.lastModified ?? prevEntry.lastModified,
            checkedAt: nowIso,
          };
        }
        continue;
      }

      if (decision === 'unchanged-hash') {
        const mb = ((outcome.bytes ?? 0) / (1024 * 1024)).toFixed(2);
        console.log(
          `[refresh-gtfs] ${f.id}: SHA-256 unchanged (${outcome.zipSha256?.slice(0, 12)}, ${mb} MB), skipped compile`,
        );
        if (prevEntry) {
          nextFeedsState[f.id] = {
            ...prevEntry,
            etag: outcome.etag ?? prevEntry.etag,
            lastModified: outcome.lastModified ?? prevEntry.lastModified,
            checkedAt: nowIso,
          };
        }
        continue;
      }

      nextFeedsState[f.id] = {
        etag: outcome.etag,
        lastModified: outcome.lastModified,
        zipSha256: outcome.zipSha256 ?? '',
        bytes: outcome.bytes ?? 0,
        checkedAt: nowIso,
        updatedAt: nowIso,
      };
    } else {
      continue;
    }

    console.log(`[refresh-gtfs] Compiling changed feed ${f.id}...`);
    execFileSync(
      compilerBin,
      [
        'compile-feed',
        '--config',
        cfgPath,
        '--feed-id',
        f.id,
        '--zip',
        zipPath,
        '--out-capnp',
        outCapnp,
        '--out-json',
        outJson,
        '--auto-date',
      ],
      {cwd: REPO_ROOT, stdio: 'inherit'},
    );
    changedFeeds.push(f.id);
  }

  writeFileSync(
    localStatePath,
    serializeFeedStateJson({specVersion: '0.3', feeds: nextFeedsState}),
    'utf-8',
  );

  if (
    changedFeeds.length === 0 &&
    !forceAll &&
    existsSync(join(dataRoot, 'index.json'))
  ) {
    console.log(
      '[refresh-gtfs] 0 feeds changed upstream; skipping full assembly & R2 publish.',
    );
    return;
  }

  console.log(
    `[refresh-gtfs] Assembling full snapshots (${changedFeeds.length} changed feed(s): ${changedFeeds.join(', ') || 'forced'})...`,
  );
  execFileSync(
    compilerBin,
    [
      'assemble',
      '--config',
      cfgPath,
      '--shards-dir',
      feedsOutDir,
      '--out',
      dataRoot,
      '--auto-date',
      '--emit-json-shards',
    ],
    {cwd: REPO_ROOT, stdio: 'inherit'},
  );

  const index = JSON.parse(
    readFileSync(join(dataRoot, 'index.json'), 'utf-8'),
  ) as SiteIndex;
  if (!index.stations || index.stations.length < 1400) {
    throw new Error(
      `Integrity check failed: expected >= 1400 stations in index.json, got ${index.stations?.length ?? 0}`,
    );
  }
  for (const f of cfg.feeds) {
    const capnpPath = join(feedsOutDir, `${f.id}.schedule.capnp.bin`);
    if (
      f.auth &&
      !process.env[f.auth.envVar]?.trim() &&
      !existsSync(capnpPath)
    ) {
      continue;
    }
    if (!existsSync(capnpPath) || statSync(capnpPath).size < 500) {
      throw new Error(
        `Integrity check failed: missing or empty Cap'n Proto shard ${capnpPath}`,
      );
    }
  }
  console.log(
    `[refresh-gtfs] Integrity verified: ${index.stations.length} stations across ${cfg.feeds.length} schedule shards.`,
  );

  execFileSync(
    'npx',
    ['tsx', 'scripts/publish-r2.ts', publishRemote ? '--remote' : '--dry-run'],
    {cwd: REPO_ROOT, stdio: 'inherit'},
  );

  if (publishRemote) {
    execFileSync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'put',
        `${BUCKET_NAME}/${STATE_KEY}`,
        '--file',
        localStatePath,
        '--content-type',
        'application/json',
        '--remote',
      ],
      {cwd: REPO_ROOT, stdio: 'inherit'},
    );
    console.log(`[refresh-gtfs] Updated r2://${BUCKET_NAME}/${STATE_KEY}`);
  }
}

main().catch((err) => {
  console.error('[refresh-gtfs] Failed:', err);
  process.exit(1);
});
