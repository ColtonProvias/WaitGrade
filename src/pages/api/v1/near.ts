import type {APIRoute} from 'astro';
import {logEdgeEvent} from '../../../data/edge-logging.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../http/edge-http.js';
import {evaluateNearStops, parseNearQueryParams} from '../../../data/near.js';

/** Marks the nearby-stations API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/near`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Returns straight-line nearby transit stops sorted by `distanceM` ascending,
 * validating/quantizing coordinates (`~110 m`) and enforcing `no-store` on errors.
 */
export const GET: APIRoute = async ({request, url}) => {
  const reqUrl = url ?? new URL(request.url);
  const parsed = parseNearQueryParams(reqUrl.searchParams);
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }

  const result = await evaluateNearStops(
    request,
    parsed.lat,
    parsed.lon,
    parsed.radiusM,
  );
  if (result.unavailable) {
    return cachedJsonResponse(request, {error: result.error}, 503);
  }

  logEdgeEvent('api_near', {
    lat: result.payload.query.lat,
    lon: result.payload.query.lon,
    radiusM: result.payload.query.radiusM,
    covered: result.payload.covered,
    stops: result.payload.stops.length,
    outside: result.payload.outsideRadiusNearest.length,
  });

  return cachedJsonResponse(request, result.payload);
};
