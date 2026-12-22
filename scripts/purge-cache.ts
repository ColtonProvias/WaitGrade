import {resolve} from 'node:path';

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
const DEFAULT_ZONE_NAME = 'waitgrade.org';

/** Parsed command-line flags for the cache purge script. */
export interface PurgeArgs {
  /** Print the planned action without sending a purge request. */
  dryRun: boolean;
  /** Exit non-zero instead of skipping when credentials or zone access are absent. */
  strict: boolean;
}

/** Logging sink used by cache purge helpers. */
export interface PurgeLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
}

/** Parameters for resolving a Cloudflare zone ID. */
export interface ResolveZoneIdOptions {
  /** Cloudflare API token sent as a Bearer header. */
  apiToken: string;
  /** Explicit zone ID, if already known from environment configuration. */
  zoneId?: string;
  /** Domain name to query when `zoneId` is omitted. */
  zoneName?: string;
  /** Optional `fetch` implementation for testing. */
  fetchFn?: typeof fetch;
}

/** Parameters for running a Cloudflare edge cache purge. */
export interface PurgeOptions {
  /** Skip network purge calls and report the planned action. */
  dryRun?: boolean;
  /** Throw instead of skipping when credentials or zone permissions are missing. */
  strict?: boolean;
  /** Zone domain name used when falling back to zone lookup. */
  zoneName?: string;
  /** Cloudflare API token (defaults to `CLOUDFLARE_API_TOKEN`). */
  apiToken?: string;
  /** Explicit Cloudflare zone ID (defaults to `CLOUDFLARE_ZONE_ID`). */
  zoneId?: string;
  /** Optional `fetch` implementation for testing. */
  fetchFn?: typeof fetch;
  /** Optional logger override (defaults to `console`). */
  logger?: PurgeLogger;
}

/** Structured outcome returned by `purgeCloudflareCache`. */
export interface PurgeResult {
  status: 'purged' | 'dry-run' | 'skipped';
  zoneId?: string;
  reason?: string;
}

interface CloudflareErrorEntry {
  code?: number;
  message?: string;
}

interface CloudflareZoneRecord {
  id?: string;
  name?: string;
}

interface CloudflareApiResponse<T> {
  success?: boolean;
  errors?: CloudflareErrorEntry[];
  result?: T;
}

function formatCloudflareErrors(errors?: CloudflareErrorEntry[]): string {
  if (!Array.isArray(errors) || errors.length === 0) {
    return 'unknown API error';
  }
  return errors
    .map((entry) => {
      const code = typeof entry.code === 'number' ? `[${entry.code}] ` : '';
      const message =
        typeof entry.message === 'string' && entry.message.trim()
          ? entry.message.trim()
          : 'error';
      return `${code}${message}`;
    })
    .join('; ');
}

async function readApiResponse<T>(
  response: Response,
): Promise<CloudflareApiResponse<T>> {
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as CloudflareApiResponse<T>;
    }
    return {};
  } catch {
    return {};
  }
}

/** Parses supported CLI flags (`--dry-run`, `--strict`) for cache purging. */
export function parsePurgeArgs(argv: readonly string[]): PurgeArgs {
  const args = new Set(argv);
  return {
    dryRun: args.has('--dry-run'),
    strict: args.has('--strict'),
  };
}

/**
 * Resolves the target Cloudflare zone ID from an explicit override or by querying
 * the zones API for `zoneName`. Returns `undefined` when lookup access is denied
 * or no matching zone is returned.
 */
