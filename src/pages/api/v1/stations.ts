import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeIndex,
  logEdgeEvent,
} from '../../../data/edge.js';

/** Marks the station directory API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the stations directory endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Serves the compiled WaitGrade station directory JSON payload. */
export const GET: APIRoute = async ({request}) => {
  const index = await loadEdgeIndex(request);
  if (!index) {
    return cachedJsonResponse(
      request,
      {error: 'Station index unavailable'},
      503,
    );
  }
  logEdgeEvent('api_stations', {count: index.stations.length});
  return cachedJsonResponse(request, {
    specVersion: index.specVersion,
    generatedAt: index.generatedAt,
    feedMeta: index.feedMeta ?? {},
    curatedMeta: index.curatedMeta ?? [],
    stations: index.stations,
  });
};
