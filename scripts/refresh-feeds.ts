import {execFileSync} from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import type {FeedAuthConfig, FeedDataConfig} from '../src/core/config-types.js';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {SiteIndex} from '../src/core/types.js';
import {diffSnapshotDirs, ensureBaselineChangelog} from './changelog-diff.js';
import {
  applyFeedAuth,
  buildConditionalHeaders,
  decideFeedRefreshAction,
  type FeedStateEntry,
  type FeedStateFile,
  parseFeedStateJson,
  serializeFeedStateJson,
} from './feed-state.js';
import {
  DEFAULT_DATA_V1_DIR,
  R2_BUCKET_NAME,
  REPO_ROOT,
  resolveCompilerBinary,
  sha256Hex,
} from './lib/cli-utils.js';
import {loadExportedConfig} from './load-config.js';

const STATE_KEY = 'v1/feed-state.json';
const DOWNLOAD_TIMEOUT_MS = 30_000;
const DEFAULT_SHARD_MAX_AGE_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeForHash(v);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Computes a deterministic SHA-256 digest of compile-relevant GTFS feed config fields
 * so config edits (such as BRT rules, stop merges, or route tiers) invalidate cached shards.
 */
export function computeFeedConfigSha256(feed: FeedDataConfig): string {
  const relevant = {
    id: feed.id,
    name: feed.name,
    mode: feed.mode,
    region: feed.region,
    defaultCity: feed.defaultCity,
    defaultLocode: feed.defaultLocode,
    tzOffsetMin: feed.tzOffsetMin,
    codePrefix: feed.codePrefix,
    railOnly: feed.railOnly,
    excludeRouteTypes: feed.excludeRouteTypes,
    includeRouteIds: feed.includeRouteIds,
    includeRouteShortNames: feed.includeRouteShortNames,
    brtRouteIds: feed.brtRouteIds,
    brtRouteIdPrefixes: feed.brtRouteIdPrefixes,
    brtRouteShortNames: feed.brtRouteShortNames,
    mergeTransfers: feed.mergeTransfers,
    mergeDirectionalStops: feed.mergeDirectionalStops,
    stopMerges: feed.stopMerges,
    autoIndexRail: feed.autoIndexRail,
    defaultAllowTransfers: feed.defaultAllowTransfers,
    isMultiTimezone: feed.isMultiTimezone,
    defaultServiceClass: feed.defaultServiceClass,
    directionalSlashTokens: feed.directionalSlashTokens,
    stripNameSuffixes: feed.stripNameSuffixes,
    branding: feed.branding,
    routeTiers: feed.routeTiers,
    stopCities: feed.stopCities,
    stopLocodes: feed.stopLocodes,
  };
  return sha256Hex(JSON.stringify(canonicalizeForHash(relevant)));
}

function resolveGitSha(): string | undefined {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha) {
    return envSha;
  }
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

function atomicWriteJsonFile(filePath: string, payload: unknown): void {
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
}

function swapStagedDirectory(stagingRoot: string, dataRoot: string): void {
  const backupRoot = `${dataRoot}.bak.${process.pid}`;
  rmSync(backupRoot, {recursive: true, force: true});
  if (existsSync(dataRoot)) {
    renameSync(dataRoot, backupRoot);
  }
  try {
    renameSync(stagingRoot, dataRoot);
  } catch (err) {
    if (existsSync(backupRoot) && !existsSync(dataRoot)) {
      renameSync(backupRoot, dataRoot);
    }
    throw err;
  }
  rmSync(backupRoot, {recursive: true, force: true});
}

