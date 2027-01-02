import {execFile} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  DEFAULT_DATA_V1_DIR,
  R2_BUCKET_NAME,
  REPO_ROOT,
  collectSnapshotFiles,
  sha256Hex,
  takeArg,
} from './lib/cli-utils.js';
import {
  computeR2SyncPlan,
  type ManifestEntry,
  type SnapshotManifest,
} from './r2-diff.js';
import {
  META_JSON_REL_PATH,
  REGISTRY_BIN_REL_PATH,
  REGISTRY_HISTORY_PREFIX,
  buildRegistryBackupRelPath,
  compareCodeUnits,
  executePublishPhases,
  filterPrunableR2Paths,
  isProtectedR2Path,
  partitionPublishPhases,
  resolvePublishFeedStatePath,
  stampSnapshotMeta,
  type ExecutePublishPhasesOptions,
  type PublishPhases,
} from './publish-r2-registry.js';
import {
  archiveSummaryRelPath,
  buildArchiveSummary,
  writeArchiveSummaryFile,
} from './archive-summary.js';
import {
  DEFAULT_R2_MAX_ATTEMPTS,
  DEFAULT_R2_RETRY_DELAY_MS,
  DEFAULT_S3_CONCURRENCY,
  createR2S3Transport,
  isTransientR2Error,
  resolveR2S3Config,
  summarizeR2Error,
  withR2Retry,
  type R2S3Transport,
  type RetryR2Options,
} from './publish-r2-s3.js';

export {
  DEFAULT_R2_MAX_ATTEMPTS,
  DEFAULT_R2_RETRY_DELAY_MS,
  META_JSON_REL_PATH,
  REGISTRY_BIN_REL_PATH,
  REGISTRY_HISTORY_PREFIX,
  buildRegistryBackupRelPath,
  executePublishPhases,
  filterPrunableR2Paths,
  isProtectedR2Path,
  isTransientR2Error,
  partitionPublishPhases,
  withR2Retry,
  type ExecutePublishPhasesOptions,
  type PublishPhases,
  type RetryR2Options,
};

const execFileAsync = promisify(execFile);

/** Command execution signature matching `execFile` for Wrangler CLI test injection. */
export type WranglerExecFn = (
  file: string,
  args: readonly string[],
  options: {cwd: string},
) => Promise<unknown>;

/** Options for Wrangler-backed R2 snapshot upload and delete operations. */
export interface R2ObjectCommandOptions extends RetryR2Options {
  /** Optional command executor overriding `execFile` during unit tests. */
  exec?: WranglerExecFn;
}

function contentTypeForRel(rel: string): string {
  return rel.endsWith('.bin') ? 'application/octet-stream' : 'application/json';
}

function makeRetryLogger(label: string): RetryR2Options['onRetry'] {
  return (attempt, maxAttempts, delayMs, err) => {
    console.warn(
      `[publish-r2] Transient R2 error on ${label} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms: ${summarizeR2Error(err)}`,
    );
  };
}

async function runWranglerR2WithRetry(
  wranglerArgs: readonly string[],
  label: string,
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  const runExec: WranglerExecFn =
    opts.exec ??
    ((file, args, execOpts) => execFileAsync(file, [...args], execOpts));
  await withR2Retry(() => runExec('npx', wranglerArgs, {cwd: REPO_ROOT}), {
    ...opts,
    onRetry: opts.onRetry ?? makeRetryLogger(label),
  });
}

function wranglerR2Args(
  action: 'put' | 'delete' | 'get',
  rel: string,
  ...extra: string[]
): string[] {
  return [
    'wrangler',
    'r2',
    'object',
    action,
    `${R2_BUCKET_NAME}/v1/${rel}`,
    ...extra,
  ];
}

/** Uploads one snapshot file to Cloudflare R2 via Wrangler with bounded retries. */
export async function uploadSnapshotFile(
  abs: string,
  rel: string,
  scopeFlag: '--remote' | '--local',
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  await runWranglerR2WithRetry(
    wranglerR2Args(
      'put',
      rel,
      '--file',
      abs,
      '--content-type',
      contentTypeForRel(rel),
      scopeFlag,
    ),
    `put v1/${rel}`,
    opts,
  );
}

