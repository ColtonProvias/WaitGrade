import type {APIRoute} from 'astro';
import {parseStationApiParams} from '../../../../core/api-param-schemas.js';
import {
  filterStationSnapshotByService,
  hasEdgeSnapshotMeta,
  hasStationService,
  logEdgeEvent,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateStationEdge,
} from '../../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../../http/edge-http.js';

/** Marks the station JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the station JSON endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns station convenience metrics, optionally filtered by service operator. */
export const GET: APIRoute = async ({request, params, url}) => {
  const parsed = parseStationApiParams(
    params.stationSlug,
    url.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  const {stationSlug, service} = parsed;
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    if (!(await hasEdgeSnapshotMeta(request))) {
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

  const epoch = await resolveEdgeSnapshotEpoch(request);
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
    const etagSeed = buildLazySnapshotEtagSeed({
      kind: 'api-station',
      epoch,
      ids: [station.slug],
      dates: station.sampleDates,
      variant: service,
    });
    return cachedJsonResponse(request, filtered, 200, etagSeed);
  }

  logEdgeEvent('api_station', {
    stationSlug,
    service: 'all',
    rows: station.destinations.length,
  });
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'api-station',
    epoch,
    ids: [station.slug],
    dates: station.sampleDates,
    variant: 'all',
  });
  return cachedJsonResponse(request, station, 200, etagSeed);
};
