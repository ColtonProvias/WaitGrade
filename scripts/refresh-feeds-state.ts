import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  createReadStream,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';
import type {FeedDataConfig} from '../src/core/config-types.js';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {SiteIndex} from '../src/core/types.js';
import {
  type FeedStateEntry,
  type FeedStateFile,
  parseFeedStateJson,
} from './feed-state.js';
import {REPO_ROOT, sha256Hex} from './lib/cli-utils.js';
import {fetchFeedStateFromR2} from './publish-r2-feed-state.js';
import {
  DEFAULT_SHARD_MAX_AGE_DAYS,
  type IsolatedFeedFailure,
} from './refresh-feeds-concurrency.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Feed config including compile-relevant optional CUE transfer-policy fields. */
export type CompileRelevantFeedConfig = FeedDataConfig & {
  transferClass?: string;
  minGuaranteedConnMin?: number;
};

/** Recursively sorts object keys and omits `undefined` values for deterministic hashing. */
export function canonicalizeForHash(value: unknown): unknown {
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
 * so config edits (such as BRT rules, frequent buses, transfer policy, stop merges,
 * or route tiers) invalidate cached shards.
 */
export function computeFeedConfigSha256(
  feed: CompileRelevantFeedConfig,
): string {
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
    frequentBuses: feed.frequentBuses,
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
    transferClass: feed.transferClass,
    minGuaranteedConnMin: feed.minGuaranteedConnMin,
    directionalSlashTokens: feed.directionalSlashTokens,
    stripNameSuffixes: feed.stripNameSuffixes,
    branding: feed.branding,
    routeTiers: feed.routeTiers,
    stopCities: feed.stopCities,
    stopLocodes: feed.stopLocodes,
  };
  return sha256Hex(JSON.stringify(canonicalizeForHash(relevant)));
}

/** Computes a streaming SHA-256 hex digest of a file without buffering it in RAM. */
export function sha256FileStream(filePath: string): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', rejectHash);
    stream.on('end', () => resolveHash(hash.digest('hex')));
  });
}

/** Resolves the current Git revision from `GITHUB_SHA` or `git rev-parse HEAD`. */
export function resolveGitSha(): string | undefined {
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

/** Writes JSON atomically via a PID-scoped temporary file and rename. */
export function atomicWriteJsonFile(filePath: string, payload: unknown): void {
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

/** Atomically replaces `dataRoot` with `stagingRoot`, rolling back on rename failure. */
export function swapStagedDirectory(
  stagingRoot: string,
  dataRoot: string,
): void {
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

/** Loads prior feed state from R2 (when `fetchRemote` is true) or local cache. */
export async function loadPreviousState(
  localStatePath: string,
  stateKey: string,
  fetchRemote: boolean,
): Promise<FeedStateFile> {
  if (fetchRemote) {
    try {
      const raw = await fetchFeedStateFromR2({key: stateKey});
      if (raw !== null) {
        return parseFeedStateJson(raw);
      }
    } catch {
      // Fall back to local cache if remote state cannot be read
    }
  }
  if (existsSync(localStatePath)) {
    return parseFeedStateJson(readFileSync(localStatePath, 'utf-8'));
  }
  return {specVersion: SPEC_VERSION, feeds: {}};
}

/** Returns a shallow copy of `entries` with keys sorted lexicographically. */
export function sortFeedStateMap(
  entries: Record<string, FeedStateEntry>,
): Record<string, FeedStateEntry> {
  const sorted: Record<string, FeedStateEntry> = {};
  for (const key of Object.keys(entries).sort()) {
    sorted[key] = entries[key];
  }
  return sorted;
}

const QUARANTINE_ERROR_PREFIX = 'QUARANTINE:';

/**
 * Extracts a structured quarantine reason from a `gtfs-compiler` error (inspecting
 * both `message` and `stderr` when present), or returns `undefined` for other errors.
 */
export function extractQuarantineReason(err: unknown): string | undefined {
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
    if ('stderr' in err && typeof err.stderr === 'string') {
      parts.push(err.stderr);
    }
  } else if (typeof err === 'string') {
    parts.push(err);
  }
  for (const text of parts) {
    const idx = text.indexOf(QUARANTINE_ERROR_PREFIX);
    if (idx !== -1) {
      const line = text.slice(idx).split(/\r?\n/, 1)[0]?.trim();
      if (line) {
        return line;
      }
    }
  }
  return undefined;
}

/**
 * Builds an `ok` `FeedStateEntry` for `unchanged-304` or `unchanged-hash` refreshes,
 * clearing any prior quarantine flags so recovered feeds do not stay marked quarantined.
 */
export function buildUnchangedFeedStateEntry(
  prev: FeedStateEntry,
  nowIso: string,
  configSha256: string,
  validators?: {etag?: string; lastModified?: string},
): FeedStateEntry {
  const next: FeedStateEntry = {
    ...prev,
    ...(validators?.etag !== undefined ? {etag: validators.etag} : {}),
    ...(validators?.lastModified !== undefined
      ? {lastModified: validators.lastModified}
      : {}),
    configSha256,
    checkedAt: nowIso,
    status: 'ok',
    consecutiveFailures: 0,
  };
  delete next.quarantined;
  delete next.quarantineReason;
  return next;
}

/**
 * Builds the persisted `FeedStateEntry` for a failed feed refresh while preserving
 * the prior valid shard metadata and recording quarantine state when applicable.
 */
export function buildFailedFeedStateEntry(
  prev: FeedStateEntry | undefined,
  nowIso: string,
  err: unknown,
): FeedStateEntry | undefined {
  if (!prev) {
    return undefined;
  }
  const quarantineReason = extractQuarantineReason(err);
  const next: FeedStateEntry = {
    ...prev,
    checkedAt: nowIso,
    status: 'error',
    consecutiveFailures: (prev.consecutiveFailures ?? 0) + 1,
  };
  if (quarantineReason) {
    next.quarantined = true;
    next.quarantineReason = quarantineReason;
  } else {
    delete next.quarantined;
    delete next.quarantineReason;
  }
  return next;
}
