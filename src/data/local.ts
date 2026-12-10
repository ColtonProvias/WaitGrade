import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {
  AgenciesDirectoryData,
  SiteIndex,
  TripSnapshot,
} from '../core/types.js';

let cachedSiteIndex: {root: string; value: SiteIndex} | null = null;
let cachedAgencies: {root: string; value: AgenciesDirectoryData} | null = null;

function dataRoot(): string {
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
 * Loads a precompiled local trip snapshot for `(originSlug, destSlug)`, or `null` if absent.
 */
export function getTripSnapshot(
  originSlug: string,
  destSlug: string,
): TripSnapshot | null {
  return readJsonOrNull<TripSnapshot>(`trips/${originSlug}__${destSlug}.json`);
}
