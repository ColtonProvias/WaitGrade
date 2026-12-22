import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  LineReportSnapshot,
  SiteIndex,
} from '../core/types.js';
import {isValidSlug} from './edge-http.js';
import {
  ISOLATE_TTL_MS,
  loadEdgeBytes,
  loadEdgeJson,
} from './edge-resource-io.js';

export {ISOLATE_TTL_MS, loadEdgeBytes, loadEdgeJson};
export {
  loadEdgeEntityIndex,
  loadEdgeGeoIndex,
  loadEdgeGeoRegionStops,
  resetEdgeEntityIndexCache,
  resetEdgeGeoCache,
} from './edge-entity-storage.js';

let cachedIndex: {
  value: SiteIndex;
  expiresAt: number;
  loadedAt: number;
} | null = null;
let indexInFlight: Promise<{value: SiteIndex; loadedAt: number} | null> | null =
  null;

let cachedAgencies: {
  value: AgenciesDirectoryData;
  expiresAt: number;
} | null = null;
let agenciesInFlight: Promise<AgenciesDirectoryData | null> | null = null;

let cachedChangelog: {
  value: ChangelogData;
  expiresAt: number;
} | null = null;
let changelogInFlight: Promise<ChangelogData | null> | null = null;

/** Per-feed upstream fetch and byte-size telemetry stored optionally in `v1/feed-state.json`. */
export interface EdgeFeedStateEntry {
  checkedAt?: string;
  updatedAt?: string;
  compiledAt?: string;
  lastModified?: string;
  bytes?: number;
  status?: 'ok' | 'error' | string;
  consecutiveFailures?: number;
}

/** Snapshot feed-state manifest stored optionally at `v1/feed-state.json`. */
export interface EdgeFeedState {
  specVersion: string;
  feeds: Record<string, EdgeFeedStateEntry>;
}

let cachedFeedState: {value: EdgeFeedState; expiresAt: number} | null = null;
let feedStateInFlight: Promise<EdgeFeedState | null> | null = null;

/**
 * Loads and isolate-caches the global `SiteIndex` alongside the timestamp (`loadedAt`)
 * at which it was fetched, deduplicating concurrent cold-start loads.
 */
export async function loadEdgeIndexWithMeta(
  request: Request,
): Promise<{value: SiteIndex; loadedAt: number} | null> {
  const now = Date.now();
  if (cachedIndex && cachedIndex.expiresAt > now) {
    return cachedIndex;
  }
  if (indexInFlight) {
    return indexInFlight;
  }
  indexInFlight = (async () => {
    const idx = await loadEdgeJson<SiteIndex>(request, 'index.json');
    if (idx) {
      const loadedAt = Date.now();
      cachedIndex = {
        value: idx,
        expiresAt: loadedAt + ISOLATE_TTL_MS,
        loadedAt,
      };
      return cachedIndex;
    }
    return null;
  })().finally(() => {
    indexInFlight = null;
  });
  return indexInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the global WaitGrade station and trip directory index.
 */
export async function loadEdgeIndex(
  request: Request,
): Promise<SiteIndex | null> {
  const entry = await loadEdgeIndexWithMeta(request);
  return entry ? entry.value : null;
}

/**
 * Loads and isolate-caches optional upstream fetch timestamps from `v1/feed-state.json`.
 * Returns `null` when absent or malformed.
 */
export async function loadEdgeFeedState(
  request: Request,
): Promise<EdgeFeedState | null> {
  const now = Date.now();
  if (cachedFeedState && cachedFeedState.expiresAt > now) {
    return cachedFeedState.value;
  }
  if (feedStateInFlight) {
    return feedStateInFlight;
  }
  feedStateInFlight = (async () => {
    const state = await loadEdgeJson<EdgeFeedState>(request, 'feed-state.json');
    if (state && typeof state.feeds === 'object' && state.feeds !== null) {
      cachedFeedState = {value: state, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return state;
    }
    return null;
  })().finally(() => {
    feedStateInFlight = null;
  });
  return feedStateInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the derived site-wide agencies manifest
 * from `v1/agencies.json`, returning `null` when absent or malformed.
 */
export async function loadEdgeAgencies(
  request: Request,
): Promise<AgenciesDirectoryData | null> {
  const now = Date.now();
  if (cachedAgencies && cachedAgencies.expiresAt > now) {
    return cachedAgencies.value;
  }
  if (agenciesInFlight) {
    return agenciesInFlight;
  }
  agenciesInFlight = (async () => {
    const dir = await loadEdgeJson<AgenciesDirectoryData>(
      request,
      'agencies.json',
    );
    if (
      dir &&
      Array.isArray(dir.feeds) &&
      Array.isArray(dir.regions) &&
      Array.isArray(dir.curated)
    ) {
      cachedAgencies = {value: dir, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return dir;
    }
    return null;
  })().finally(() => {
    agenciesInFlight = null;
  });
  return agenciesInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the rolling 7-day changelog manifest
 * from `v1/changelog.json`, returning `null` when absent or malformed.
 */
export async function loadEdgeChangelog(
  request: Request,
): Promise<ChangelogData | null> {
  const now = Date.now();
  if (cachedChangelog && cachedChangelog.expiresAt > now) {
    return cachedChangelog.value;
  }
  if (changelogInFlight) {
    return changelogInFlight;
  }
  changelogInFlight = (async () => {
    const data = await loadEdgeJson<ChangelogData>(request, 'changelog.json');
    if (data && data.schemaVersion === 1 && Array.isArray(data.days)) {
      cachedChangelog = {value: data, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return data;
    }
    return null;
  })().finally(() => {
    changelogInFlight = null;
  });
  return changelogInFlight;
}

/**
 * Loads an agency-wide line frequency and equity report card from `v1/agencies/<feedId>.json`,
 * returning `null` when missing, malformed, or requested with an invalid slug.
 */
export async function loadEdgeAgencyReport(
  request: Request,
  feedId: string,
): Promise<AgencyReportSnapshot | null> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const report = await loadEdgeJson<AgencyReportSnapshot>(
    request,
    `agencies/${clean}.json`,
  );
  if (
    report &&
    typeof report.feedId === 'string' &&
    Array.isArray(report.lines)
  ) {
    return report;
  }
  return null;
}

/**
 * Loads a line-level stop-by-stop report card from `v1/lines/<feedId>/<lineSlug>.json`,
 * returning `null` when missing, malformed, or requested with invalid slugs.
 */
export async function loadEdgeLineReport(
  request: Request,
  feedId: string,
  lineSlug: string,
): Promise<LineReportSnapshot | null> {
  const cleanFeed = feedId.trim().toLowerCase();
  const cleanLine = lineSlug.trim().toLowerCase();
  if (!isValidSlug(cleanFeed) || !isValidSlug(cleanLine)) {
    return null;
  }
  const report = await loadEdgeJson<LineReportSnapshot>(
    request,
    `lines/${cleanFeed}/${cleanLine}.json`,
  );
  if (
    report &&
    typeof report.feedId === 'string' &&
    typeof report.lineSlug === 'string' &&
    Array.isArray(report.stops)
  ) {
    return report;
  }
  return null;
}