/** Deletes one stale snapshot object from Cloudflare R2 via Wrangler with bounded retries. */
export async function deleteRemoteObject(
  rel: string,
  scopeFlag: '--remote' | '--local',
  opts: R2ObjectCommandOptions = {},
): Promise<void> {
  await runWranglerR2WithRetry(
    wranglerR2Args('delete', rel, scopeFlag),
    `delete v1/${rel}`,
    opts,
  );
}

function asSnapshotManifest(
  parsed: Partial<SnapshotManifest> | null,
): SnapshotManifest | null {
  return parsed && typeof parsed.files === 'object' && parsed.files !== null
    ? (parsed as SnapshotManifest)
    : null;
}

async function fetchRemoteManifest(
  explicitManifestPath?: string,
  s3?: R2S3Transport | null,
): Promise<SnapshotManifest | null> {
  if (explicitManifestPath) {
    const abs = resolve(explicitManifestPath);
    if (!existsSync(abs)) {
      return null;
    }
    return asSnapshotManifest(
      JSON.parse(readFileSync(abs, 'utf-8')) as Partial<SnapshotManifest>,
    );
  }
  if (s3) {
    return asSnapshotManifest(
      await s3.getJson<Partial<SnapshotManifest>>(
        R2_BUCKET_NAME,
        'v1/manifest.json',
      ),
    );
  }
  try {
    const {stdout} = await execFileAsync(
      'npx',
      wranglerR2Args('get', 'manifest.json', '--remote', '--pipe'),
      {cwd: REPO_ROOT, maxBuffer: 10 * 1024 * 1024},
    );
    return asSnapshotManifest(JSON.parse(stdout) as Partial<SnapshotManifest>);
  } catch {
    return null;
  }
}

/**
 * Resolves the R2 S3 transport for `--remote` publishes. Fails fast when
 * `requireS3` is true and either `--remote` is absent or S3 credentials are missing.
 */
export function resolveRemoteTransport(
  useRemote: boolean,
  requireS3: boolean,
  env: Record<string, string | undefined> = process.env,
): R2S3Transport | null {
  if (!useRemote) {
    if (requireS3) {
      throw new Error('--require-s3 requires --remote');
    }
    return null;
  }
  const {config, missing} = resolveR2S3Config(env);
  if (config) {
    return createR2S3Transport(config);
  }
  if (requireS3) {
    throw new Error(
      `--require-s3 specified but missing R2 S3 environment variable(s): ${missing.join(', ')}`,
    );
  }
  if (env.CLOUDFLARE_API_TOKEN?.trim()) {
    console.warn(
      `[publish-r2:remote] R2 S3 credentials missing (${missing.join(', ')}); falling back to Wrangler CLI transport.`,
    );
  }
  return null;
}

