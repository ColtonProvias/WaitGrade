import {execFileSync} from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import {join, resolve} from 'node:path';
import {Readable} from 'node:stream';
import {finished} from 'node:stream/promises';
import type {SiteIndex} from '../src/core/types.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

interface FeedConfig {
  id: string;
  file: string;
  url?: string;
  name: string;
}

async function downloadZipVerified(
  url: string,
  destPath: string,
): Promise<void> {
  const tmpPath = `${destPath}.tmp`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'WaitGrade-GTFS-Refresh/0.1 (+https://waitgrade.org)',
    },
  });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const ws = createWriteStream(tmpPath);
  await finished(
    Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]).pipe(
      ws,
    ),
  );

  const buf = readFileSync(tmpPath);
  // Check PK\x03\x04 ZIP magic bytes
  if (
    buf.length < 1024 ||
    buf[0] !== 0x50 ||
    buf[1] !== 0x4b ||
    buf[2] !== 0x03 ||
    buf[3] !== 0x04
  ) {
    unlinkSync(tmpPath);
    throw new Error(
      `Downloaded payload from ${url} is not a valid GTFS .zip archive (${buf.length} bytes)`,
    );
  }
  renameSync(tmpPath, destPath);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const publishRemote = args.has('--publish-r2');
  const skipDownload = args.has('--skip-download');

  const cacheDir = join(REPO_ROOT, '.cache', 'feeds');
  mkdirSync(cacheDir, {recursive: true});

  const cfg = JSON.parse(
    readFileSync(join(REPO_ROOT, 'scripts', 'feeds.config.json'), 'utf-8'),
  ) as {
    feeds: FeedConfig[];
  };

  if (!skipDownload) {
    for (const f of cfg.feeds) {
      if (!f.url) {
        continue;
      }
      const outPath = join(cacheDir, f.file);
      console.log(`[refresh-gtfs] Downloading ${f.name} (${f.url})...`);
      await downloadZipVerified(f.url, outPath);
      const mb = (statSync(outPath).size / (1024 * 1024)).toFixed(2);
      console.log(`[refresh-gtfs] Verified ${f.file} (${mb} MB)`);
    }
  }

  console.log(
    '[refresh-gtfs] Running full-network GTFS compiler (--auto-date)...',
  );
  execFileSync('npx', ['tsx', 'scripts/compile-gtfs.ts', '--auto-date'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {...process.env, WAITGRADE_FEEDS_DIR: cacheDir},
  });

  // Verify compiled output integrity before touching R2
  const dataRoot = join(REPO_ROOT, 'public', 'data', 'v1');
  const index = JSON.parse(
    readFileSync(join(dataRoot, 'index.json'), 'utf-8'),
  ) as SiteIndex;
  if (!index.stations || index.stations.length < 1400) {
    throw new Error(
      `Integrity check failed: expected >= 1400 stations in index.json, got ${index.stations?.length ?? 0}`,
    );
  }
  for (const f of cfg.feeds) {
    const shardPath = join(dataRoot, 'feeds', `${f.id}.schedule.json`);
    if (!existsSync(shardPath) || statSync(shardPath).size < 1000) {
      throw new Error(
        `Integrity check failed: missing or empty shard ${shardPath}`,
      );
    }
  }
  console.log(
    `[refresh-gtfs] Integrity verified: ${index.stations.length} stations across ${cfg.feeds.length} schedule shards.`,
  );

  console.log(
    `[refresh-gtfs] Publishing R2 manifest (${publishRemote ? 'REMOTE' : 'dry-run'})...`,
  );
  execFileSync(
    'npx',
    ['tsx', 'scripts/publish-r2.ts', publishRemote ? '--remote' : '--dry-run'],
    {cwd: REPO_ROOT, stdio: 'inherit'},
  );
}

main().catch((err) => {
  console.error('[refresh-gtfs] Failed:', err);
  process.exit(1);
});
