import type {APIRoute} from 'astro';
import {
  cachedPngResponse,
  corsPreflightResponse,
  loadEdgeIndex,
  logEdgeEvent,
  resolveOrEvaluateTripEdge,
} from '../../../../data/edge.js';
import {
  renderMissingOgPng,
  renderTripOgPng,
} from '../../../../design-system/og-png.js';

/** Marks the trip OpenGraph PNG endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for trip OpenGraph PNG cards. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached 1200x630 OpenGraph PNG card for a station-to-station trip pair. */
export const GET: APIRoute = async ({request, params}) => {
  const originSlug = (params.originSlug ?? '').trim().toLowerCase();
  const destSlug = (params.destSlug ?? '').trim().toLowerCase();
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    const idx = await loadEdgeIndex(request);
    const png = renderMissingOgPng(
      idx
        ? `${originSlug} → ${destSlug} was not found in the current schedule snapshot.`
        : 'Schedule data is temporarily unavailable.',
    );
    return cachedPngResponse(request, png, idx ? 404 : 503);
  }

  const png = renderTripOgPng(trip);
  logEdgeEvent('og_trip', {originSlug, destSlug});
  return cachedPngResponse(request, png);
};
