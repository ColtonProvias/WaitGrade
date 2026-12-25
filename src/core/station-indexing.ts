import type {ModeCode} from './types.js';

/**
 * Returns true for non-featured stations served exclusively by local bus (`BUS`),
 * which stay `noindex, follow` and excluded from `/sitemap.xml` per ADR 0004.
 */
export function isLocalBusOnlyStation(station: {
  modes: readonly ModeCode[];
  isFeatured?: boolean;
}): boolean {
  if (station.isFeatured) {
    return false;
  }
  return station.modes.length > 0 && station.modes.every((m) => m === 'BUS');
}
