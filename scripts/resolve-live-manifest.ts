/**
 * Resolves the live snapshot manifest URL and SHA-256 digest for CI caching.
 * Checks https://waitgrade.org first, falls back to the configured workers.dev
 * origin, and emits `seed` when neither endpoint serves a valid manifest.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Production primary data base URL. */
export const PRIMARY_DATA_URL = 'https://waitgrade.org/data/v1';

/** Default workers.dev origin when WORKERS_DEV_URL is unset. */
export const DEFAULT_WORKERS_DEV_URL =
  'https://waitgrade-web.cj-77a.workers.dev';

/** Resolved manifest metadata passed to downstream CI steps. */
export interface ResolvedLiveManifest {
  readonly sha: string;
  readonly dataUrl: string;
}

/** Injectable options for {@link resolveLiveManifest}. */
export interface ResolveLiveManifestOptions {
  readonly primaryDataUrl?: string;
  readonly workersDevUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Returns true when `bytes` contain JSON with a non-null `files` object. */
export function isValidManifestBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) {
    return false;
  }
  try {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) {
      return false;
    }
    const files = (parsed as Record<string, unknown>).files;
    return typeof files === 'object' && files !== null;
  } catch {
    return false;
  }
}

async function fetchManifestBytes(
  manifestUrl: string,
  fetchImpl: typeof fetch,
): Promise<Uint8Array | undefined> {
  try {
    const response = await fetchImpl(manifestUrl);
    if (!response.ok) {
      return undefined;
    }
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    return isValidManifestBytes(bytes) ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fetches the live snapshot manifest and computes its SHA-256 hex digest.
 * Falls back to `seed` with the workers.dev data URL if unavailable.
 */
export async function resolveLiveManifest(
  opts: ResolveLiveManifestOptions = {},
): Promise<ResolvedLiveManifest> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const primaryDataUrl = stripTrailingSlash(
    opts.primaryDataUrl ?? PRIMARY_DATA_URL,
  );
  const workersDevBase = stripTrailingSlash(
    opts.workersDevUrl ?? DEFAULT_WORKERS_DEV_URL,
  );
  const fallbackDataUrl = `${workersDevBase}/data/v1`;

  const primaryBytes = await fetchManifestBytes(
    `${primaryDataUrl}/manifest.json`,
    fetchImpl,
  );
  if (primaryBytes !== undefined) {
    const sha = crypto.createHash('sha256').update(primaryBytes).digest('hex');
    return {sha, dataUrl: primaryDataUrl};
  }

  const fallbackBytes = await fetchManifestBytes(
    `${fallbackDataUrl}/manifest.json`,
    fetchImpl,
  );
  if (fallbackBytes !== undefined) {
    const sha = crypto.createHash('sha256').update(fallbackBytes).digest('hex');
    return {sha, dataUrl: fallbackDataUrl};
  }

  return {sha: 'seed', dataUrl: fallbackDataUrl};
}

function writeGithubOutput(result: ResolvedLiveManifest): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath !== undefined && outputPath.length > 0) {
    fs.appendFileSync(
      outputPath,
      `sha=${result.sha}\ndata_url=${result.dataUrl}\n`,
    );
  }
}

async function main(): Promise<void> {
  const workersDevUrl =
    process.env.WORKERS_DEV_URL !== undefined &&
    process.env.WORKERS_DEV_URL.length > 0
      ? process.env.WORKERS_DEV_URL
      : DEFAULT_WORKERS_DEV_URL;
  const result = await resolveLiveManifest({workersDevUrl});
  writeGithubOutput(result);
  console.log(
    `Resolved live manifest: sha=${result.sha} data_url=${result.dataUrl}`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  await main();
}
