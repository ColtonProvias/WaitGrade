import {createHash} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {R2_BUCKET_NAME, sha256Hex} from '../scripts/lib/cli-utils.js';
import {FEED_STATE_R2_KEY} from '../scripts/publish-r2-feed-state.js';
import {
  createR2S3Transport,
  getObjectBytesS3,
  getObjectTextS3,
  putObjectJsonS3,
  type R2S3Transport,
  type S3CommandClient,
} from '../scripts/publish-r2-s3.js';
import {pullSnapshotsFromSource} from '../scripts/pull-data.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, {recursive: true, force: true});
    }
  }
});

function makeTempDir(prefix = 'wg-r2-pull-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildInMemoryObjects(): Map<string, Uint8Array> {
  const indexBuf = Buffer.from('{"specVersion":"0.1","stations":[]}', 'utf-8');
  const binBuf = Uint8Array.from([0x00, 0xff, 0x80, 0x7f, 0x10, 0x20, 0xfe]);
  const manifest = {
    specVersion: '0.1',
    totalFiles: 2,
    totalBytes: indexBuf.length + binBuf.length,
    files: {
      'index.json': {bytes: indexBuf.length, sha256: sha256Hex(indexBuf)},
      'feeds/demo.schedule.capnp.bin': {
        bytes: binBuf.length,
        sha256: sha256Hex(binBuf),
      },
    },
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf-8');
  return new Map<string, Uint8Array>([
    ['v1/manifest.json', new Uint8Array(manifestBuf)],
    ['v1/index.json', new Uint8Array(indexBuf)],
    ['v1/feeds/demo.schedule.capnp.bin', binBuf],
  ]);
}

function createPullFakeTransport(objects: Map<string, Uint8Array>): {
  transport: R2S3Transport;
  getKeys: string[];
} {
  const getKeys: string[] = [];
  const transport: R2S3Transport = {
    client: {} as R2S3Transport['client'],
    putFile: async () => {},
    putBytes: async () => {},
    deleteKeys: async () => {},
    getBytes: async (_bucket, key) => {
      getKeys.push(key);
      return objects.get(key) ?? null;
    },
    getText: async (_bucket, key) => {
      getKeys.push(key);
      const buf = objects.get(key);
      return buf ? Buffer.from(buf).toString('utf-8') : null;
    },
    getJson: async <T>(_bucket: string, key: string) => {
      const buf = objects.get(key);
      return buf ? (JSON.parse(Buffer.from(buf).toString('utf-8')) as T) : null;
    },
    destroy: () => {},
  };
  return {transport, getKeys};
}

describe('publish-r2-s3 get/put helpers', () => {
  it('fetches binary bytes via transformToByteArray, retries 503, and returns null on 404', async () => {
    const raw = Uint8Array.from([0x00, 0xde, 0xad, 0xbe, 0xef, 0xff]);
    let calls = 0;
    const client: S3CommandClient = {
      send: async () => {
        calls++;
        if (calls === 1) {
          const err = new Error('busy') as Error & {
            $metadata: {httpStatusCode: number};
          };
          err.$metadata = {httpStatusCode: 503};
          throw err;
        }
        return {Body: {transformToByteArray: async () => raw}};
      },
    };
    const bytes = await getObjectBytesS3(client, R2_BUCKET_NAME, 'v1/a.bin', {
      maxAttempts: 3,
      baseDelayMs: 0,
      sleep: async () => {},
    });
    expect(calls).toBe(2);
    expect(bytes).toEqual(raw);

    let missingCalls = 0;
    const missingClient: S3CommandClient = {
      send: async () => {
        missingCalls++;
        const err = new Error('missing') as Error & {
          $metadata: {httpStatusCode: number};
        };
        err.$metadata = {httpStatusCode: 404};
        throw err;
      },
    };
    expect(
      await getObjectTextS3(missingClient, R2_BUCKET_NAME, 'v1/missing.json', {
        maxAttempts: 3,
        baseDelayMs: 0,
        sleep: async () => {},
      }),
    ).toBeNull();
    expect(missingCalls).toBe(1);
  });

  it('fails fast on 403 AccessDenied in getObjectBytesS3 without retrying', async () => {
    let calls = 0;
    const client: S3CommandClient = {
      send: async () => {
        calls++;
        const err = new Error('AccessDenied') as Error & {
          $metadata: {httpStatusCode: number};
        };
        err.$metadata = {httpStatusCode: 403};
        throw err;
      },
    };
    await expect(
      getObjectBytesS3(client, R2_BUCKET_NAME, 'v1/secret.json', {
        maxAttempts: 3,
        baseDelayMs: 0,
        sleep: async () => {},
      }),
    ).rejects.toThrow('AccessDenied');
    expect(calls).toBe(1);
  });

  it('uploads JSON via putObjectJsonS3 with sha256 metadata and MD5 ETag check', async () => {
    const payload = {specVersion: '0.1', feeds: {bart: {etag: '"abc"'}}};
    const expectedBody = Buffer.from(
      `${JSON.stringify(payload, null, 2)}\n`,
      'utf-8',
    );
    const md5 = createHash('md5').update(expectedBody).digest('hex');
    let contentType = '';
    const client: S3CommandClient = {
      send: async (cmd) => {
        const input = (cmd as {input: {ContentType?: string}}).input;
        contentType = input.ContentType ?? '';
        return {ETag: `"${md5}"`};
      },
    };
    const res = await putObjectJsonS3(
      client,
      R2_BUCKET_NAME,
      FEED_STATE_R2_KEY,
      payload,
    );
    expect(contentType).toBe('application/json');
    expect(res.md5).toBe(md5);
    expect(res.sha256).toBe(sha256Hex(expectedBody));
  });

  it('configures keep-alive HTTPS agent on createR2S3Transport and destroys cleanly', () => {
    const s3 = createR2S3Transport(
      {
        accountId: 'acct1',
        accessKeyId: 'key1',
        secretAccessKey: 'sec1',
        endpoint: 'https://acct1.r2.cloudflarestorage.com',
      },
      {maxSockets: 48, requestTimeoutMs: 15_000},
    );
    expect(typeof s3.getBytes).toBe('function');
    expect(typeof s3.getText).toBe('function');
    expect(typeof s3.putBytes).toBe('function');
    expect(() => s3.destroy()).not.toThrow();
  });
});

describe('pull-data R2 S3 transport & Wrangler fallback', () => {
  it('pulls verified JSON and binary snapshots over S3 and prunes stale files', async () => {
    const outDir = join(makeTempDir(), 'v1');
    mkdirSync(join(outDir, 'stations'), {recursive: true});
    writeFileSync(join(outDir, 'stations', 'stale.json'), '{}');
    const objects = buildInMemoryObjects();
    const {transport, getKeys} = createPullFakeTransport(objects);

    const res = await pullSnapshotsFromSource({
      mode: 'r2',
      outDir,
      s3Transport: transport,
    });
    expect(res.transport).toBe('s3');
    expect(res.totalFiles).toBe(2);
    expect(res.downloaded).toBe(2);
    expect(res.pruned).toBe(1);
    expect(existsSync(join(outDir, 'stations', 'stale.json'))).toBe(false);
    expect(getKeys).toContain('v1/manifest.json');
    expect(getKeys).toContain('v1/feeds/demo.schedule.capnp.bin');
    expect(
      new Uint8Array(
        readFileSync(join(outDir, 'feeds', 'demo.schedule.capnp.bin')),
      ),
    ).toEqual(objects.get('v1/feeds/demo.schedule.capnp.bin'));
  });

  it('fails fast on --require-s3 when S3 credentials are missing or mode is not r2', async () => {
    const outDir = join(makeTempDir(), 'v1');
    await expect(
      pullSnapshotsFromSource({
        mode: 'r2',
        outDir,
        requireS3: true,
        env: {CLOUDFLARE_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: '   '},
      }),
    ).rejects.toThrow(/--require-s3 specified but missing R2 S3/);
    expect(existsSync(outDir)).toBe(false);

    await expect(
      pullSnapshotsFromSource({
        mode: 'http',
        outDir,
        requireS3: true,
        env: {},
      }),
    ).rejects.toThrow(/--require-s3 requires --r2/);
  });

  it('falls back cleanly to Wrangler CLI when S3 creds are absent and requireS3 is false', async () => {
    const outDir = join(makeTempDir(), 'v1');
    const objects = buildInMemoryObjects();
    const wranglerCalls: string[] = [];
    const res = await pullSnapshotsFromSource({
      mode: 'r2',
      outDir,
      env: {},
      retryDelayMs: 0,
      wranglerExec: async (_file, args) => {
        const target = args[4] ?? '';
        wranglerCalls.push(target);
        const key = target.replace(`${R2_BUCKET_NAME}/`, '');
        const buf = objects.get(key);
        if (!buf) {
          throw new Error(`NoSuchKey: ${key}`);
        }
        return {stdout: Buffer.from(buf)};
      },
    });
    expect(res.transport).toBe('wrangler');
    expect(res.downloaded).toBe(2);
    expect(wranglerCalls).toContain(`${R2_BUCKET_NAME}/v1/manifest.json`);
  });
});