export async function resolveZoneId(
  options: ResolveZoneIdOptions,
): Promise<string | undefined> {
  const explicitZoneId = options.zoneId?.trim();
  if (explicitZoneId) {
    return explicitZoneId;
  }

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const zoneName = options.zoneName?.trim() || DEFAULT_ZONE_NAME;
  const url = `${CLOUDFLARE_API_BASE}/zones?name=${encodeURIComponent(zoneName)}`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${options.apiToken}`,
    },
  });

  if (response.status === 401 || response.status === 403) {
    return undefined;
  }

  const payload = await readApiResponse<CloudflareZoneRecord[]>(response);
  if (!response.ok) {
    const detail = formatCloudflareErrors(payload.errors);
    throw new Error(
      `Cloudflare zone lookup failed (HTTP ${response.status}): ${detail}`,
    );
  }

  if (payload.success !== true || !Array.isArray(payload.result)) {
    return undefined;
  }

  const match = payload.result.find(
    (entry) => typeof entry.id === 'string' && entry.id.trim().length > 0,
  );
  return match?.id?.trim();
}

/**
 * Purges the entire Cloudflare edge cache for the resolved zone.
 * Skips cleanly with a warning when credentials or zone permissions are absent
 * unless `strict` is enabled.
 */
export async function purgeCloudflareCache(
  options: PurgeOptions = {},
): Promise<PurgeResult> {
  const dryRun = options.dryRun ?? false;
  const strict = options.strict ?? false;
  const zoneName = options.zoneName?.trim() || DEFAULT_ZONE_NAME;
  const apiToken = (
    options.apiToken ??
    process.env.CLOUDFLARE_API_TOKEN ??
    ''
  ).trim();
  const configuredZoneId = (
    options.zoneId ??
    process.env.CLOUDFLARE_ZONE_ID ??
    ''
  ).trim();
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const logger = options.logger ?? console;

  if (dryRun) {
    if (configuredZoneId) {
      logger.log(
        `[purge-cache] Dry run: would purge entire cache for zone ${configuredZoneId}.`,
      );
      return {status: 'dry-run', zoneId: configuredZoneId};
    }
    if (!apiToken) {
      logger.log(
        `[purge-cache] Dry run: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN are not set; would skip cache purge for ${zoneName}.`,
      );
      return {status: 'dry-run', reason: 'missing-credentials'};
    }
    logger.log(
      `[purge-cache] Dry run: would look up zone ${zoneName} and purge entire cache.`,
    );
    return {status: 'dry-run', reason: 'zone-lookup-deferred'};
  }

  if (!apiToken) {
    const message =
      '[purge-cache] Skipping cache purge: CLOUDFLARE_API_TOKEN is not configured.';
    if (strict) {
      throw new Error(message);
    }
    logger.warn(message);
    return {status: 'skipped', reason: 'missing-api-token'};
  }

  const zoneId = await resolveZoneId({
    apiToken,
    zoneId: configuredZoneId || undefined,
    zoneName,
    fetchFn: fetchImpl,
  });

  if (!zoneId) {
    const message = `[purge-cache] Skipping cache purge: could not resolve Cloudflare zone ID for ${zoneName} (set CLOUDFLARE_ZONE_ID or grant Zone:Read).`;
    if (strict) {
      throw new Error(message);
    }
    logger.warn(message);
    return {status: 'skipped', reason: 'missing-zone-id'};
  }

  const purgeUrl = `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(zoneId)}/purge_cache`;
  const response = await fetchImpl(purgeUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({purge_everything: true}),
  });

  const payload = await readApiResponse<{id?: string}>(response);
  if (!response.ok) {
    if ((response.status === 401 || response.status === 403) && !strict) {
      const message = `[purge-cache] Skipping cache purge: API token lacks cache purge permission for zone ${zoneId} (HTTP ${response.status}).`;
      logger.warn(message);
      return {status: 'skipped', zoneId, reason: 'insufficient-permissions'};
    }
    const detail = formatCloudflareErrors(payload.errors);
    throw new Error(
      `Cloudflare cache purge failed for zone ${zoneId} (HTTP ${response.status}): ${detail}`,
    );
  }

  if (payload.success !== true) {
    const detail = formatCloudflareErrors(payload.errors);
    throw new Error(
      `Cloudflare cache purge rejected for zone ${zoneId}: ${detail}`,
    );
  }

  logger.log(`[purge-cache] Purged Cloudflare edge cache for zone ${zoneId}.`);
  return {status: 'purged', zoneId};
}

/** CLI entry point for purging the Cloudflare edge cache after deployment. */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  const args = parsePurgeArgs(argv);
  await purgeCloudflareCache({
    dryRun: args.dryRun,
    strict: args.strict,
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  main().catch((err: unknown) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`[purge-cache] Failed: ${detail}`);
    process.exit(1);
  });
}
