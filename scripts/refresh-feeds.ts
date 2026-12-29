import {execFile, execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {promisify} from 'node:util';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {SiteIndex} from '../src/core/types.js';
import {diffSnapshotDirs, ensureBaselineChangelog} from './changelog-diff.js';
import {
  decideFeedRefreshAction,
  type FeedStateEntry,
  type FeedStateFile,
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
import {
  FEED_STATE_R2_KEY,
  uploadFeedStateToR2,
} from './publish-r2-feed-state.js';
import {
  checkShardVersionsBatch,
  computeJitteredMaxAgeDays,
  DEFAULT_FETCH_CONCURRENCY,
  type IsolatedFeedFailure,
  parseMaxAgeDaysArg,
  resolveCompileConcurrency,
  runIsolatedConcurrentLoop,
  runWithPerHostConcurrency,
  stageExistingShards,
  summarizeRegistryDiffOutput,
} from './refresh-feeds-concurrency.js';
import {fetchConditionalZip} from './refresh-feeds-fetch.js';
import {
  atomicWriteJsonFile,
  buildFailedFeedStateEntry,
  buildUnchangedFeedStateEntry,
  canonicalizeForHash,
  type CompileRelevantFeedConfig,
  computeFeedConfigSha256,
  extractQuarantineReason,
  finalizeCompiledShard,
  isShardDateStale,
  loadPreviousState,
  resolveGitSha,
  runIsolatedFeedLoop,
  sha256FileStream,
  sortFeedStateMap,
  swapStagedDirectory,
  validateAssembledSnapshots,
} from './refresh-feeds-state.js';

export type {CompileRelevantFeedConfig, IsolatedFeedFailure};
export {
  computeFeedConfigSha256,
  computeJitteredMaxAgeDays,
  finalizeCompiledShard,
  isShardDateStale,
  parseMaxAgeDaysArg,
  runIsolatedFeedLoop,
  validateAssembledSnapshots,
};

const execFileAsync = promisify(execFile);
const STATE_KEY = FEED_STATE_R2_KEY;
const DIFF_REGISTRY_MAX_BUFFER = 64 * 1024 * 1024;
const COMPILE_FEED_MAX_BUFFER = 16 * 1024 * 1024;

interface PhaseTimings {
  checkMs: number;
  fetchMs: number;
  compileMs: number;
  assembleMs: number;
  diffMs: number;
  startedAt: number;
}

interface CompileQueueItem {
  id: string;
  feed: CompileRelevantFeedConfig;
  zipPath: string;
  zipBytes: number;
  pendingState?: FeedStateEntry;
}

function parseFeedFilter(rawArgs: readonly string[]): Set<string> | undefined {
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

function logCompactSummary(
  changedFeedsCount: number,
  materialChanges: boolean,
  failures: readonly IsolatedFeedFailure[],
  timings: PhaseTimings,
): void {
  const totalMs = Math.round(Date.now() - timings.startedAt);
  const failedSuffix =
    failures.length > 0
      ? ` failed_ids=${failures.map((f) => f.feedId).join(',')}`
      : '';
  console.log(
    `[refresh-gtfs] summary changed_feeds=${changedFeedsCount} material_changes=${materialChanges} failed_feeds=${failures.length}${failedSuffix} timings_ms=check:${timings.checkMs},fetch:${timings.fetchMs},compile:${timings.compileMs},assemble:${timings.assembleMs},diff:${timings.diffMs},total:${totalMs}`,
  );
}

async function main(): Promise<void> {
  const timings: PhaseTimings = {
    checkMs: 0,
    fetchMs: 0,
    compileMs: 0,
    assembleMs: 0,
    diffMs: 0,
    startedAt: Date.now(),
  };

  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const publishRemote = args.has('--publish-r2');
  const remoteState = args.has('--remote-state') || publishRemote;
  const skipDownload = args.has('--skip-download');
  const forceAll = args.has('--force');
  const onlyMissing = args.has('--only-missing');
  const feedFilter = parseFeedFilter(rawArgs);
  const explicitMaxAgeDays = parseMaxAgeDaysArg(rawArgs);
  const compileConcurrency = resolveCompileConcurrency();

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
  const prevState = await loadPreviousState(
    localStatePath,
    STATE_KEY,
    remoteState,
  );
  const nextFeedsState: Record<string, FeedStateEntry> = {...prevState.feeds};
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const targetFeeds = (cfg.feeds as CompileRelevantFeedConfig[]).filter(
    (f) => !feedFilter || feedFilter.has(f.id),
  );

  // Batched Cap'n Proto shard schema check (1 spawn instead of 53).
  const checkStart = Date.now();
  const capnpPaths = targetFeeds.map((f) =>
    join(feedsOutDir, `${f.id}.schedule.capnp.bin`),
  );
  const shardCurrentMap = checkShardVersionsBatch(compilerBin, capnpPaths);
  timings.checkMs = Date.now() - checkStart;

  // Phase A: bounded concurrent conditional HTTP fetch (serialized per host).
  const fetchStart = Date.now();
  const compileQueue: CompileQueueItem[] = [];
  const fetchFailures = await runWithPerHostConcurrency(
    targetFeeds,
    DEFAULT_FETCH_CONCURRENCY,
    async (f) => {
      const zipPath = join(cacheDir, f.file);
      const liveCapnp = join(feedsOutDir, `${f.id}.schedule.capnp.bin`);
      const hasExistingShard = Boolean(shardCurrentMap.get(liveCapnp));
      const prevEntry = prevState.feeds[f.id];
      const configSha256 = computeFeedConfigSha256(f);
      const configChanged =
        hasExistingShard && prevEntry?.configSha256 !== configSha256;
      const effectiveMaxAgeDays =
        explicitMaxAgeDays ?? computeJitteredMaxAgeDays(f.id);
      const dateStale =
        hasExistingShard &&
        isShardDateStale(prevEntry, nowMs, effectiveMaxAgeDays);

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
        const zipSize = statSync(zipPath).size;
        const newSha = await sha256FileStream(zipPath);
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
            nextFeedsState[f.id] = buildUnchangedFeedStateEntry(
              prevEntry,
              nowIso,
              configSha256,
            );
          }
          return;
        }
        pendingState = {
          etag: prevEntry?.etag,
          lastModified: prevEntry?.lastModified,
          zipSha256: newSha,
          configSha256,
          bytes: zipSize,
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
            nextFeedsState[f.id] = buildUnchangedFeedStateEntry(
              prevEntry,
              nowIso,
              configSha256,
              {
                etag: outcome.etag ?? prevEntry.etag,
                lastModified: outcome.lastModified ?? prevEntry.lastModified,
              },
            );
          }
          return;
        }

        if (decision === 'unchanged-hash') {
          const mb = ((outcome.bytes ?? 0) / (1024 * 1024)).toFixed(2);
          console.log(
            `[refresh-gtfs] ${f.id}: SHA-256 unchanged (${outcome.zipSha256?.slice(0, 12)}, ${mb} MB), skipped compile`,
          );
          if (prevEntry) {
            nextFeedsState[f.id] = buildUnchangedFeedStateEntry(
              prevEntry,
              nowIso,
              configSha256,
              {
                etag: outcome.etag ?? prevEntry.etag,
                lastModified: outcome.lastModified ?? prevEntry.lastModified,
              },
            );
          }
          return;
        }

        const zipBytes =
          outcome.bytes ?? (existsSync(zipPath) ? statSync(zipPath).size : 0);
        const zipSha =
          outcome.zipSha256 ??
          prevEntry?.zipSha256 ??
          (existsSync(zipPath) ? await sha256FileStream(zipPath) : '');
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

      const zipBytes =
        pendingState?.bytes ??
        (existsSync(zipPath) ? statSync(zipPath).size : 0);
      compileQueue.push({
        id: f.id,
        feed: f,
        zipPath,
        zipBytes,
        pendingState,
      });
    },
  );
  timings.fetchMs = Date.now() - fetchStart;

  const baselineRegistryBin = join(dataRoot, 'registry.capnp.bin');
  const hasCoreArtifacts =
    existsSync(join(dataRoot, 'index.json')) &&
    existsSync(join(dataRoot, 'agencies.json')) &&
    existsSync(join(dataRoot, 'feed-routes.json')) &&
    existsSync(baselineRegistryBin);

  // Defer copying existing shards into v1.next/feeds/ until compile or assemble is needed.
  const needsStaging = compileQueue.length > 0 || forceAll || !hasCoreArtifacts;
  if (needsStaging) {
    stageExistingShards(feedsOutDir, stagingFeedsDir);
  }

  // Phase B: bounded concurrent compile-feed (largest zips scheduled first to reduce tail).
  const compileStart = Date.now();
  const changedFeeds: string[] = [];
  let compileFailures: IsolatedFeedFailure[] = [];
  if (compileQueue.length > 0) {
    const orderedQueue = [...compileQueue].sort(
      (a, b) => b.zipBytes - a.zipBytes || a.id.localeCompare(b.id),
    );
    compileFailures = await runIsolatedConcurrentLoop(
      orderedQueue,
      compileConcurrency,
      async (task) => {
        console.log(`[refresh-gtfs] Compiling feed ${task.id} into staging...`);
        const liveCapnp = join(feedsOutDir, `${task.id}.schedule.capnp.bin`);
        const stagedCapnp = join(
          stagingFeedsDir,
          `${task.id}.schedule.capnp.bin`,
        );
        const tmpCapnp = `${stagedCapnp}.tmp.${process.pid}`;
        const compileArgs = [
          'compile-feed',
          '--config',
          cfgPath,
          '--feed-id',
          task.id,
          '--zip',
          task.zipPath,
          '--out-capnp',
          tmpCapnp,
          '--registry-bin',
          baselineRegistryBin,
          '--strict-quarantine',
          '--auto-date',
        ];
        if (existsSync(liveCapnp)) {
          compileArgs.push('--prior-shard', liveCapnp);
        }
        try {
          const {stdout, stderr} = await execFileAsync(
            compilerBin,
            compileArgs,
            {
              cwd: REPO_ROOT,
              encoding: 'utf-8',
              maxBuffer: COMPILE_FEED_MAX_BUFFER,
            },
          );
          if (stdout.trim()) {
            process.stdout.write(stdout);
          }
          if (stderr.trim()) {
            process.stderr.write(stderr);
          }
          finalizeCompiledShard(tmpCapnp, stagedCapnp);
        } catch (err) {
          rmSync(tmpCapnp, {force: true});
          throw err;
        }
        if (task.pendingState) {
          nextFeedsState[task.id] = task.pendingState;
        }
        changedFeeds.push(task.id);
      },
    );
  }
  changedFeeds.sort((a, b) => a.localeCompare(b));
  timings.compileMs = Date.now() - compileStart;

  const failures = [...fetchFailures, ...compileFailures];
  let allQuarantinedWithPrior = failures.length > 0;
  for (const failure of failures) {
    const updated = buildFailedFeedStateEntry(
      prevState.feeds[failure.feedId],
      nowIso,
      failure.error,
    );
    if (updated) {
      nextFeedsState[failure.feedId] = updated;
    }
    const reason = extractQuarantineReason(failure.error);
    if (reason) {
      if (
        !existsSync(join(feedsOutDir, `${failure.feedId}.schedule.capnp.bin`))
      ) {
        allQuarantinedWithPrior = false;
      }
      console.error(
        `[refresh-gtfs] Feed '${failure.feedId}' QUARANTINED (preserving prior shard): ${reason}`,
      );
    } else {
      allQuarantinedWithPrior = false;
      console.error(
        `[refresh-gtfs] Feed '${failure.feedId}' refresh failed (preserving prior state):`,
        failure.error instanceof Error ? failure.error.message : failure.error,
      );
    }
  }

  const nextStateFile: FeedStateFile = {
    specVersion: SPEC_VERSION,
    configSha256: globalConfigSha256,
    ...(gitSha ? {gitSha} : {}),
    feeds: sortFeedStateMap(nextFeedsState),
  };
  writeFileSync(localStatePath, serializeFeedStateJson(nextStateFile), 'utf-8');

  if (
    failures.length > 0 &&
    targetFeeds.length > 0 &&
    failures.length === targetFeeds.length &&
    !allQuarantinedWithPrior
  ) {
    rmSync(stagingRoot, {recursive: true, force: true});
    throw new Error(
      `All ${failures.length} targeted feeds failed to refresh: ${failures.map((f) => f.feedId).join(', ')}`,
    );
  }

  if (changedFeeds.length === 0 && !forceAll && hasCoreArtifacts) {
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
      logCompactSummary(0, false, failures, timings);
      return;
    }

    const diffStart = Date.now();
    const diff = await diffSnapshotDirs({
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
    timings.diffMs = Date.now() - diffStart;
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
      await uploadFeedStateToR2(localStatePath, {key: STATE_KEY, remote: true});
    }
    logCompactSummary(0, materialChanges, failures, timings);
    return;
  }

  const assembleStart = Date.now();
  console.log(
    `[refresh-gtfs] Assembling staged snapshots into v1.next/ (${changedFeeds.length} changed feed(s): ${changedFeeds.join(', ') || 'forced'})...`,
  );
  const geoCacheDir = join(REPO_ROOT, '.cache', 'geo');
  const placesPath = join(geoCacheDir, 'places.tsv');
  const boundariesPath = join(geoCacheDir, 'admin-boundaries.json');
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
  if (existsSync(boundariesPath)) {
    assembleArgs.push('--boundaries', boundariesPath);
  }
  execFileSync(compilerBin, assembleArgs, {cwd: REPO_ROOT, stdio: 'inherit'});
  timings.assembleMs = Date.now() - assembleStart;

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
      const rawDiff = execFileSync(
        compilerBin,
        [
          'diff-registry',
          '--base',
          baselineRegistryBin,
          '--next',
          stagedRegistryBin,
        ],
        {
          cwd: REPO_ROOT,
          encoding: 'utf-8',
          maxBuffer: DIFF_REGISTRY_MAX_BUFFER,
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      const summary = summarizeRegistryDiffOutput(rawDiff, {
        dumpPath: join(cacheDir, 'registry-diff.log'),
      });
      if (summary) {
        console.log(summary);
      }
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

  const diffStart = Date.now();
  const diff = await diffSnapshotDirs({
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
  timings.diffMs = Date.now() - diffStart;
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
    await uploadFeedStateToR2(localStatePath, {key: STATE_KEY, remote: true});
    console.log(`[refresh-gtfs] Updated r2://${R2_BUCKET_NAME}/${STATE_KEY}`);
  }
  logCompactSummary(changedFeeds.length, materialChanges, failures, timings);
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
