import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  deleteObjectsBatchS3,
  getObjectJsonS3,
  isTransientR2Error,
  putObjectS3,
  R2EtagMismatchError,
  resolveR2S3Config,
  type S3CommandClient,
} from '../scripts/publish-r2-s3.js';
import {
  executePublishPhases,
  MAX_META_JSON_BYTES,
  META_JSON_REL_PATH,
  REGISTRY_BIN_REL_PATH,
  stampSnapshotMeta,
} from '../scripts/publish-r2-registry.js';
import {sha256Hex} from '../scripts/lib/cli-utils.js';
import type {ManifestEntry} from '../scripts/r2-diff.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, {recursive: true, force: true});
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wg-r2-s3-'));
  tempDirs.push(dir);
  return dir;
}

describe('publish-r2-s3', () => {
  it('resolves R2 S3 config from env or reports missing variables', () => {
    expect(resolveR2S3Config({})).toEqual({
      config: null,
      missing: [
        'CLOUDFLARE_ACCOUNT_ID',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
      ],
    });
    expect(
      resolveR2S3Config({
        CLOUDFLARE_ACCOUNT_ID: 'acct123',
        R2_ACCESS_KEY_ID: 'key123',
        R2_SECRET_ACCESS_KEY: 'sec123',
      }),
    ).toEqual({
      config: {
        accountId: 'acct123',
        accessKeyId: 'key123',
        secretAccessKey: 'sec123',
        endpoint: 'https://acct123.r2.cloudflarestorage.com',
      },
      missing: [],
    });
  });

  it('classifies AWS SDK metadata status codes and R2 error names accurately', () => {
    expect(isTransientR2Error({$metadata: {httpStatusCode: 503}})).toBe(true);
    expect(isTransientR2Error({$metadata: {httpStatusCode: 429}})).toBe(true);
    expect(isTransientR2Error({$metadata: {httpStatusCode: 408}})).toBe(true);
    expect(isTransientR2Error({name: 'SlowDown'})).toBe(true);
    expect(isTransientR2Error({name: 'RequestTimeout'})).toBe(true);
    expect(isTransientR2Error({name: 'InternalError'})).toBe(true);
    expect(isTransientR2Error({name: 'ServiceUnavailable'})).toBe(true);
    expect(
      isTransientR2Error(new R2EtagMismatchError('v1/a', 'aaa', 'bbb')),
    ).toBe(true);

    expect(isTransientR2Error({$metadata: {httpStatusCode: 403}})).toBe(false);
    expect(isTransientR2Error({$metadata: {httpStatusCode: 401}})).toBe(false);
    expect(isTransientR2Error({$metadata: {httpStatusCode: 400}})).toBe(false);
    expect(isTransientR2Error({$metadata: {httpStatusCode: 404}})).toBe(false);
    expect(isTransientR2Error({name: 'AccessDenied'})).toBe(false);
    expect(isTransientR2Error({name: 'InvalidAccessKeyId'})).toBe(false);
    expect(isTransientR2Error({name: 'SignatureDoesNotMatch'})).toBe(false);
  });

  it('uploads objects with sha256 metadata and retries on ETag mismatch', async () => {
    const body = Buffer.from('{"ok":true}');
    const md5 = createHash('md5').update(body).digest('hex');
    const sha256 = sha256Hex(body);
    let calls = 0;
    let capturedMeta: Record<string, string> | undefined;
    const client: S3CommandClient = {
      send: async (cmd) => {
        calls++;
        const input = (cmd as {input: {Metadata?: Record<string, string>}})
          .input;
        capturedMeta = input.Metadata;
        return {ETag: calls === 1 ? '"deadbeef"' : `"${md5}"`};
      },
    };
    const res = await putObjectS3(
      client,
      'waitgrade-snapshots',
      'v1/test.json',
      body,
      'application/json',
      {maxAttempts: 3, baseDelayMs: 0, sleep: async () => {}},
    );
    expect(calls).toBe(2);
    expect(capturedMeta).toEqual({sha256});
    expect(res).toEqual({etag: md5, sha256, md5});
  });

  it('fails fast on permanent 403 without retrying putObjectS3', async () => {
    let calls = 0;
    const client: S3CommandClient = {
      send: async () => {
        calls++;
        const err = new Error('Forbidden') as Error & {
          $metadata: {httpStatusCode: number};
        };
        err.$metadata = {httpStatusCode: 403};
        throw err;
      },
    };
    await expect(
      putObjectS3(
        client,
        'waitgrade-snapshots',
        'v1/a.json',
        Buffer.from('x'),
        'application/json',
        {maxAttempts: 3, baseDelayMs: 0, sleep: async () => {}},
      ),
    ).rejects.toThrow('Forbidden');
    expect(calls).toBe(1);
  });

  it('chunks DeleteObjectsCommand requests at 1000 keys and surfaces Errors', async () => {
    const keys = Array.from({length: 1250}, (_, i) => `v1/old/${i}.json`);
    const batches: number[] = [];
    const client: S3CommandClient = {
      send: async (cmd) => {
        const input = (cmd as {input: {Delete: {Objects: unknown[]}}}).input;
        batches.push(input.Delete.Objects.length);
        return {};
      },
    };
    await deleteObjectsBatchS3(client, 'waitgrade-snapshots', keys, {
      baseDelayMs: 0,
      sleep: async () => {},
    });
    expect(batches).toEqual([1000, 250]);

    let retryCalls = 0;
    const errClient: S3CommandClient = {
      send: async () => {
        retryCalls++;
        if (retryCalls === 1) {
          return {Errors: [{Key: 'v1/a', Code: 'InternalError', Message: 'x'}]};
        }
        return {};
      },
    };
    await deleteObjectsBatchS3(errClient, 'waitgrade-snapshots', ['v1/a'], {
      maxAttempts: 2,
      baseDelayMs: 0,
      sleep: async () => {},
    });
    expect(retryCalls).toBe(2);
  });

  it('returns null on NoSuchKey / 404 in getObjectJsonS3 and parses valid JSON', async () => {
    const missingClient: S3CommandClient = {
      send: async () => {
        const err = new Error('not found') as Error & {name: string};
        err.name = 'NoSuchKey';
        throw err;
      },
    };
    expect(
      await getObjectJsonS3(missingClient, 'waitgrade-snapshots', 'v1/m.json'),
    ).toBeNull();

    const okClient: S3CommandClient = {
      send: async () => ({
        Body: {transformToString: async () => '{"files":{}}'},
      }),
    };
    expect(
      await getObjectJsonS3(okClient, 'waitgrade-snapshots', 'v1/m.json'),
    ).toEqual({files: {}});
  });

  it('stamps contentSha256 and zipSha256 into meta.json and enforces < 50 KB cap', () => {
    const dir = makeTempDir();
    const metaPath = join(dir, META_JSON_REL_PATH);
    writeFileSync(
      metaPath,
      JSON.stringify({schemaVersion: 3, idBucketCount: 256}),
    );
    writeFileSync(
      join(dir, 'feed-state.json'),
      JSON.stringify({
        feeds: {
          zeta: {zipSha256: 'bbb'},
          alpha: {zipSha256: 'aaa'},
        },
      }),
    );
    const filesMap: Record<string, ManifestEntry> = {
      'feeds/alpha.schedule.capnp.bin': {bytes: 10, sha256: '111'},
      'ids/00.json': {bytes: 20, sha256: '222'},
      [META_JSON_REL_PATH]: {bytes: 1, sha256: 'old'},
    };
    const res = stampSnapshotMeta(dir, filesMap);
    expect(res.updated).toBe(true);
    const stamped = JSON.parse(readFileSync(metaPath, 'utf-8')) as {
      schemaVersion: number;
      contentSha256: string;
      zipSha256: string;
    };
    expect(stamped.schemaVersion).toBe(3);
    expect(stamped.zipSha256).toBe(sha256Hex('alpha:aaa\nzeta:bbb\n'));
    expect(stamped.contentSha256).toBe(
      sha256Hex(
        JSON.stringify({
          'feeds/alpha.schedule.capnp.bin': {bytes: 10, sha256: '111'},
          'ids/00.json': {bytes: 20, sha256: '222'},
        }),
      ),
    );
    expect(filesMap[META_JSON_REL_PATH].sha256).toBe(
      sha256Hex(readFileSync(metaPath)),
    );

    const bigDir = makeTempDir();
    writeFileSync(
      join(bigDir, META_JSON_REL_PATH),
      JSON.stringify({pad: 'x'.repeat(MAX_META_JSON_BYTES)}),
    );
    expect(() => stampSnapshotMeta(bigDir, {})).toThrow(/byte limit/);
  });

  it('prevents meta.json and manifest.json writes when Phase 1 or Phase 2 fails', async () => {
    const events: string[] = [];
    await expect(
      executePublishPhases({
        filesToUploadRel: [
          'feeds/a.capnp.bin',
          'ids/00.json',
          REGISTRY_BIN_REL_PATH,
        ],
        staleToDelete: ['stations/old.json'],
        uploadFile: async (rel) => {
          events.push(`put:${rel}`);
          if (rel === 'ids/00.json') {
            throw new Error('boom-phase-1');
          }
        },
        uploadMeta: async () => {
          events.push(`put:${META_JSON_REL_PATH}`);
        },
        deleteFile: async () => {},
        uploadManifest: async () => {
          events.push('put:manifest.json');
        },
      }),
    ).rejects.toThrow('boom-phase-1');
    expect(events).not.toContain(`put:${META_JSON_REL_PATH}`);
    expect(events).not.toContain('put:manifest.json');

    const events2: string[] = [];
    await expect(
      executePublishPhases({
        filesToUploadRel: ['ids/00.json', REGISTRY_BIN_REL_PATH],
        staleToDelete: ['stations/old.json'],
        uploadFile: async (rel) => {
          events2.push(`put:${rel}`);
          if (rel === REGISTRY_BIN_REL_PATH) {
            throw new Error('boom-phase-2');
          }
        },
        uploadMeta: async () => {
          events2.push(`put:${META_JSON_REL_PATH}`);
        },
        deleteFile: async () => {},
        deleteFilesBatch: async (rels) => {
          events2.push(`batch-del:${rels.length}`);
        },
        uploadManifest: async () => {
          events2.push('put:manifest.json');
        },
      }),
    ).rejects.toThrow('boom-phase-2');
    expect(events2).not.toContain(`put:${META_JSON_REL_PATH}`);
    expect(events2).not.toContain('put:manifest.json');
    expect(events2.some((e) => e.startsWith('batch-del:'))).toBe(false);
  });

  it('uses deleteFilesBatch in Phase 3 after uploadMeta and before manifest.json', async () => {
    const events: string[] = [];
    await executePublishPhases({
      filesToUploadRel: [
        'ids/00.json',
        REGISTRY_BIN_REL_PATH,
        META_JSON_REL_PATH,
      ],
      staleToDelete: ['stations/old1.json', 'registry-history/keep.capnp.bin'],
      uploadFile: async (rel) => {
        events.push(`put:${rel}`);
      },
      uploadMeta: async () => {
        events.push(`put:${META_JSON_REL_PATH}`);
      },
      deleteFile: async (rel) => {
        events.push(`del:${rel}`);
      },
      deleteFilesBatch: async (rels) => {
        events.push(`batch-del:${rels.join(',')}`);
      },
      uploadManifest: async () => {
        events.push('put:manifest.json');
      },
    });
    expect(events).toEqual([
      'put:ids/00.json',
      `put:${REGISTRY_BIN_REL_PATH}`,
      `put:${META_JSON_REL_PATH}`,
      'batch-del:stations/old1.json',
      'put:manifest.json',
    ]);
  });
});
