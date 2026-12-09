import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../core/types.js';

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
 * Loads the build-time station and trip directory index from `public/data/v1/index.json`.
 * Throws an actionable setup error when static snapshots have not been pulled or compiled.
 */
export function getSiteIndex(): SiteIndex {
  const idx = readJsonOrNull<SiteIndex>('index.json');
  if (!idx) {
    throw new Error(
      'Missing public/data/v1/index.json — run `npm run pull:data` (or `npm run compile:shards`) first.',
    );
  }
  return idx;
}

/**
 * Resolves a URL-encoded station slug or station code alias against local `SiteIndex`.
 * Returns `null` for invalid percent-encoding, empty input, or unmatched identifiers.
 */
export function resolveStationEntry(
  slugOrAlias: string,
): SiteIndex['stations'][number] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(slugOrAlias);
  } catch {
    return null;
  }
  const clean = decoded.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  const index = getSiteIndex();
  const exact = index.stations.find((s) => s.slug === clean);
  if (exact) {
    return exact;
  }
  return index.stations.find((s) => s.aliases?.includes(clean)) ?? null;
}

/**
 * Returns all precompiled station snapshot slugs found under `public/data/v1/stations`,
 * sorted lexicographically (`[]` if the directory does not exist).
 */
export function getAllStationSlugs(): string[] {
  const dir = join(dataRoot(), 'stations');
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort();
}

/**
 * Loads a precompiled local station hub snapshot by canonical slug, or `null` if absent.
 */
export function getStationSnapshot(slug: string): StationHubSnapshot | null {
  return readJsonOrNull<StationHubSnapshot>(`stations/${slug}.json`);
}

/**
 * Returns all precompiled `<originSlug>__<destSlug>` trip pairs under `public/data/v1/trips`,
 * sorted lexicographically (`[]` if absent, skipping malformed filenames without `__`).
 */
export function getAllTripPairs(): Array<{
  originSlug: string;
  destSlug: string;
}> {
  const dir = join(dataRoot(), 'trips');
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const stem = f.slice(0, -5);
      const sep = stem.indexOf('__');
      return {
        originSlug: sep === -1 ? stem : stem.slice(0, sep),
        destSlug: sep === -1 ? '' : stem.slice(sep + 2),
      };
    })
    .filter((p) => p.destSlug.length > 0);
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
