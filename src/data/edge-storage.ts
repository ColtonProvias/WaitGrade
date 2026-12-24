import {
  agenciesDirectorySchema,
  agencyReportSchema,
  changelogSchema,
  feedStateSchema,
  lineReportSchema,
  locationPageSchema,
  siteIndexSchema,
} from '../core/snapshot-schemas.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  LineReportSnapshot,
  LocationPageSnapshot,
  SiteIndex,
} from '../core/types.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';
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
export {
  type EdgeMeta,
  type IdBucketFile,
  loadEdgeClientIndex,
  loadEdgeIdBucket,
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  resetEdgeIdLookupCache,
  resolveEdgeAgency,
  resolveEdgeLine,
  resolveEdgeStation,
} from './edge-id-storage.js';
export {
  filterIndexedStationSlugs,
  hasEdgeSnapshotMeta,
  loadEdgeRegionSearch,
  resetEdgeRegionSearchCache,
  resolveEdgeAgencyId,
  resolveEdgeStationContext,
  resolveEdgeStationPair,
  resolveEdgeTripContext,
} from './edge-lookup-context.js';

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

interface MiniSchema {
  safeParse: (v: unknown) => {success: boolean; error?: {issues: unknown[]}};
}

function validateJson<T>(
  path: string,
  raw: unknown,
  schema: MiniSchema,
): T | null {
  if (raw === null) {
    return null;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    logEdgeEvent('r2_json_validation_error', {
      path,
      issueCount: parsed.error?.issues.length ?? 0,
    });
    return null;
  }
  return raw as T;
}

function createSingletonLoader<T>(path: string, schema: MiniSchema) {
  let cached: {value: T; expiresAt: number; loadedAt: number} | null = null;
  let inFlight: Promise<{value: T; loadedAt: number} | null> | null = null;
  return async (
    request: Request,
  ): Promise<{value: T; loadedAt: number} | null> => {
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached;
    }
    if (inFlight) {
      return inFlight;
    }
    inFlight = (async () => {
      const value = validateJson<T>(
        path,
        await loadEdgeJson<unknown>(request, path),
        schema,
      );
      if (!value) {
        return null;
      }
      const loadedAt = Date.now();
      cached = {value, expiresAt: loadedAt + ISOLATE_TTL_MS, loadedAt};
      return cached;
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

/** Loads and isolate-caches `SiteIndex` alongside its fetch timestamp (`loadedAt`). */
export const loadEdgeIndexWithMeta = createSingletonLoader<SiteIndex>(
  'index.json',
  siteIndexSchema,
);

const loadFeedStateEntry = createSingletonLoader<EdgeFeedState>(
  'feed-state.json',
  feedStateSchema,
);
const loadAgenciesEntry = createSingletonLoader<AgenciesDirectoryData>(
  'agencies.json',
  agenciesDirectorySchema,
);
const loadChangelogEntry = createSingletonLoader<ChangelogData>(
  'changelog.json',
  changelogSchema,
);

/** Loads and isolate-caches (`ISOLATE_TTL_MS`) the global WaitGrade directory index. */
export async function loadEdgeIndex(
  request: Request,
): Promise<SiteIndex | null> {
  return (await loadEdgeIndexWithMeta(request))?.value ?? null;
}

/** Loads and isolate-caches optional upstream fetch timestamps from `v1/feed-state.json`. */
export async function loadEdgeFeedState(
  request: Request,
): Promise<EdgeFeedState | null> {
  return (await loadFeedStateEntry(request))?.value ?? null;
}

/** Loads and isolate-caches the derived agencies manifest from `v1/agencies.json`. */
export async function loadEdgeAgencies(
  request: Request,
): Promise<AgenciesDirectoryData | null> {
  return (await loadAgenciesEntry(request))?.value ?? null;
}

/** Loads and isolate-caches the rolling 7-day changelog manifest from `v1/changelog.json`. */
export async function loadEdgeChangelog(
  request: Request,
): Promise<ChangelogData | null> {
  return (await loadChangelogEntry(request))?.value ?? null;
}

/** Loads an agency report card from `v1/agencies/<feedId>.json`. */
export async function loadEdgeAgencyReport(
  request: Request,
  feedId: string,
): Promise<AgencyReportSnapshot | null> {
  const clean = feedId.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const path = `agencies/${clean}.json`;
  return validateJson<AgencyReportSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    agencyReportSchema,
  );
}

/** Loads a line report card from `v1/lines/<feedId>/<lineSlug>.json`. */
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
  const path = `lines/${cleanFeed}/${cleanLine}.json`;
  return validateJson<LineReportSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    lineReportSchema,
  );
}

/** Loads a precompiled city/locode location snapshot from `v1/locations/<locationSlug>.json`. */
export async function loadEdgeLocationPage(
  request: Request,
  locationSlug: string,
): Promise<LocationPageSnapshot | null> {
  const clean = locationSlug.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const path = `locations/${clean}.json`;
  return validateJson<LocationPageSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    locationPageSchema,
  );
}
