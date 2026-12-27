import {computeBestByTier} from '../core/tiers.js';
import type {StationHubSnapshot} from '../core/types.js';

/** Station hub snapshot narrowed to a single service filter (or `'all'`). */
export interface FilteredStationHubSnapshot extends StationHubSnapshot {
  activeServiceFilter: string;
}

/**
 * Filters a station hub snapshot to destinations, services, sample dates, and lines
 * belonging to `serviceRaw` (`operatorSlug`, `slug`, `operator`, or `name` match),
 * recomputing `bestByTier` across the filtered rows via `computeBestByTier`.
 */
export function filterStationSnapshotByService(
  station: StationHubSnapshot,
  serviceRaw: string,
): FilteredStationHubSnapshot {
  const service = serviceRaw.trim().toLowerCase();
  if (!service || service === 'all') {
    return {...station, activeServiceFilter: 'all'};
  }

  const filtered = station.destinations.filter(
    (d) =>
      d.operatorSlug.toLowerCase() === service ||
      d.operator.toLowerCase() === service,
  );
  const filteredServices = station.services.filter(
    (s) => s.slug.toLowerCase() === service || s.name.toLowerCase() === service,
  );
  const allowedOperatorNames = new Set<string>([
    service,
    ...filteredServices.map((s) => s.name.toLowerCase()),
    ...filtered.map((d) => d.operator.toLowerCase()),
  ]);
  const filteredSampleDates: Record<string, string> = {};
  for (const [k, v] of Object.entries(station.sampleDates)) {
    if (allowedOperatorNames.has(k.toLowerCase())) {
      filteredSampleDates[k] = v;
    }
  }
  const filteredBestByTier = computeBestByTier(filtered);
  const filteredServiceLines = station.serviceLines?.filter(
    (l) =>
      l.operatorSlug.toLowerCase() === service ||
      l.operator.toLowerCase() === service,
  );

  return {
    ...station,
    services: filteredServices,
    sampleDates: filteredSampleDates,
    bestByTier: filteredBestByTier,
    ...(filteredServiceLines ? {serviceLines: filteredServiceLines} : {}),
    activeServiceFilter: service,
    destinations: filtered,
  };
}
