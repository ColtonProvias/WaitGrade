import type {FeedAuthConfig} from '../src/core/config-types.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../src/core/constants.js';

/** Persisted conditional-HTTP and zip-checksum state for a single GTFS feed. */
export interface FeedStateEntry {
  etag?: string;
  lastModified?: string;
  zipSha256: string;
  configSha256?: string;
  bytes: number;
  checkedAt: string;
  updatedAt: string;
  compiledAt?: string;
  status?: 'ok' | 'error';
  consecutiveFailures?: number;
  quarantined?: boolean;
  quarantineReason?: string;
}

/** Root structure persisted at `v1/feed-state.json` and `.cache/feeds/feed-state.json`. */
export interface FeedStateFile {
  specVersion: '0.4' | '0.3' | '0.2' | '0.1';
  configSha256?: string;
  compilerSha256?: string;
  regionConfigSha256?: Record<string, string>;
  gitSha?: string;
  feeds: Record<string, FeedStateEntry>;
}

/** Action returned by {@link decideFeedRefreshAction} for a feed refresh check. */
export type FeedRefreshDecision =
  'unchanged-304' | 'unchanged-hash' | 'compile';

/** Inputs evaluated to determine whether a GTFS feed requires recompilation. */
export interface FeedRefreshDecisionInput {
  status: number;
  prevEntry?: FeedStateEntry;
  newZipSha256?: string;
  configSha256?: string;
  isDateStale?: boolean;
  hasExistingShard: boolean;
}

/**
 * Builds outbound HTTP headers for GTFS zip downloads.
 * Includes `If-None-Match` / `If-Modified-Since` validators only when `hasExistingArtifact`
 * is true so missing shards always trigger a full download and compile.
 */
export function buildConditionalHeaders(
  prev: FeedStateEntry | undefined,
  hasExistingArtifact: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': `WaitGrade-GTFS-Refresh/${SPEC_VERSION} (+${SITE_ORIGIN})`,
  };
  if (hasExistingArtifact && prev) {
    if (prev.etag) {
      headers['If-None-Match'] = prev.etag;
    }
    if (prev.lastModified) {
      headers['If-Modified-Since'] = prev.lastModified;
    }
  }
  return headers;
}

/** Result of attaching optional feed authentication credentials to an outbound request. */
export interface AppliedFeedAuth {
  url: string;
  headers: Record<string, string>;
  /** Populated with the required environment variable name when `auth` is configured but unset. */
  missingEnvVar?: string;
}

/**
 * Attaches agency API credentials (query param or HTTP header) to a feed download request.
 * Never mutates the input `headers` object; returns `missingEnvVar` if the secret is unset.
 */
export function applyFeedAuth(
  url: string,
  headers: Record<string, string>,
  auth?: FeedAuthConfig,
  env: NodeJS.ProcessEnv = process.env,
): AppliedFeedAuth {
  const nextHeaders: Record<string, string> = {...headers};
  if (!auth) {
    return {url, headers: nextHeaders};
  }
  const secret = env[auth.envVar]?.trim();
  if (!secret) {
    return {url, headers: nextHeaders, missingEnvVar: auth.envVar};
  }
  const value = auth.prefix ? `${auth.prefix}${secret}` : secret;
  if (auth.queryParam) {
    const parsed = new URL(url);
    parsed.searchParams.set(auth.queryParam, value);
    return {url: parsed.toString(), headers: nextHeaders};
  }
  const headerName = auth.header ?? 'Authorization';
  nextHeaders[headerName] = value;
  return {url, headers: nextHeaders};
}

/**
 * Decides whether a feed must recompile or can reuse its existing shard based on
 * shard presence, rolling date staleness, CUE config digest changes, HTTP 304 status,
 * and downloaded archive SHA-256 equality.
 */
export function decideFeedRefreshAction(
  input: FeedRefreshDecisionInput,
): FeedRefreshDecision {
  if (!input.hasExistingShard) {
    return 'compile';
  }
  if (input.isDateStale) {
    return 'compile';
  }
  if (
    input.configSha256 &&
    input.prevEntry?.configSha256 !== input.configSha256
  ) {
    return 'compile';
  }
  if (input.status === 304) {
    return 'unchanged-304';
  }
  if (
    input.prevEntry &&
    input.newZipSha256 &&
    input.prevEntry.zipSha256 === input.newZipSha256
  ) {
    return 'unchanged-hash';
  }
  return 'compile';
}

/**
 * Parses a persisted JSON `FeedStateFile`, safely degrading to an empty state on missing
 * `feeds` map or unrecognized spec versions.
 */
export function parseFeedStateJson(raw: string): FeedStateFile {
  const parsed = JSON.parse(raw) as Partial<FeedStateFile>;
  if (!parsed || typeof parsed.feeds !== 'object' || parsed.feeds === null) {
    return {specVersion: SPEC_VERSION, feeds: {}};
  }
  const specVersion =
    parsed.specVersion === '0.1' ||
    parsed.specVersion === '0.2' ||
    parsed.specVersion === '0.3' ||
    parsed.specVersion === '0.4'
      ? parsed.specVersion
      : SPEC_VERSION;
  const regionConfigSha256: Record<string, string> = {};
  if (
    parsed.regionConfigSha256 &&
    typeof parsed.regionConfigSha256 === 'object' &&
    !Array.isArray(parsed.regionConfigSha256)
  ) {
    for (const key of Object.keys(parsed.regionConfigSha256).sort()) {
      const value = parsed.regionConfigSha256[key];
      if (typeof value === 'string' && value) {
        regionConfigSha256[key] = value;
      }
    }
  }
  return {
    specVersion,
    ...(typeof parsed.configSha256 === 'string' && parsed.configSha256
      ? {configSha256: parsed.configSha256}
      : {}),
    ...(typeof parsed.compilerSha256 === 'string' && parsed.compilerSha256
      ? {compilerSha256: parsed.compilerSha256}
      : {}),
    ...(Object.keys(regionConfigSha256).length > 0 ? {regionConfigSha256} : {}),
    ...(typeof parsed.gitSha === 'string' && parsed.gitSha
      ? {gitSha: parsed.gitSha}
      : {}),
    feeds: parsed.feeds,
  };
}

/**
 * Serializes a `FeedStateFile` deterministically with lexicographically sorted feed keys
 * and trailing newline, stamping the active `SPEC_VERSION`.
 */
export function serializeFeedStateJson(state: FeedStateFile): string {
  const sortedFeeds: Record<string, FeedStateEntry> = {};
  for (const key of Object.keys(state.feeds).sort()) {
    sortedFeeds[key] = state.feeds[key];
  }
  const sortedRegions: Record<string, string> = {};
  if (state.regionConfigSha256) {
    for (const key of Object.keys(state.regionConfigSha256).sort()) {
      const value = state.regionConfigSha256[key];
      if (value) {
        sortedRegions[key] = value;
      }
    }
  }
  const canonical: FeedStateFile = {
    specVersion: SPEC_VERSION,
    ...(state.configSha256 ? {configSha256: state.configSha256} : {}),
    ...(state.compilerSha256 ? {compilerSha256: state.compilerSha256} : {}),
    ...(Object.keys(sortedRegions).length > 0
      ? {regionConfigSha256: sortedRegions}
      : {}),
    ...(state.gitSha ? {gitSha: state.gitSha} : {}),
    feeds: sortedFeeds,
  };
  return `${JSON.stringify(canonical, null, 2)}\n`;
}
