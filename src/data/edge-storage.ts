import {
  agenciesDirectorySchema,
  agencyReportSchema,
  changelogSchema,
  feedStateSchema,
  lineReportSchema,
  locationPageSchema,
} from '../core/snapshot-schemas.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  LineReportSnapshot,
  LocationPageSnapshot,
} from '../core/types.js';
import {
  loadEdgeEntityIndex,
  loadEdgeGeoIndex,
  loadEdgeGeoRegionStops,
  loadEdgeIndex,
  loadEdgeIndexWithMeta,
  resetEdgeEntityIndexCache,
  resetEdgeGeoCache,
} from './edge-entity-storage.js';
import {isCanonicalEntityId} from '../core/ids.js';
import {
  type EdgeMeta,
  type IdBucketFile,
  loadEdgeClientIndex,
  loadEdgeFeaturedTrips,
  loadEdgeIdBucket,
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  loadEdgeStationImportanceWithTime,
  resetEdgeIdLookupCache,
  resolveEdgeAgency,
  resolveEdgeLine,
  resolveEdgeLocation,
  resolveEdgeStation,
} from './edge-id-storage.js';
import {
  filterIndexedStationSlugs,
  hasEdgeSnapshotMeta,
  loadEdgeRegionSearch,
  resetEdgeRegionSearchCache,
  resolveEdgeAgencyId,
  resolveEdgeFeaturedTripKeys,
  resolveEdgeStationContext,
  resolveEdgeStationPair,
  resolveEdgeTripContext,
} from './edge-lookup-context.js';
import {
  ISOLATE_TTL_MS,
  createSingletonLoader,
  isFixtureSnapshotsEnabled,
  loadEdgeBytes,
  loadEdgeJson,
  validateJson,
} from './edge-resource-io.js';

export {
  ISOLATE_TTL_MS,
  isFixtureSnapshotsEnabled,
  loadEdgeBytes,
  loadEdgeJson,
  loadEdgeEntityIndex,
  loadEdgeGeoIndex,
  loadEdgeGeoRegionStops,
  loadEdgeIndex,
  loadEdgeIndexWithMeta,
  resetEdgeEntityIndexCache,
  resetEdgeGeoCache,
  type EdgeMeta,
  type IdBucketFile,
  loadEdgeClientIndex,
  loadEdgeFeaturedTrips,
  loadEdgeIdBucket,
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  loadEdgeStationImportanceWithTime,
  resetEdgeIdLookupCache,
  resolveEdgeAgency,
  resolveEdgeLine,
  resolveEdgeLocation,
  resolveEdgeStation,
  filterIndexedStationSlugs,
  hasEdgeSnapshotMeta,
  loadEdgeRegionSearch,
  resetEdgeRegionSearchCache,
  resolveEdgeAgencyId,
  resolveEdgeFeaturedTripKeys,
  resolveEdgeStationContext,
  resolveEdgeStationPair,
  resolveEdgeTripContext,
};

/**
 * Returns the active snapshot epoch (`meta.generatedAt`, falling back to `index.generatedAt`),
 * or `''` when neither snapshot manifest is available.
 */
export async function resolveEdgeSnapshotEpoch(
  request: Request,
): Promise<string> {
  const meta = await loadEdgeMeta(request);
  if (meta?.generatedAt) {
    return meta.generatedAt;
  }
  const index = await loadEdgeIndex(request);
  return index?.generatedAt ?? '';
}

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

const feedStateLoader = createSingletonLoader<EdgeFeedState>(
  'feed-state.json',
  feedStateSchema,
);
const agenciesLoader = createSingletonLoader<AgenciesDirectoryData>(
  'agencies.json',
  agenciesDirectorySchema,
);
const changelogLoader = createSingletonLoader<ChangelogData>(
  'changelog.json',
  changelogSchema,
);

/** Loads and isolate-caches optional upstream fetch timestamps from `v1/feed-state.json`. */
export const loadEdgeFeedState = feedStateLoader.loadValue;

/** Loads and isolate-caches the derived agencies manifest from `v1/agencies.json`. */
export const loadEdgeAgencies = agenciesLoader.loadValue;

/** Loads and isolate-caches the rolling 7-day changelog manifest from `v1/changelog.json`. */
export const loadEdgeChangelog = changelogLoader.loadValue;

/** Loads an agency report card strictly by canonical UUIDv4 from `v1/agencies/<agencyId>.json`. */
export async function loadEdgeAgencyReport(
  request: Request,
  agencyId: string,
): Promise<AgencyReportSnapshot | null> {
  const clean = agencyId.trim().toLowerCase();
  if (!isCanonicalEntityId(clean)) {
    return null;
  }
  const path = `agencies/${clean}.json`;
  return validateJson<AgencyReportSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    agencyReportSchema,
  );
}

/** Loads a line report card strictly by canonical UUIDv4 from `v1/lines/<lineId>.json`. */
export async function loadEdgeLineReport(
  request: Request,
  lineId: string,
): Promise<LineReportSnapshot | null> {
  const clean = lineId.trim().toLowerCase();
  if (!isCanonicalEntityId(clean)) {
    return null;
  }
  const path = `lines/${clean}.json`;
  return validateJson<LineReportSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    lineReportSchema,
  );
}

/** Loads a precompiled location snapshot strictly by canonical UUIDv4 from `v1/locations/<locationId>.json`. */
export async function loadEdgeLocationPage(
  request: Request,
  locationId: string,
): Promise<LocationPageSnapshot | null> {
  const clean = locationId.trim().toLowerCase();
  if (!isCanonicalEntityId(clean)) {
    return null;
  }
  const path = `locations/${clean}.json`;
  return validateJson<LocationPageSnapshot>(
    path,
    await loadEdgeJson<unknown>(request, path),
    locationPageSchema,
  );
}
