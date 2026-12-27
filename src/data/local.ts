import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {SPEC_VERSION} from '../core/constants.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  EntityIndex,
  LineReportSnapshot,
  SiteIndex,
  TripSnapshot,
} from '../core/types.js';

let cachedSiteIndex: {root: string; value: SiteIndex} | null = null;
let cachedEntityIndex: {root: string; value: EntityIndex} | null = null;
let cachedAgencies: {root: string; value: AgenciesDirectoryData} | null = null;
let cachedChangelog: {root: string; value: ChangelogData} | null = null;

function dataRoot(): string {
  const override = process.env.WAITGRADE_DATA_DIR?.trim();
  if (override) {
    return resolve(override);
  }
  return join(process.cwd(), 'public', 'data', 'v1');
}

function readJsonOrNull<T>(relPath: string): T | null {
  const full = join(dataRoot(), relPath);
  if (!existsSync(full)) {
    return null;
  }
  return JSON.parse(readFileSync(full, 'utf-8')) as T;
}

/**
 * Loads and memoizes the build-time station and trip directory index from
 * `public/data/v1/index.json` for the active workspace root.
 * Throws an actionable setup error when static snapshots have not been pulled or compiled.
 */
export function getSiteIndex(): SiteIndex {
  const root = dataRoot();
  if (cachedSiteIndex && cachedSiteIndex.root === root) {
    return cachedSiteIndex.value;
  }
  const idx = readJsonOrNull<SiteIndex>('index.json');
  if (!idx) {
    throw new Error(
      'Missing public/data/v1/index.json — run `npm run pull:data` (or `npm run compile:shards`) first.',
    );
  }
  cachedSiteIndex = {root, value: idx};
  return idx;
}

/**
 * Loads and memoizes the build-time agency and line entity/alias lookup manifest
 * from `public/data/v1/entity-index.json`, returning `null` if absent.
 */
export function getEntityIndex(): EntityIndex | null {
  const root = dataRoot();
  if (cachedEntityIndex && cachedEntityIndex.root === root) {
    return cachedEntityIndex.value;
  }
  const idx = readJsonOrNull<EntityIndex>('entity-index.json');
  if (!idx || idx.schemaVersion !== 1) {
    return null;
  }
  cachedEntityIndex = {root, value: idx};
  return idx;
}

/**
 * Loads and memoizes the build-time derived agency and scope manifest from
 * `public/data/v1/agencies.json` for the active workspace root.
 * Throws an actionable setup error when static snapshots have not been compiled.
 */
export function getAgenciesDirectory(): AgenciesDirectoryData {
  const root = dataRoot();
  if (cachedAgencies && cachedAgencies.root === root) {
    return cachedAgencies.value;
  }
  const dir = readJsonOrNull<AgenciesDirectoryData>('agencies.json');
  if (!dir) {
    throw new Error(
      'Missing public/data/v1/agencies.json — run `npm run pull:data` (or `npm run compile:shards`) first.',
    );
  }
  cachedAgencies = {root, value: dir};
  return dir;
}

/**
 * Loads and memoizes the build-time rolling 7-day changelog from `public/data/v1/changelog.json`,
 * falling back cleanly to a quiet baseline derived from `index.json` when absent.
 */
export function getChangelogData(): ChangelogData {
  const root = dataRoot();
  if (cachedChangelog && cachedChangelog.root === root) {
    return cachedChangelog.value;
  }
  const parsed = readJsonOrNull<ChangelogData>('changelog.json');
  if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.days)) {
    cachedChangelog = {root, value: parsed};
    return parsed;
  }
  const idx = getSiteIndex();
  const baseline: ChangelogData = {
    schemaVersion: 1,
    specVersion: SPEC_VERSION,
    lastCheckedAt: idx.generatedAt,
    lastChangedAt: null,
    feedsCheckedCount: Object.keys(idx.feedMeta ?? {}).length,
    quietUpdatesCount: 0,
    windowDays: 7,
    summary: {
      upgrades: 0,
      downgrades: 0,
      headwayShifts: 0,
      coverageChanges: 0,
      feedRefreshes: 0,
      feedErrors: 0,
      activeFeedIds: [],
    },
    days: [],
    recentHighlights: [],
    recentChangedSlugs: {
      stations: {},
      trips: {},
    },
  };
  cachedChangelog = {root, value: baseline};
  return baseline;
}

/**
 * Loads a precompiled local trip snapshot for `(originSlug, destSlug)`, or `null` if absent.
 */
export function getTripSnapshot(
  originSlug: string,
  destSlug: string,
): TripSnapshot | null {
  return readJsonOrNull<TripSnapshot>(`trips/${originSlug}__${destSlug}.json`);
}

const LOCAL_SLUG_RE = /^[a-z0-9-]+$/;

function isSafeLocalSlug(value: string): boolean {
  return value.length > 0 && value.length <= 128 && LOCAL_SLUG_RE.test(value);
}

/**
 * Loads a precompiled local agency report card for `feedId`, or `null` if absent or invalid.
 */
export function getAgencyReport(feedId: string): AgencyReportSnapshot | null {
  const clean = feedId.trim().toLowerCase();
  if (!isSafeLocalSlug(clean)) {
    return null;
  }
  return readJsonOrNull<AgencyReportSnapshot>(`agencies/${clean}.json`);
}

/**
 * Loads a precompiled local line report card for `(feedId, lineSlug)`, or `null` if absent or invalid.
 */
export function getLineReport(
  feedId: string,
  lineSlug: string,
): LineReportSnapshot | null {
  const cleanFeed = feedId.trim().toLowerCase();
  const cleanLine = lineSlug.trim().toLowerCase();
  if (!isSafeLocalSlug(cleanFeed) || !isSafeLocalSlug(cleanLine)) {
    return null;
  }
  return readJsonOrNull<LineReportSnapshot>(
    `lines/${cleanFeed}/${cleanLine}.json`,
  );
}

/**
 * Alias for {@link getAgencyReport} matching local snapshot loader naming conventions.
 *
 * @alias
 */
export const getAgencyReportLocal = getAgencyReport;

/**
 * Alias for {@link getLineReport} matching local snapshot loader naming conventions.
 *
 * @alias
 */
export const getLineReportLocal = getLineReport;