function isCurrentSchemaShard(compilerBin: string, capnpPath: string): boolean {
  if (!existsSync(capnpPath)) {
    return false;
  }
  try {
    execFileSync(compilerBin, ['check-shard-version', capnpPath], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns `true` when `prevEntry` lacks a recent compilation timestamp or was last compiled
 * more than `maxAgeDays` ago, prompting a rolling representative-date recompile.
 */
export function isShardDateStale(
  prevEntry: FeedStateEntry | undefined,
  nowMs = Date.now(),
  maxAgeDays = DEFAULT_SHARD_MAX_AGE_DAYS,
): boolean {
  const stamp = prevEntry?.compiledAt ?? prevEntry?.updatedAt;
  if (!stamp) {
    return true;
  }
  const parsed = Date.parse(stamp);
  if (!Number.isFinite(parsed)) {
    return true;
  }
  return nowMs - parsed > maxAgeDays * MS_PER_DAY;
}

/** Error result captured when an individual GTFS feed refresh fails in isolation. */
export interface IsolatedFeedFailure {
  /** Feed identifier that failed to download or compile. */
  feedId: string;
  /** Underlying error instance or value. */
  error: unknown;
}

/**
 * Executes `worker` across `items` with per-item `try/catch` isolation so a single
 * broken or unreachable feed does not abort processing of remaining feeds.
 */
export async function runIsolatedFeedLoop<T extends {id: string}>(
  items: readonly T[],
  worker: (item: T) => Promise<void>,
): Promise<IsolatedFeedFailure[]> {
  const failures: IsolatedFeedFailure[] = [];
  for (const item of items) {
    try {
      await worker(item);
    } catch (err) {
      failures.push({feedId: item.id, error: err});
    }
  }
  return failures;
}

/**
 * Validates assembled `index.json` metadata and per-feed Cap'n Proto schedule shards,
 * ensuring every non-skipped feed produced non-empty stops and trips.
 */
export function validateAssembledSnapshots(
  index: SiteIndex,
  feeds: readonly FeedDataConfig[],
  feedsOutDir: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!index.stations || index.stations.length === 0) {
    throw new Error('Integrity check failed: index.json contains 0 stations');
  }
  for (const f of feeds) {
    const capnpPath = join(feedsOutDir, `${f.id}.schedule.capnp.bin`);
    if (f.auth && !env[f.auth.envVar]?.trim() && !existsSync(capnpPath)) {
      continue;
    }
    if (!existsSync(capnpPath) || statSync(capnpPath).size < 500) {
      throw new Error(
        `Integrity check failed: missing or empty Cap'n Proto shard ${capnpPath}`,
      );
    }
    const meta = index.feedMeta?.[f.id];
    if (!meta || meta.stopCount <= 0 || meta.tripCount <= 0) {
      throw new Error(
        `Integrity check failed: feed '${f.id}' has empty counts in index.json (stops=${meta?.stopCount ?? 0}, trips=${meta?.tripCount ?? 0})`,
      );
    }
  }
}

/**
 * Validates that a freshly compiled temporary shard meets the minimum byte size and
 * atomically promotes it over `targetPath`, deleting the corrupt temp file otherwise.
 */
export function finalizeCompiledShard(
  tmpPath: string,
  targetPath: string,
  minBytes = 500,
): void {
  if (!existsSync(tmpPath) || statSync(tmpPath).size < minBytes) {
    rmSync(tmpPath, {force: true});
    throw new Error(
      `Compiled shard ${targetPath} is missing or below ${minBytes} bytes`,
    );
  }
  renameSync(tmpPath, targetPath);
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
          `${R2_BUCKET_NAME}/${STATE_KEY}`,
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
  return {specVersion: SPEC_VERSION, feeds: {}};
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

class NonRetryableDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableDownloadError';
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

async function fetchConditionalZipOnce(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  useConditionalHeaders: boolean,
  auth?: FeedAuthConfig,
): Promise<DownloadOutcome> {
  const baseHeaders = buildConditionalHeaders(prev, useConditionalHeaders);
  const applied = applyFeedAuth(url, baseHeaders, auth);
  if (applied.missingEnvVar) {
    return {status: 0, skippedMissingAuth: applied.missingEnvVar};
  }
  const res = await fetch(applied.url, {
    headers: applied.headers,
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (res.status === 304) {
    return {
      status: 304,
      etag: res.headers.get('etag') ?? prev?.etag,
      lastModified: res.headers.get('last-modified') ?? prev?.lastModified,
    };
  }
  if (!res.ok) {
    const msg = `HTTP ${res.status} downloading ${url}`;
    if (
      res.status >= 400 &&
      res.status < 500 &&
      res.status !== 408 &&
      res.status !== 429
    ) {
      throw new NonRetryableDownloadError(msg);
    }
    throw new Error(msg);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (!isValidZipMagic(buf)) {
    throw new NonRetryableDownloadError(
      `Downloaded payload from ${url} is not a valid GTFS .zip archive (${buf.length} bytes)`,
    );
  }
  const tmpPath = `${destPath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmpPath, buf);
    renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
  return {
    status: res.status,
    zipSha256: sha256Hex(buf),
    bytes: buf.length,
    etag: res.headers.get('etag') ?? undefined,
    lastModified: res.headers.get('last-modified') ?? undefined,
  };
}

async function fetchConditionalZip(
  url: string,
  destPath: string,
  prev: FeedStateEntry | undefined,
  useConditionalHeaders: boolean,
  auth?: FeedAuthConfig,
): Promise<DownloadOutcome> {
  const maxRetries = 2;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetchConditionalZipOnce(
        url,
        destPath,
        prev,
        useConditionalHeaders,
        auth,
      );
    } catch (err) {
      lastError = err;
      if (err instanceof NonRetryableDownloadError || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastError;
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
  const dataRoot = DEFAULT_DATA_V1_DIR;
  const feedsOutDir = join(dataRoot, 'feeds');
  const stagingRoot = join(dirname(dataRoot), 'v1.next');
  const stagingFeedsDir = join(stagingRoot, 'feeds');
  const localStatePath = join(cacheDir, 'feed-state.json');
  const outcomePath = join(cacheDir, 'refresh-outcome.json');

  mkdirSync(cacheDir, {recursive: true});
  mkdirSync(feedsOutDir, {recursive: true});
  rmSync(stagingRoot, {recursive: true, force: true});
  mkdirSync(stagingFeedsDir, {recursive: true});

  for (const name of readdirSync(feedsOutDir)) {
    if (name.endsWith('.schedule.capnp.bin')) {
      copyFileSync(join(feedsOutDir, name), join(stagingFeedsDir, name));
    }
  }

  const cfg = loadExportedConfig(REPO_ROOT);
  const targetDir = join(REPO_ROOT, 'target');
  mkdirSync(targetDir, {recursive: true});
  const cfgPath = join(targetDir, 'exported-config.json');
  writeFileSync(cfgPath, `${JSON.stringify(cfg)}\n`, 'utf-8');

  const globalConfigSha256 = sha256Hex(
    JSON.stringify(
      canonicalizeForHash({feeds: cfg.feeds, curated: cfg.curated}),
    ),
  );
  const gitSha = resolveGitSha();

  const compilerBin = resolveCompilerBinary();
  const prevState = loadPreviousState(localStatePath, remoteState);
  const nextFeedsState: Record<string, FeedStateEntry> = {...prevState.feeds};
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const changedFeeds: string[] = [];

  const targetFeeds = cfg.feeds.filter(
    (f) => !feedFilter || feedFilter.has(f.id),
  );

  const failures = await runIsolatedFeedLoop(targetFeeds, async (f) => {
    const zipPath = join(cacheDir, f.file);
    const liveCapnp = join(feedsOutDir, `${f.id}.schedule.capnp.bin`);
    const stagedCapnp = join(stagingFeedsDir, `${f.id}.schedule.capnp.bin`);
    const hasExistingShard = isCurrentSchemaShard(compilerBin, liveCapnp);
    const prevEntry = prevState.feeds[f.id];
    const configSha256 = computeFeedConfigSha256(f);
    const configChanged =
      hasExistingShard && prevEntry?.configSha256 !== configSha256;
    const dateStale = hasExistingShard && isShardDateStale(prevEntry, nowMs);

    if (onlyMissing && !forceAll && hasExistingShard) {
      console.log(
        `[refresh-gtfs] ${f.id}: existing shard present (--only-missing), skipped`,
      );
      return;
    }
    const effectiveExistingShard = hasExistingShard && !forceAll;
    let pendingState: FeedStateEntry | undefined;

    if (skipDownload) {
      if (!existsSync(zipPath)) {
        if (effectiveExistingShard && !configChanged && !dateStale) {
          console.log(
            `[refresh-gtfs] ${f.id}: using pre-existing shard (--skip-download)`,
          );
          return;
        }
        throw new Error(
          `Missing cached feed zip ${zipPath} with --skip-download`,
        );
      }
      const zipBuf = readFileSync(zipPath);
      const newSha = sha256Hex(zipBuf);
      const decision = decideFeedRefreshAction({
        status: 200,
        prevEntry: effectiveExistingShard ? prevEntry : undefined,
        newZipSha256: newSha,
        configSha256,
        isDateStale: dateStale,
        hasExistingShard: effectiveExistingShard,
      });
      if (decision === 'unchanged-hash') {
        console.log(
          `[refresh-gtfs] ${f.id}: zip SHA-256 unchanged (${newSha.slice(0, 12)}), skipping compile`,
        );
        if (prevEntry) {
          nextFeedsState[f.id] = {
            ...prevEntry,
            configSha256,
            checkedAt: nowIso,
            status: 'ok',
            consecutiveFailures: 0,
          };
        }
        return;
      }
      pendingState = {
        etag: prevEntry?.etag,
        lastModified: prevEntry?.lastModified,
        zipSha256: newSha,
        configSha256,
        bytes: zipBuf.length,
        checkedAt: nowIso,
        updatedAt:
          prevEntry?.zipSha256 === newSha ? prevEntry.updatedAt : nowIso,
        compiledAt: nowIso,
        status: 'ok',
        consecutiveFailures: 0,
      };
    } else if (f.url) {
      console.log(`[refresh-gtfs] Checking ${f.name} (${f.url})...`);
      const canReuseCachedZip = effectiveExistingShard && existsSync(zipPath);
      const outcome = await fetchConditionalZip(
        f.url,
        zipPath,
        effectiveExistingShard ? prevEntry : undefined,
        canReuseCachedZip ||
          (effectiveExistingShard && !configChanged && !dateStale),
        f.auth,
      );
      if (outcome.skippedMissingAuth) {
        console.warn(
          `[refresh-gtfs] ${f.id}: skipping download because auth env var ${outcome.skippedMissingAuth} is not set.`,
        );
        return;
      }
      const decision = decideFeedRefreshAction({
        status: outcome.status,
        prevEntry: effectiveExistingShard ? prevEntry : undefined,
        newZipSha256: outcome.zipSha256,
        configSha256,
        isDateStale: dateStale,
        hasExistingShard: effectiveExistingShard,
      });

      if (decision === 'compile' && !existsSync(zipPath)) {
        const fresh = await fetchConditionalZip(
          f.url,
          zipPath,
          undefined,
          false,
          f.auth,
        );
        outcome.status = fresh.status;
        outcome.zipSha256 = fresh.zipSha256;
        outcome.bytes = fresh.bytes;
        outcome.etag = fresh.etag;
        outcome.lastModified = fresh.lastModified;
      }

      if (decision === 'unchanged-304') {
        console.log(`[refresh-gtfs] ${f.id}: HTTP 304 Not Modified, skipped`);
        if (prevEntry) {
          nextFeedsState[f.id] = {
            ...prevEntry,
            etag: outcome.etag ?? prevEntry.etag,
            lastModified: outcome.lastModified ?? prevEntry.lastModified,
            configSha256,
            checkedAt: nowIso,
            status: 'ok',
            consecutiveFailures: 0,
          };
        }
        return;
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
            configSha256,
            checkedAt: nowIso,
            status: 'ok',
            consecutiveFailures: 0,
          };
        }
        return;
      }

      const zipBytes =
        outcome.bytes ?? (existsSync(zipPath) ? statSync(zipPath).size : 0);
      const zipSha =
        outcome.zipSha256 ??
        prevEntry?.zipSha256 ??
        (existsSync(zipPath) ? sha256Hex(readFileSync(zipPath)) : '');
      const zipUpdatedAt =
        prevEntry && prevEntry.zipSha256 === zipSha
          ? prevEntry.updatedAt
          : nowIso;
      pendingState = {
        etag: outcome.etag ?? prevEntry?.etag,
        lastModified: outcome.lastModified ?? prevEntry?.lastModified,
        zipSha256: zipSha,
        configSha256,
        bytes: zipBytes,
        checkedAt: nowIso,
        updatedAt: zipUpdatedAt,
        compiledAt: nowIso,
        status: 'ok',
        consecutiveFailures: 0,
      };
    } else {
      return;
    }

    console.log(`[refresh-gtfs] Compiling feed ${f.id} into staging...`);
    const tmpCapnp = `${stagedCapnp}.tmp.${process.pid}`;
    const baselineRegistryBin = join(dataRoot, 'registry.capnp.bin');
    try {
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
          tmpCapnp,
          '--registry-bin',
          baselineRegistryBin,
          '--auto-date',
        ],
        {cwd: REPO_ROOT, stdio: 'inherit'},
      );
      finalizeCompiledShard(tmpCapnp, stagedCapnp);
    } catch (err) {
      rmSync(tmpCapnp, {force: true});
      throw err;
    }
    if (pendingState) {
      nextFeedsState[f.id] = pendingState;
    }
    changedFeeds.push(f.id);
  });

  for (const failure of failures) {
    const prev = prevState.feeds[failure.feedId];
    if (prev) {
      nextFeedsState[failure.feedId] = {
        ...prev,
        checkedAt: nowIso,
        status: 'error',
        consecutiveFailures: (prev.consecutiveFailures ?? 0) + 1,
      };
    }
    console.error(
      `[refresh-gtfs] Feed '${failure.feedId}' refresh failed (preserving prior state):`,
      failure.error instanceof Error ? failure.error.message : failure.error,
    );
  }

  const nextStateFile: FeedStateFile = {
    specVersion: SPEC_VERSION,
    configSha256: globalConfigSha256,
    ...(gitSha ? {gitSha} : {}),
    feeds: nextFeedsState,
  };
  writeFileSync(localStatePath, serializeFeedStateJson(nextStateFile), 'utf-8');

  if (
    failures.length > 0 &&
    targetFeeds.length > 0 &&
    failures.length === targetFeeds.length
  ) {
    rmSync(stagingRoot, {recursive: true, force: true});
    throw new Error(
      `All ${failures.length} targeted feeds failed to refresh: ${failures.map((f) => f.feedId).join(', ')}`,
    );
  }

  const baselineRegistryBin = join(dataRoot, 'registry.capnp.bin');
  if (
    changedFeeds.length === 0 &&
    !forceAll &&
    existsSync(join(dataRoot, 'index.json')) &&
    existsSync(join(dataRoot, 'agencies.json')) &&
    existsSync(join(dataRoot, 'feed-routes.json')) &&
    existsSync(baselineRegistryBin)
  ) {
    rmSync(stagingRoot, {recursive: true, force: true});

    if (onlyMissing) {
      ensureBaselineChangelog(dataRoot, nowIso);
      atomicWriteJsonFile(outcomePath, {
        materialChanges: false,
        changedFeeds: [],
        newMaterialCount: 0,
        quietUpdates: 0,
        lastCheckedAt: nowIso,
      });
      console.log(
        '[refresh-gtfs] 0 missing feeds compiled; baseline snapshots verified.',
      );
      return;
    }

    const diff = diffSnapshotDirs({
      prevDir: dataRoot,
      nextDir: dataRoot,
      prevFeedState: prevState,
      nextFeedState: nextStateFile,
      nowIso,
      gitSha,
      prevGitSha: prevState.gitSha,
      prevConfigSha256: prevState.configSha256,
      nextConfigSha256: globalConfigSha256,
    });
    atomicWriteJsonFile(join(dataRoot, 'changelog.json'), diff.changelog);
    const materialChanges = diff.hasNewMaterialEntries || diff.daysChanged;
    atomicWriteJsonFile(outcomePath, {
      materialChanges,
      changedFeeds: [],
      newMaterialCount: diff.newMaterialCount,
      quietUpdates: diff.quietUpdatesThisRun,
      lastCheckedAt: nowIso,
    });
    console.log(
      `[refresh-gtfs] 0 feeds changed upstream; updated changelog lastCheckedAt (materialChanges=${materialChanges}).`,
    );
    execFileSync(
      'npx',
      [
        'tsx',
        'scripts/publish-r2.ts',
        publishRemote ? '--remote' : '--dry-run',
      ],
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
          `${R2_BUCKET_NAME}/${STATE_KEY}`,
          '--file',
          localStatePath,
          '--content-type',
          'application/json',
          '--remote',
        ],
        {cwd: REPO_ROOT, stdio: 'inherit'},
      );
    }
    return;
  }

  console.log(
    `[refresh-gtfs] Assembling staged snapshots into v1.next/ (${changedFeeds.length} changed feed(s): ${changedFeeds.join(', ') || 'forced'})...`,
  );
  const placesPath = join(REPO_ROOT, 'config', 'geo', 'places.tsv');
  const assembleArgs = [
    'assemble',
    '--config',
    cfgPath,
    '--shards-dir',
    stagingFeedsDir,
    '--out',
    stagingRoot,
    '--registry-bin',
    baselineRegistryBin,
    '--feed-state',
    localStatePath,
    '--auto-date',
  ];
  if (existsSync(placesPath)) {
    assembleArgs.push('--places', placesPath);
  }
  execFileSync(compilerBin, assembleArgs, {cwd: REPO_ROOT, stdio: 'inherit'});

  const stagedRegistryBin = join(stagingRoot, 'registry.capnp.bin');
  if (!existsSync(stagedRegistryBin)) {
    throw new Error(
      `Integrity check failed: missing assembled registry ${stagedRegistryBin}`,
    );
  }
  if (existsSync(baselineRegistryBin)) {
    const prevRegistrySha = sha256Hex(readFileSync(baselineRegistryBin));
    const nextRegistrySha = sha256Hex(readFileSync(stagedRegistryBin));
    if (prevRegistrySha !== nextRegistrySha) {
      console.log(
        `[refresh-gtfs] Registry changed (${prevRegistrySha.slice(0, 12)} -> ${nextRegistrySha.slice(0, 12)}); verifying monotonicity & logging diff...`,
      );
      execFileSync(
        compilerBin,
        [
          'diff-registry',
          '--base',
          baselineRegistryBin,
          '--next',
          stagedRegistryBin,
        ],
        {cwd: REPO_ROOT, stdio: 'inherit'},
      );
    } else {
      console.log(
        `[refresh-gtfs] Registry unchanged (${nextRegistrySha.slice(0, 12)}).`,
      );
    }
  }

  const index = JSON.parse(
    readFileSync(join(stagingRoot, 'index.json'), 'utf-8'),
  ) as SiteIndex;
  validateAssembledSnapshots(index, cfg.feeds, join(stagingRoot, 'feeds'));
  console.log(
    `[refresh-gtfs] Integrity verified: ${index.stations.length} stations across ${cfg.feeds.length} schedule shards.`,
  );

  const diff = diffSnapshotDirs({
    prevDir: dataRoot,
    nextDir: stagingRoot,
    prevFeedState: prevState,
    nextFeedState: nextStateFile,
    nowIso,
    gitSha,
    prevGitSha: prevState.gitSha,
    prevConfigSha256: prevState.configSha256,
    nextConfigSha256: globalConfigSha256,
  });
  atomicWriteJsonFile(join(stagingRoot, 'changelog.json'), diff.changelog);
  swapStagedDirectory(stagingRoot, dataRoot);

  const materialChanges =
    changedFeeds.length > 0 || diff.hasNewMaterialEntries || diff.daysChanged;
  atomicWriteJsonFile(outcomePath, {
    materialChanges,
    changedFeeds,
    newMaterialCount: diff.newMaterialCount,
    quietUpdates: diff.quietUpdatesThisRun,
    lastCheckedAt: nowIso,
  });
  console.log(
    `[refresh-gtfs] Changelog updated (${diff.newMaterialCount} new entries, ${diff.quietUpdatesThisRun} quiet updates suppressed).`,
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
        `${R2_BUCKET_NAME}/${STATE_KEY}`,
        '--file',
        localStatePath,
        '--content-type',
        'application/json',
        '--remote',
      ],
      {cwd: REPO_ROOT, stdio: 'inherit'},
    );
    console.log(`[refresh-gtfs] Updated r2://${R2_BUCKET_NAME}/${STATE_KEY}`);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err) => {
    console.error('[refresh-gtfs] Failed:', err);
    process.exit(1);
  });
}
