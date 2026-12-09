import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DATA_V1_ROOT = join(REPO_ROOT, 'public', 'data', 'v1');
const BUCKET_NAME = 'waitgrade-snapshots';

interface ManifestEntry {
  bytes: number;
  sha256: string;
}

interface SnapshotManifest {
  contentSha256: string;
  specVersion: '0.1';
  totalFiles: number;
  totalBytes: number;
  files: Record<string, ManifestEntry>;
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

async function fetchRemoteManifest(): Promise<SnapshotManifest | null> {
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

async function main() {
  const args = new Set(process.argv.slice(2));
  const useRemote = args.has('--remote');
  const useLocal = args.has('--local');
  const forceAll = args.has('--force');
  const modeLabel = useRemote ? 'remote' : useLocal ? 'local' : 'dry-run';

  const snapshotFiles = collectSnapshotFiles(DATA_V1_ROOT)
    .filter((abs) => relative(DATA_V1_ROOT, abs) !== 'manifest.json')
    .sort((a, b) =>
      relative(DATA_V1_ROOT, a).localeCompare(relative(DATA_V1_ROOT, b)),
    );

  const filesMap: Record<string, ManifestEntry> = {};
  let totalBytes = 0;

  for (const abs of snapshotFiles) {
    const rel = relative(DATA_V1_ROOT, abs).replace(/\\/g, '/');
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
    specVersion: '0.1',
    totalFiles: snapshotFiles.length,
    totalBytes,
    files: filesMap,
  };

  const manifestPath = join(DATA_V1_ROOT, 'manifest.json');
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

  if (!useRemote && !useLocal) {
    return;
  }

  const scopeFlag = useRemote ? '--remote' : '--local';
  let filesToUpload = snapshotFiles;

  if (useRemote && !forceAll) {
    const remoteManifest = await fetchRemoteManifest();
    if (!remoteManifest) {
      console.log(
        `[publish-r2:remote] No remote manifest found (initial seed); uploading all ${snapshotFiles.length} snapshot files.`,
      );
    } else {
      filesToUpload = snapshotFiles.filter((abs) => {
        const rel = relative(DATA_V1_ROOT, abs).replace(/\\/g, '/');
        const localEntry = filesMap[rel];
        const remoteEntry = remoteManifest.files[rel];
        return (
          !remoteEntry ||
          remoteEntry.sha256 !== localEntry.sha256 ||
          remoteEntry.bytes !== localEntry.bytes
        );
      });
      if (filesToUpload.length === 0) {
        console.log(
          `[publish-r2:remote] All ${snapshotFiles.length} snapshot files already up to date in r2://${BUCKET_NAME}/v1/ (0 uploads)`,
        );
        return;
      }
      console.log(
        `[publish-r2:remote] Uploading ${filesToUpload.length}/${snapshotFiles.length} changed snapshot files...`,
      );
    }
  }

  let uploaded = 0;
  await runWithConcurrency(filesToUpload, 8, async (abs) => {
    const rel = relative(DATA_V1_ROOT, abs).replace(/\\/g, '/');
    await uploadSnapshotFile(abs, rel, scopeFlag);
    uploaded++;
    if (uploaded % 25 === 0 || uploaded === filesToUpload.length) {
      console.log(
        `[publish-r2:${modeLabel}] Uploaded ${uploaded}/${filesToUpload.length} files`,
      );
    }
  });

  await uploadSnapshotFile(manifestPath, 'manifest.json', scopeFlag);
  console.log(
    `[publish-r2:${modeLabel}] Updated r2://${BUCKET_NAME}/v1/manifest.json`,
  );
}

main().catch((err) => {
  console.error('[publish-r2] Failed:', err);
  process.exit(1);
});
