import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {SiteIndex, TripSnapshot} from '../core/types.js';

let cachedSiteIndex: {root: string; value: SiteIndex} | null = null;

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
 * Loads a precompiled local trip snapshot for `(originSlug, destSlug)`, or `null` if absent.
 */
export function getTripSnapshot(
  originSlug: string,
  destSlug: string,
): TripSnapshot | null {
  return readJsonOrNull<TripSnapshot>(`trips/${originSlug}__${destSlug}.json`);
}
