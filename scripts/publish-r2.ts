import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';
import {
  computeR2SyncPlan,
  type ManifestEntry,
  type SnapshotManifest,
} from './r2-diff.js';

const execFileAsync = promisify(execFile);

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DATA_V1_ROOT = join(REPO_ROOT, 'public', 'data', 'v1');
const BUCKET_NAME = 'waitgrade-snapshots';

function takeArg(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return undefined;
}

function collectSnapshotFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSnapshotFiles(full));
    } else if (name.endsWith('.json') || name.endsWith('.capnp.bin')) {
      out.push(full);
    }
  }
  return out;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from(
    {length: Math.min(limit, items.length)},
    async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) {
          break;
        }
        await worker(items[idx], idx);
      }
    },
  );
  await Promise.all(runners);
}

async function uploadSnapshotFile(
  abs: string,
  rel: string,
  scopeFlag: '--remote' | '--local',
): Promise<void> {
  const key = `${BUCKET_NAME}/v1/${rel}`;
  const contentType = rel.endsWith('.bin')
    ? 'application/octet-stream'
    : 'application/json';
  await execFileAsync(
    'npx',
    [
      'wrangler',
      'r2',
      'object',
      'put',
      key,
      '--file',
      abs,
      '--content-type',
      contentType,
      scopeFlag,
    ],
    {cwd: REPO_ROOT},
  );
}

async function deleteRemoteObject(
  rel: string,
  scopeFlag: '--remote' | '--local',
): Promise<void> {
  const key = `${BUCKET_NAME}/v1/${rel}`;
  await execFileAsync(
    'npx',
    ['wrangler', 'r2', 'object', 'delete', key, scopeFlag],
    {cwd: REPO_ROOT},
  );
}

