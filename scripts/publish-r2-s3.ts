import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Agent as HttpsAgent} from 'node:https';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {sha256Hex} from './lib/cli-utils.js';
import {
  DEFAULT_R2_MAX_ATTEMPTS,
  DEFAULT_R2_RETRY_DELAY_MS,
  R2EtagMismatchError,
  extractR2ErrorText,
  getR2HttpStatus,
  isTransientR2Error,
  summarizeR2Error,
  withR2Retry,
  type RetryR2Options,
} from './publish-r2-retry.js';

export {
  DEFAULT_R2_MAX_ATTEMPTS,
  DEFAULT_R2_RETRY_DELAY_MS,
  R2EtagMismatchError,
  extractR2ErrorText,
  isTransientR2Error,
  summarizeR2Error,
  withR2Retry,
  type RetryR2Options,
};

/** Default bounded concurrency for S3 batch uploads to Cloudflare R2. */
export const DEFAULT_S3_CONCURRENCY = 16;

/** Default bounded concurrency for keep-alive S3 downloads from Cloudflare R2. */
export const DEFAULT_S3_PULL_CONCURRENCY = 48;

/** Maximum number of keys accepted per S3 `DeleteObjectsCommand` request. */
export const MAX_S3_DELETE_BATCH = 1000;

/** Resolved Cloudflare R2 S3-compatible endpoint and credentials. */
export interface R2S3Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
}

/** Result of inspecting environment variables for R2 S3 credentials. */
export interface R2S3EnvResolution {
  config: R2S3Config | null;
  missing: string[];
}

/** HTTP connection-pool and timeout tuning for {@link createR2S3Transport}. */
export interface R2S3ClientOptions {
  /** Maximum concurrent keep-alive HTTPS sockets (default `64`). */
  maxSockets?: number;
  /** Per-request HTTP timeout in milliseconds (default `30000`). */
  requestTimeoutMs?: number;
  /** TCP/TLS connect timeout in milliseconds (default `10000`). */
  connectionTimeoutMs?: number;
}

/** Minimal S3 client interface used by batch R2 upload/delete/get helpers. */
export interface S3CommandClient {
  send(command: unknown): Promise<unknown>;
}

type R2KeyGetFn<T> = (
  bucket: string,
  key: string,
  opts?: RetryR2Options,
) => Promise<T>;

/** Transport wrapper returned by {@link createR2S3Transport}. */
export interface R2S3Transport {
  client: S3Client;
  putFile: (
    bucket: string,
    key: string,
    absPath: string,
    contentType: string,
    opts?: RetryR2Options,
  ) => Promise<void>;
  putBytes: (
    bucket: string,
    key: string,
    body: Uint8Array,
    contentType: string,
    opts?: RetryR2Options,
  ) => Promise<void>;
  deleteKeys: (
    bucket: string,
    keys: readonly string[],
    opts?: RetryR2Options,
  ) => Promise<void>;
  getBytes: R2KeyGetFn<Uint8Array | null>;
  getText: R2KeyGetFn<string | null>;
  getJson: <T>(
    bucket: string,
    key: string,
    opts?: RetryR2Options,
  ) => Promise<T | null>;
  destroy: () => void;
}

/** Resolves Cloudflare R2 S3 credentials and endpoint from process environment. */
export function resolveR2S3Config(
  env: Record<string, string | undefined>,
): R2S3EnvResolution {
  const required = [
    'CLOUDFLARE_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
  ] as const;
  const missing = required.filter((k) => !env[k]?.trim());
  if (missing.length > 0) {
    return {config: null, missing};
  }
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  return {
    config: {
      accountId,
      accessKeyId: env.R2_ACCESS_KEY_ID?.trim() ?? '',
      secretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim() ?? '',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    },
    missing: [],
  };
}

/** Uploads one object to R2 via S3, attaching SHA-256 metadata and verifying MD5 ETag. */
export async function putObjectS3(
  client: S3CommandClient,
  bucket: string,
  key: string,
  body: Uint8Array,
  contentType: string,
  opts: RetryR2Options = {},
): Promise<{etag: string; sha256: string; md5: string}> {
  const md5 = createHash('md5').update(body).digest('hex');
  const sha256 = sha256Hex(body);
  return withR2Retry(async () => {
    const res = (await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: {sha256},
      }),
    )) as {ETag?: string};
    const actualEtag = (res?.ETag ?? '').replace(/^"+|"+$/g, '').toLowerCase();
    if (!actualEtag || actualEtag !== md5) {
      throw new R2EtagMismatchError(key, md5, actualEtag || '<missing>');
    }
    return {etag: actualEtag, sha256, md5};
  }, opts);
}

/** Uploads one JSON value to R2 via S3 with SHA-256 metadata and MD5 ETag verification. */
export async function putObjectJsonS3(
  client: S3CommandClient,
  bucket: string,
  key: string,
  value: unknown,
  opts: RetryR2Options = {},
): Promise<{etag: string; sha256: string; md5: string}> {
  const body = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf-8');
  return putObjectS3(client, bucket, key, body, 'application/json', opts);
}

