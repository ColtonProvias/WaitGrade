import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  filterStationSnapshotByService,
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
    return cachedJsonResponse(
      request,
      {error: `Station '${stationSlug}' not found`},
      404,
    );
  }

  const service = (url.searchParams.get('service') ?? '').trim().toLowerCase();
  if (service && service !== 'all') {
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
