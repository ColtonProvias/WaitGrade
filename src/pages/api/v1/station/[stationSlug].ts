import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  filterStationSnapshotByService,
  hasStationService,
  loadEdgeIndex,
  logEdgeEvent,
  resolveOrEvaluateStationEdge,
} from '../../../../data/edge.js';

/** Marks the station JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the station JSON endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns station convenience metrics, optionally filtered by service operator. */
export const GET: APIRoute = async ({request, params, url}) => {
  const stationSlug = (params.stationSlug ?? '').trim().toLowerCase();
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    if (!(await loadEdgeIndex(request))) {
      return cachedJsonResponse(
        request,
        {error: 'Station index unavailable'},
        503,
      );
    }
    return cachedJsonResponse(
      request,
      {error: `Station '${stationSlug}' not found`},
      404,
    );
  }

  const service = (url.searchParams.get('service') ?? '').trim().toLowerCase();
  if (service && service !== 'all') {
    if (!hasStationService(station, service)) {
      return cachedJsonResponse(
        request,
        {
          error: `Service '${service}' does not serve station '${stationSlug}'`,
          availableServices: station.services.map((s) => s.slug),
        },
        404,
      );
    }
    const filtered = filterStationSnapshotByService(station, service);
    logEdgeEvent('api_station', {
      stationSlug,
      service,
      rows: filtered.destinations.length,
    });
    return cachedJsonResponse(request, filtered);
  }

  logEdgeEvent('api_station', {
    stationSlug,
    service: 'all',
    rows: station.destinations.length,
  });
  return cachedJsonResponse(request, station);
};