function parseConcurrency(raw?: string): number {
  if (!raw) {
    return DEFAULT_S3_CONCURRENCY;
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) {
    throw new Error(`Invalid --concurrency value: ${raw}`);
  }
  return n;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const useRemote = args.has('--remote');
  const useLocal = args.has('--local');
  const forceAll = args.has('--force');
  const forcePrune = args.has('--force-prune');
  const requireS3 = args.has('--require-s3');
  const compareRemote = args.has('--compare-remote');
  const concurrency = parseConcurrency(takeArg(argv, '--concurrency'));
  const remoteManifestArg = takeArg(argv, '--remote-manifest');
  const dataRootArg = takeArg(argv, '--data-dir');
  const dataRoot = dataRootArg ? resolve(dataRootArg) : DEFAULT_DATA_V1_DIR;
  const modeLabel = useRemote ? 'remote' : useLocal ? 'local' : 'dry-run';

  const s3 = resolveRemoteTransport(useRemote, requireS3);
  try {
    const toRel = (abs: string) => relative(dataRoot, abs).replace(/\\/g, '/');
    const snapshotFiles = collectSnapshotFiles(dataRoot)
      .filter((abs) => toRel(abs) !== 'manifest.json')
      .sort((a, b) => compareCodeUnits(toRel(a), toRel(b)));

    const filesMap: Record<string, ManifestEntry> = {};
    let totalBytes = 0;
    for (const abs of snapshotFiles) {
      const buf = readFileSync(abs);
      filesMap[toRel(abs)] = {bytes: buf.length, sha256: sha256Hex(buf)};
      totalBytes += buf.length;
    }

    totalBytes += stampSnapshotMeta(dataRoot, filesMap, {
      feedStatePath: resolvePublishFeedStatePath(dataRoot),
    }).bytesDelta;

    const contentSha256 = sha256Hex(JSON.stringify(filesMap));
    const manifest: SnapshotManifest = {
      contentSha256,
      specVersion: SPEC_VERSION,
      totalFiles: snapshotFiles.length,
      totalBytes,
      files: filesMap,
    };

    const manifestPath = join(dataRoot, 'manifest.json');
    writeFileSync(
      manifestPath,
      JSON.stringify(manifest, null, 2) + '\n',
      'utf-8',
    );

    const kb = (totalBytes / 1024).toFixed(1);
    console.log(
      `[publish-r2:${modeLabel}] Manifest written (${manifest.totalFiles} snapshot files, ${kb} KB total) -> ${manifestPath}`,
    );
    console.log(
      `[publish-r2:${modeLabel}] Target R2 bucket prefix: r2://${R2_BUCKET_NAME}/v1/`,
    );

    const shouldCompare =
      useRemote || compareRemote || Boolean(remoteManifestArg);
    const remoteManifest = shouldCompare
      ? await fetchRemoteManifest(remoteManifestArg, s3)
      : null;

    if (!useRemote && !useLocal) {
      if (shouldCompare) {
        if (!remoteManifest) {
          console.log(
            `[publish-r2:dry-run] No remote manifest found; initial sync would upload all ${snapshotFiles.length} snapshot files (0 deletes).`,
          );
          return;
        }
        const plan = computeR2SyncPlan(filesMap, remoteManifest.files, {
          force: forceAll,
          forcePrune,
        });
        const prunableDeletes = filterPrunableR2Paths(plan.toDelete);
        console.log(
          `[publish-r2:dry-run] Diff vs remote: ${plan.toUpload.length} upload(s), ${prunableDeletes.length} stale deletion(s), ${plan.unchangedCount} unchanged.`,
        );
        if (
          plan.toUpload.includes(REGISTRY_BIN_REL_PATH) &&
          filesMap[REGISTRY_BIN_REL_PATH]
        ) {
          const backupRel = buildRegistryBackupRelPath(
            filesMap[REGISTRY_BIN_REL_PATH].sha256,
          );
          console.log(
            `[publish-r2:dry-run] Would archive immutable registry backup -> r2://${R2_BUCKET_NAME}/v1/${backupRel}`,
          );
        }
        const archive = buildArchiveSummary(dataRoot);
        if (archive) {
          console.log(
            `[publish-r2:dry-run] Would write monthly archive summary -> r2://${R2_BUCKET_NAME}/v1/${archiveSummaryRelPath()} (agencies: ${Object.keys(archive.agencies).length})`,
          );
        }
        if (prunableDeletes.length > 0) {
          const sample = prunableDeletes.slice(0, 20).join(', ');
          console.log(
            `[publish-r2:dry-run] Stale objects preview (${Math.min(20, prunableDeletes.length)}/${prunableDeletes.length}): ${sample}`,
          );
        }
        console.log(
          prunableDeletes.length > 0 && plan.pruneBlockedReason
            ? `[publish-r2:dry-run] Safety verdict: BLOCKED (${plan.pruneBlockedReason})`
            : '[publish-r2:dry-run] Safety verdict: OK',
        );
      }
      return;
    }

    const scopeFlag = useRemote ? '--remote' : '--local';
    const relToAbs = new Map<string, string>();
    for (const abs of snapshotFiles) {
      relToAbs.set(relative(dataRoot, abs).replace(/\\/g, '/'), abs);
    }
    let filesToUploadRel = Array.from(relToAbs.keys()).sort(compareCodeUnits);
    let staleToDelete: string[] = [];

    if (remoteManifest) {
      const plan = computeR2SyncPlan(filesMap, remoteManifest.files, {
        force: forceAll,
        forcePrune,
      });
      const prunableDeletes = filterPrunableR2Paths(plan.toDelete);
      if (prunableDeletes.length > 0 && plan.pruneBlockedReason) {
        throw new Error(plan.pruneBlockedReason);
      }
      filesToUploadRel = plan.toUpload;
      staleToDelete = prunableDeletes;
      if (filesToUploadRel.length === 0 && staleToDelete.length === 0) {
        console.log(
          `[publish-r2:${modeLabel}] All ${snapshotFiles.length} snapshot files already up to date in r2://${R2_BUCKET_NAME}/v1/ (0 uploads, 0 deletes); skipping manifest rewrite.`,
        );
        return;
      }
      console.log(
        `[publish-r2:${modeLabel}] Uploading ${filesToUploadRel.length}/${snapshotFiles.length} changed file(s), pruning ${staleToDelete.length} stale object(s) (transport=${s3 ? 's3' : 'wrangler'}, concurrency=${concurrency})...`,
      );
    } else if (useRemote && !forceAll) {
      console.log(
        `[publish-r2:remote] No remote manifest found (initial seed); uploading all ${snapshotFiles.length} snapshot files (transport=${s3 ? 's3' : 'wrangler'}, concurrency=${concurrency}).`,
      );
    }

    const putObject = async (abs: string, rel: string): Promise<void> => {
      if (s3) {
        await s3.putFile(
          R2_BUCKET_NAME,
          `v1/${rel}`,
          abs,
          contentTypeForRel(rel),
          {onRetry: makeRetryLogger(`put v1/${rel}`)},
        );
        return;
      }
      await uploadSnapshotFile(abs, rel, scopeFlag);
    };

    let uploaded = 0;
    let deleted = 0;
    const shouldBackupRegistry =
      useRemote &&
      filesToUploadRel.includes(REGISTRY_BIN_REL_PATH) &&
      Boolean(filesMap[REGISTRY_BIN_REL_PATH]);
    const metaAbs = relToAbs.get(META_JSON_REL_PATH);
    const archive = useRemote ? writeArchiveSummaryFile(dataRoot) : null;

    await executePublishPhases({
      filesToUploadRel,
      staleToDelete,
      concurrency,
      beforePointerRollout: async () => {
        if (shouldBackupRegistry) {
          const registryAbs = relToAbs.get(REGISTRY_BIN_REL_PATH);
          const registryEntry = filesMap[REGISTRY_BIN_REL_PATH];
          if (!registryAbs || !registryEntry) {
            throw new Error(
              `Missing local registry file for backup: ${REGISTRY_BIN_REL_PATH}`,
            );
          }
          const backupRel = buildRegistryBackupRelPath(registryEntry.sha256);
          await putObject(registryAbs, backupRel);
          console.log(
            `[publish-r2:remote] Archived immutable registry backup -> r2://${R2_BUCKET_NAME}/v1/${backupRel}`,
          );
        }
        if (archive) {
          await putObject(archive.abs, archive.rel);
          console.log(
            `[publish-r2:remote] Wrote monthly archive summary (agencies: ${archive.agencyCount}) -> r2://${R2_BUCKET_NAME}/v1/${archive.rel}`,
          );
        }
      },
      uploadFile: async (rel) => {
        const abs = relToAbs.get(rel);
        if (!abs) {
          throw new Error(`Missing local snapshot file for upload: ${rel}`);
        }
        await putObject(abs, rel);
        uploaded++;
        if (uploaded % 25 === 0 || uploaded === filesToUploadRel.length) {
          console.log(
            `[publish-r2:${modeLabel}] Uploaded ${uploaded}/${filesToUploadRel.length} files`,
          );
        }
      },
      uploadMeta: metaAbs
        ? async () => {
            await putObject(metaAbs, META_JSON_REL_PATH);
            console.log(
              `[publish-r2:${modeLabel}] Updated atomic runtime swap r2://${R2_BUCKET_NAME}/v1/${META_JSON_REL_PATH}`,
            );
          }
        : undefined,
      deleteFile: async (rel) => {
        await deleteRemoteObject(rel, scopeFlag);
        deleted++;
        if (deleted % 25 === 0 || deleted === staleToDelete.length) {
          console.log(
            `[publish-r2:${modeLabel}] Pruned ${deleted}/${staleToDelete.length} stale object(s)`,
          );
        }
      },
      deleteFilesBatch: s3
        ? async (rels) => {
            await s3.deleteKeys(
              R2_BUCKET_NAME,
              rels.map((rel) => `v1/${rel}`),
              {onRetry: makeRetryLogger(`delete batch (${rels.length})`)},
            );
            console.log(
              `[publish-r2:${modeLabel}] Pruned ${rels.length}/${staleToDelete.length} stale object(s) in batch`,
            );
          }
        : undefined,
      uploadManifest: async () => {
        await putObject(manifestPath, 'manifest.json');
        console.log(
          `[publish-r2:${modeLabel}] Updated r2://${R2_BUCKET_NAME}/v1/manifest.json`,
        );
      },
    });
  } finally {
    s3?.destroy();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err) => {
    console.error('[publish-r2] Failed:', err);
    process.exit(1);
  });
}