async function fetchRemoteManifest(
  explicitManifestPath?: string,
): Promise<SnapshotManifest | null> {
  if (explicitManifestPath) {
    const abs = resolve(explicitManifestPath);
    if (!existsSync(abs)) {
      return null;
    }
    const parsed = JSON.parse(
      readFileSync(abs, 'utf-8'),
    ) as Partial<SnapshotManifest>;
    if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
      return parsed as SnapshotManifest;
    }
    return null;
  }

  try {
    const {stdout} = await execFileAsync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'get',
        `${BUCKET_NAME}/v1/manifest.json`,
        '--remote',
        '--pipe',
      ],
      {cwd: REPO_ROOT, maxBuffer: 10 * 1024 * 1024},
    );
    const parsed = JSON.parse(stdout) as Partial<SnapshotManifest>;
    if (parsed && typeof parsed.files === 'object' && parsed.files !== null) {
      return parsed as SnapshotManifest;
    }
    return null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const useRemote = args.has('--remote');
  const useLocal = args.has('--local');
  const forceAll = args.has('--force');
  const forcePrune = args.has('--force-prune');
  const compareRemote = args.has('--compare-remote');
  const remoteManifestArg = takeArg(argv, '--remote-manifest');
  const dataRootArg = takeArg(argv, '--data-dir');
  const dataRoot = dataRootArg ? resolve(dataRootArg) : DATA_V1_ROOT;
  const modeLabel = useRemote ? 'remote' : useLocal ? 'local' : 'dry-run';

  const snapshotFiles = collectSnapshotFiles(dataRoot)
    .filter((abs) => relative(dataRoot, abs) !== 'manifest.json')
    .sort((a, b) => relative(dataRoot, a).localeCompare(relative(dataRoot, b)));

  const filesMap: Record<string, ManifestEntry> = {};
  let totalBytes = 0;

  for (const abs of snapshotFiles) {
    const rel = relative(dataRoot, abs).replace(/\\/g, '/');
    const buf = readFileSync(abs);
    const sha256 = createHash('sha256').update(buf).digest('hex');
    filesMap[rel] = {bytes: buf.length, sha256};
    totalBytes += buf.length;
  }

  const contentSha256 = createHash('sha256')
    .update(JSON.stringify(filesMap))
    .digest('hex');

  const manifest: SnapshotManifest = {
    contentSha256,
    specVersion: '0.3',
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
    `[publish-r2:${modeLabel}] Target R2 bucket prefix: r2://${BUCKET_NAME}/v1/`,
  );

  const shouldCompare =
    useRemote || compareRemote || Boolean(remoteManifestArg);
  const remoteManifest = shouldCompare
    ? await fetchRemoteManifest(remoteManifestArg)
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
      console.log(
        `[publish-r2:dry-run] Diff vs remote: ${plan.toUpload.length} upload(s), ${plan.toDelete.length} stale deletion(s), ${plan.unchangedCount} unchanged.`,
      );
      if (plan.toDelete.length > 0) {
        const sample = plan.toDelete.slice(0, 20).join(', ');
        console.log(
          `[publish-r2:dry-run] Stale objects preview (${Math.min(20, plan.toDelete.length)}/${plan.toDelete.length}): ${sample}`,
        );
      }
      if (plan.pruneBlockedReason) {
        console.log(
          `[publish-r2:dry-run] Safety verdict: BLOCKED (${plan.pruneBlockedReason})`,
        );
      } else {
        console.log('[publish-r2:dry-run] Safety verdict: OK');
      }
    }
    return;
  }

  const scopeFlag = useRemote ? '--remote' : '--local';
  let filesToUpload = snapshotFiles;
  let staleToDelete: string[] = [];

  if (remoteManifest) {
    const plan = computeR2SyncPlan(filesMap, remoteManifest.files, {
      force: forceAll,
      forcePrune,
    });
    if (plan.toDelete.length > 0 && plan.pruneBlockedReason) {
      throw new Error(plan.pruneBlockedReason);
    }
    const uploadSet = new Set(plan.toUpload);
    filesToUpload = snapshotFiles.filter((abs) =>
      uploadSet.has(relative(dataRoot, abs).replace(/\\/g, '/')),
    );
    staleToDelete = plan.toDelete;
    if (filesToUpload.length === 0 && staleToDelete.length === 0) {
      console.log(
        `[publish-r2:${modeLabel}] All ${snapshotFiles.length} snapshot files already up to date in r2://${BUCKET_NAME}/v1/ (0 uploads, 0 deletes); skipping manifest rewrite.`,
      );
      return;
    }
    console.log(
      `[publish-r2:${modeLabel}] Uploading ${filesToUpload.length}/${snapshotFiles.length} changed file(s), pruning ${staleToDelete.length} stale object(s)...`,
    );
  } else if (useRemote && !forceAll) {
    console.log(
      `[publish-r2:remote] No remote manifest found (initial seed); uploading all ${snapshotFiles.length} snapshot files.`,
    );
  }

  if (filesToUpload.length > 0) {
    let uploaded = 0;
    await runWithConcurrency(filesToUpload, 8, async (abs) => {
      const rel = relative(dataRoot, abs).replace(/\\/g, '/');
      await uploadSnapshotFile(abs, rel, scopeFlag);
      uploaded++;
      if (uploaded % 25 === 0 || uploaded === filesToUpload.length) {
        console.log(
          `[publish-r2:${modeLabel}] Uploaded ${uploaded}/${filesToUpload.length} files`,
        );
      }
    });
  }

  await uploadSnapshotFile(manifestPath, 'manifest.json', scopeFlag);
  console.log(
    `[publish-r2:${modeLabel}] Updated r2://${BUCKET_NAME}/v1/manifest.json`,
  );

  if (staleToDelete.length > 0) {
    let deleted = 0;
    await runWithConcurrency(staleToDelete, 8, async (rel) => {
      await deleteRemoteObject(rel, scopeFlag);
      deleted++;
      if (deleted % 25 === 0 || deleted === staleToDelete.length) {
        console.log(
          `[publish-r2:${modeLabel}] Pruned ${deleted}/${staleToDelete.length} stale object(s)`,
        );
      }
    });
  }
}

main().catch((err) => {
  console.error('[publish-r2] Failed:', err);
  process.exit(1);
});
