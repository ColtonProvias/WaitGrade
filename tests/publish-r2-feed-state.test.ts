import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {R2_BUCKET_NAME, REPO_ROOT} from '../scripts/lib/cli-utils.js';
import {resolveRemoteTransport} from '../scripts/publish-r2.js';
import {
  FEED_STATE_R2_KEY,
  fetchFeedStateFromR2,
  uploadFeedStateToR2,
} from '../scripts/publish-r2-feed-state.js';
import type {R2S3Transport} from '../scripts/publish-r2-s3.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, {recursive: true, force: true});
    }
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMemoryFeedStateTransport(objects: Map<string, Uint8Array>): {
  transport: R2S3Transport;
  putKeys: string[];
} {
  const putKeys: string[] = [];
  const transport: R2S3Transport = {
    client: {} as R2S3Transport['client'],
    putFile: async () => {},
    putBytes: async (_bucket, key, body) => {
      putKeys.push(key);
      objects.set(key, new Uint8Array(body));
    },
    deleteKeys: async () => {},
    getBytes: async (_bucket, key) => objects.get(key) ?? null,
    getText: async (_bucket, key) => {
      const buf = objects.get(key);
      return buf ? Buffer.from(buf).toString('utf-8') : null;
    },
    getJson: async <T>(_bucket: string, key: string) => {
      const buf = objects.get(key);
      return buf ? (JSON.parse(Buffer.from(buf).toString('utf-8')) as T) : null;
    },
    destroy: () => {},
  };
  return {transport, putKeys};
}

describe('publish-r2 --require-s3 and feed-state transport', () => {
  it('enforces --require-s3 in resolveRemoteTransport and CLI before touching disk', () => {
    expect(() => resolveRemoteTransport(false, true, {})).toThrow(
      /--require-s3 requires --remote/,
    );
    expect(() =>
      resolveRemoteTransport(true, true, {CLOUDFLARE_ACCOUNT_ID: 'acct'}),
    ).toThrow(/R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY/);

    const transport = resolveRemoteTransport(true, true, {
      CLOUDFLARE_ACCOUNT_ID: 'acct',
      R2_ACCESS_KEY_ID: 'key',
      R2_SECRET_ACCESS_KEY: 'sec',
    });
    expect(transport).not.toBeNull();
    transport?.destroy();

    expect(resolveRemoteTransport(true, false, {})).toBeNull();

    const dataDir = makeTempDir('wg-pub-req-');
    writeFileSync(join(dataDir, 'index.json'), '{"stations":[]}');
    let failed = false;
    try {
      execFileSync(
        'npx',
        [
          'tsx',
          'scripts/publish-r2.ts',
          '--remote',
          '--require-s3',
          '--data-dir',
          dataDir,
        ],
        {
          cwd: REPO_ROOT,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            CLOUDFLARE_API_TOKEN: 'only-token',
          },
          stdio: 'pipe',
        },
      );
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(existsSync(join(dataDir, 'manifest.json'))).toBe(false);
  });

  it('fetches and uploads v1/feed-state.json over S3 with Wrangler fallback and --require-s3', async () => {
    const objects = new Map<string, Uint8Array>();
    const {transport, putKeys} = createMemoryFeedStateTransport(objects);
    const dir = makeTempDir('wg-fs-');
    const stateFile = join(dir, 'feed-state.json');
    const stateJson = '{"specVersion":"0.1","feeds":{"bart":{}}}\n';
    writeFileSync(stateFile, stateJson, 'utf-8');

    expect(
      await uploadFeedStateToR2(stateFile, {
        remote: true,
        requireS3: true,
        s3: transport,
      }),
    ).toBe('s3');
    expect(putKeys).toEqual([FEED_STATE_R2_KEY]);
    expect(await fetchFeedStateFromR2({s3: transport})).toBe(stateJson);

    await expect(
      uploadFeedStateToR2(stateFile, {remote: true, requireS3: true, env: {}}),
    ).rejects.toThrow(/--require-s3 specified but missing R2 S3/);
    await expect(
      uploadFeedStateToR2(stateFile, {remote: false, requireS3: true, env: {}}),
    ).rejects.toThrow(/--require-s3 requires --remote/);
    await expect(
      fetchFeedStateFromR2({requireS3: true, env: {}}),
    ).rejects.toThrow(/--require-s3 specified but missing R2 S3/);
    await expect(
      uploadFeedStateToR2(join(dir, 'missing.json'), {
        remote: true,
        s3: transport,
      }),
    ).rejects.toThrow(/Feed state file not found/);

    const fallbackCalls: string[][] = [];
    expect(
      await uploadFeedStateToR2(stateFile, {
        remote: true,
        env: {},
        exec: async (_file, args) => {
          fallbackCalls.push([...args]);
          return {stdout: ''};
        },
      }),
    ).toBe('wrangler');
    expect(fallbackCalls[0]).toContain(
      `${R2_BUCKET_NAME}/${FEED_STATE_R2_KEY}`,
    );

    expect(
      await fetchFeedStateFromR2({
        env: {},
        exec: async () => {
          throw new Error('The specified key does not exist.');
        },
      }),
    ).toBeNull();
  });
});
