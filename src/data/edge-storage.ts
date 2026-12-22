import {env} from 'cloudflare:workers';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  LineReportSnapshot,
  RegionId,
  SiteIndex,
} from '../core/types.js';
import {isValidSlug, logEdgeEvent} from './edge-http.js';

/** Isolate in-memory TTL (`5m`) balancing fresh R2 snapshots against edge compute. */
export const ISOLATE_TTL_MS = 5 * 60 * 1000;

const SAFE_REL_PATH_RE = /^[a-z0-9/_.-]+$/i;

let cachedIndex: {
  value: SiteIndex;
  expiresAt: number;
  loadedAt: number;
} | null = null;
let indexInFlight: Promise<{value: SiteIndex; loadedAt: number} | null> | null =
  null;

let cachedEntityIndex: {
  value: EntityIndex;
  expiresAt: number;
} | null = null;
let entityIndexInFlight: Promise<EntityIndex | null> | null = null;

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

let cachedGeoIndex: {
  value: GeoIndex;
  expiresAt: number;
} | null = null;
let geoIndexInFlight: Promise<GeoIndex | null> | null = null;

const cachedGeoRegionStops = new Map<
  string,
  {value: GeoRegionStopsFile; expiresAt: number}
>();
const geoRegionStopsInFlight = new Map<
  string,
  Promise<GeoRegionStopsFile | null>
>();

const bytesInFlight = new Map<string, Promise<Uint8Array | null>>();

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

