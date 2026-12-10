import type {SiteIndex} from '../core/types.js';

/**
 * Resolves a station slug or CUE-configured alias (`index.stations[].aliases`) against
 * `SiteIndex`. Returns `null` when empty or unmatched.
 */
export function resolveStationInIndex(
  index: SiteIndex,
  raw: string,
): SiteIndex['stations'][number] | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  const exact = index.stations.find((s) => s.slug === clean);
  if (exact) {
    return exact;
  }
  return index.stations.find((s) => s.aliases?.includes(clean)) ?? null;
}
