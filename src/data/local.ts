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

/** Loads the precompiled site-wide station and featured trip directory index. */
export function getSiteIndex(): SiteIndex {
  const idx = readJsonOrNull<SiteIndex>('index.json');
  if (!idx) {
    throw new Error(
      'Missing public/data/v1/index.json — run `npm run pull:data` (or `npm run compile:shards`) first.',
    );
  }
  return idx;
}

/** Resolves a station code, canonical slug, or legacy alias against SiteIndex. */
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

/** Returns all precompiled station snapshot slugs sorted alphabetically. */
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

/** Loads a precompiled station hub snapshot by slug, or `null` if absent. */
export function getStationSnapshot(slug: string): StationHubSnapshot | null {
  return readJsonOrNull<StationHubSnapshot>(`stations/${slug}.json`);
}

/** Returns all precompiled origin-destination trip pairs on disk. */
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

/** Loads a precompiled trip snapshot for an origin/destination slug pair. */
export function getTripSnapshot(
  originSlug: string,
  destSlug: string,
): TripSnapshot | null {
  return readJsonOrNull<TripSnapshot>(`trips/${originSlug}__${destSlug}.json`);
}