function isSafeDataRelPath(cleanRel: string): boolean {
  if (!cleanRel || cleanRel.length > 256) {
    return false;
  }
  if (
    cleanRel.startsWith('/') ||
    cleanRel.includes('\\') ||
    cleanRel.includes('%') ||
    cleanRel.includes('?') ||
    cleanRel.includes('#') ||
    !SAFE_REL_PATH_RE.test(cleanRel)
  ) {
    return false;
  }
  return cleanRel
    .split('/')
    .every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

async function readEdgeResource<T>(
  request: Request,
  relPath: string,
  mode: 'json' | 'bytes',
): Promise<T | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const r2Key = `v1/${cleanRel}`;
  const r2ErrEvent = mode === 'json' ? 'r2_read_error' : 'r2_binary_read_error';
  const assetsErrEvent =
    mode === 'json' ? 'assets_fallback_error' : 'assets_binary_fallback_error';

  let r2Available = false;
  if (env.DATA_BUCKET) {
    try {
      const obj = await env.DATA_BUCKET.get(r2Key);
      r2Available = true;
      if (obj) {
        if (mode === 'json') {
          return await obj.json<T>();
        }
        return new Uint8Array(await obj.arrayBuffer()) as T;
      }
      return null;
    } catch (err) {
      logEdgeEvent(r2ErrEvent, {
        key: r2Key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!r2Available && env.ASSETS) {
    try {
      const assetUrl = new URL(`/data/v1/${cleanRel}`, request.url);
      if (!assetUrl.pathname.startsWith('/data/v1/')) {
        return null;
      }
      const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
      if (res.ok) {
        if (mode === 'json') {
          return (await res.json()) as T;
        }
        return new Uint8Array(await res.arrayBuffer()) as T;
      }
      await res.body?.cancel();
    } catch (err) {
      logEdgeEvent(assetsErrEvent, {
        relPath: cleanRel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return null;
}

/**
 * Loads a JSON artifact from R2 (`v1/<relPath>`) with Static Assets fallback when R2 is unbound
 * or errors. Rejects unsafe or traversal-like relative paths and returns `null` if missing.
 */
export async function loadEdgeJson<T>(
  request: Request,
  relPath: string,
): Promise<T | null> {
  return readEdgeResource<T>(request, relPath, 'json');
}

/**
 * Loads a binary Cap'n Proto or data artifact from R2 (`v1/<relPath>`) with Static Assets fallback
 * when R2 is unbound or errors, deduplicating concurrent in-flight reads per key.
 */
export async function loadEdgeBytes(
  request: Request,
  relPath: string,
): Promise<Uint8Array | null> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!isSafeDataRelPath(cleanRel)) {
    return null;
  }
  const existing = bytesInFlight.get(cleanRel);
  if (existing) {
    return existing;
  }
  const promise = readEdgeResource<Uint8Array>(
    request,
    cleanRel,
    'bytes',
  ).finally(() => {
    bytesInFlight.delete(cleanRel);
  });
  bytesInFlight.set(cleanRel, promise);
  return promise;
}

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
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the canonical agency/line entity
 * and alias index (`v1/entity-index.json`), returning `null` when absent or malformed.
 */
export async function loadEdgeEntityIndex(
  request: Request,
): Promise<EntityIndex | null> {
  const now = Date.now();
  if (cachedEntityIndex && cachedEntityIndex.expiresAt > now) {
    return cachedEntityIndex.value;
  }
  if (entityIndexInFlight) {
    return entityIndexInFlight;
  }
  entityIndexInFlight = (async () => {
    const idx = await loadEdgeJson<EntityIndex>(request, 'entity-index.json');
    if (
      idx &&
      idx.schemaVersion === 1 &&
      typeof idx.agencies === 'object' &&
      idx.agencies !== null &&
      typeof idx.agencyAliases === 'object' &&
      idx.agencyAliases !== null &&
      typeof idx.lines === 'object' &&
      idx.lines !== null &&
      typeof idx.lineAliases === 'object' &&
      idx.lineAliases !== null
    ) {
      cachedEntityIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return idx;
    }
    return null;
  })().finally(() => {
    entityIndexInFlight = null;
  });
  return entityIndexInFlight;
}

/** Clears isolate-cached entity index (for unit tests). */
export function resetEdgeEntityIndexCache(): void {
  cachedEntityIndex = null;
  entityIndexInFlight = null;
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

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) the global spatial routing index
 * (`v1/geo/index.json`), deduplicating concurrent in-flight reads and returning `null`
 * when absent or malformed.
 */
export async function loadEdgeGeoIndex(
  request: Request,
): Promise<GeoIndex | null> {
  const now = Date.now();
  if (cachedGeoIndex && cachedGeoIndex.expiresAt > now) {
    return cachedGeoIndex.value;
  }
  if (geoIndexInFlight) {
    return geoIndexInFlight;
  }
  geoIndexInFlight = (async () => {
    const idx = await loadEdgeJson<GeoIndex>(request, 'geo/index.json');
    if (
      idx &&
      typeof idx.regions === 'object' &&
      idx.regions !== null &&
      typeof idx.zip3ToRegion === 'object' &&
      idx.zip3ToRegion !== null &&
      typeof idx.fsa1ToRegions === 'object' &&
      idx.fsa1ToRegions !== null
    ) {
      cachedGeoIndex = {value: idx, expiresAt: Date.now() + ISOLATE_TTL_MS};
      return idx;
    }
    return null;
  })().finally(() => {
    geoIndexInFlight = null;
  });
  return geoIndexInFlight;
}

/**
 * Loads and isolate-caches (`ISOLATE_TTL_MS`) a regional spatial stop bundle
 * (`v1/geo/<region>.stops.json`), validating slug safety and deduplicating concurrent loads.
 */
export async function loadEdgeGeoRegionStops(
  request: Request,
  region: RegionId | string,
): Promise<GeoRegionStopsFile | null> {
  const clean = region.trim().toLowerCase();
  if (!isValidSlug(clean)) {
    return null;
  }
  const now = Date.now();
  const hit = cachedGeoRegionStops.get(clean);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const pending = geoRegionStopsInFlight.get(clean);
  if (pending) {
    return pending;
  }
  const promise = (async () => {
    const data = await loadEdgeJson<GeoRegionStopsFile>(
      request,
      `geo/${clean}.stops.json`,
    );
    if (data && typeof data.region === 'string' && Array.isArray(data.stops)) {
      cachedGeoRegionStops.set(clean, {
        value: data,
        expiresAt: Date.now() + ISOLATE_TTL_MS,
      });
      return data;
    }
    return null;
  })().finally(() => {
    if (geoRegionStopsInFlight.get(clean) === promise) {
      geoRegionStopsInFlight.delete(clean);
    }
  });
  geoRegionStopsInFlight.set(clean, promise);
  return promise;
}

/** Clears isolate-cached geo index and regional stop bundles (for unit tests). */
export function resetEdgeGeoCache(): void {
  cachedGeoIndex = null;
  geoIndexInFlight = null;
  cachedGeoRegionStops.clear();
  geoRegionStopsInFlight.clear();
}