/** Deletes keys from R2 in batches of up to 1000 objects per S3 `DeleteObjectsCommand`. */
export async function deleteObjectsBatchS3(
  client: S3CommandClient,
  bucket: string,
  keys: readonly string[],
  opts: RetryR2Options = {},
): Promise<void> {
  for (let i = 0; i < keys.length; i += MAX_S3_DELETE_BATCH) {
    const chunk = keys.slice(i, i + MAX_S3_DELETE_BATCH);
    await withR2Retry(async () => {
      const res = (await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {Objects: chunk.map((Key) => ({Key})), Quiet: true},
        }),
      )) as {Errors?: Array<{Key?: string; Code?: string; Message?: string}>};
      if (res?.Errors && res.Errors.length > 0) {
        const first = res.Errors[0];
        const err = new Error(
          `R2 batch delete failed for ${res.Errors.length} key(s), first=${first.Key}: ${first.Code ?? ''} ${first.Message ?? ''}`.trim(),
        ) as Error & {code?: string};
        err.code = first.Code;
        throw err;
      }
    }, opts);
  }
}

function isNotFoundS3Error(err: unknown): boolean {
  const rec =
    err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  return Boolean(
    rec &&
    (getR2HttpStatus(rec) === 404 ||
      rec.name === 'NoSuchKey' ||
      rec.Code === 'NoSuchKey'),
  );
}

/** Fetches raw object bytes from R2 via S3 with transient retries, returning `null` on `NoSuchKey`/404. */
export async function getObjectBytesS3(
  client: S3CommandClient,
  bucket: string,
  key: string,
  opts: RetryR2Options = {},
): Promise<Uint8Array | null> {
  return withR2Retry(async () => {
    try {
      const res = (await client.send(
        new GetObjectCommand({Bucket: bucket, Key: key}),
      )) as {
        Body?: {
          transformToByteArray?: () => Promise<Uint8Array>;
          transformToString?: () => Promise<string>;
        };
      };
      if (res?.Body?.transformToByteArray) {
        return new Uint8Array(await res.Body.transformToByteArray());
      }
      if (res?.Body?.transformToString) {
        return new Uint8Array(
          Buffer.from(await res.Body.transformToString(), 'utf-8'),
        );
      }
      return null;
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return null;
      }
      throw err;
    }
  }, opts);
}

/** Fetches a UTF-8 text object from R2 via S3 with transient retries, returning `null` on `NoSuchKey`/404. */
export async function getObjectTextS3(
  client: S3CommandClient,
  bucket: string,
  key: string,
  opts: RetryR2Options = {},
): Promise<string | null> {
  const bytes = await getObjectBytesS3(client, bucket, key, opts);
  return bytes === null ? null : Buffer.from(bytes).toString('utf-8');
}

/** Fetches and parses a JSON object from R2 via S3, returning `null` on `NoSuchKey`/404. */
export async function getObjectJsonS3<T>(
  client: S3CommandClient,
  bucket: string,
  key: string,
  opts: RetryR2Options = {},
): Promise<T | null> {
  const text = await getObjectTextS3(client, bucket, key, opts);
  return text === null ? null : (JSON.parse(text) as T);
}

/** Creates an S3-compatible Cloudflare R2 transport with keep-alive HTTPS and R2-safe checksum settings. */
export function createR2S3Transport(
  config: R2S3Config,
  clientOpts: R2S3ClientOptions = {},
): R2S3Transport {
  const httpsAgent = new HttpsAgent({
    keepAlive: true,
    maxSockets: clientOpts.maxSockets ?? 64,
  });
  const client = new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: {
      httpsAgent,
      requestTimeout: clientOpts.requestTimeoutMs ?? 30_000,
      connectionTimeout: clientOpts.connectionTimeoutMs ?? 10_000,
    },
  });
  return {
    client,
    putFile: async (bucket, key, absPath, contentType, opts) => {
      await putObjectS3(
        client,
        bucket,
        key,
        readFileSync(absPath),
        contentType,
        opts,
      );
    },
    putBytes: async (bucket, key, body, contentType, opts) => {
      await putObjectS3(client, bucket, key, body, contentType, opts);
    },
    deleteKeys: (bucket, keys, opts) =>
      deleteObjectsBatchS3(client, bucket, keys, opts),
    getBytes: (bucket, key, opts) =>
      getObjectBytesS3(client, bucket, key, opts),
    getText: (bucket, key, opts) => getObjectTextS3(client, bucket, key, opts),
    getJson: <T>(bucket: string, key: string, opts?: RetryR2Options) =>
      getObjectJsonS3<T>(client, bucket, key, opts),
    destroy: () => {
      client.destroy();
      httpsAgent.destroy();
    },
  };
}
