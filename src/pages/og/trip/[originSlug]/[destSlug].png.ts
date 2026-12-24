import type {APIRoute} from 'astro';
import {
  cachedPngResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  pickTierFromTrip,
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
export const GET: APIRoute = async ({request, params, url}) => {
  const originSlug = (params.originSlug ?? '').trim().toLowerCase();
  const destSlug = (params.destSlug ?? '').trim().toLowerCase();
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    const hasMeta = await hasEdgeSnapshotMeta(request);
    const png = renderMissingOgPng(
      hasMeta
        ? `${originSlug} → ${destSlug} was not found in the current schedule snapshot.`
        : 'Schedule data is temporarily unavailable.',
    );
    return cachedPngResponse(request, png, hasMeta ? 404 : 503);
  }

  const reqUrl = url ?? new URL(request.url);
  const service = reqUrl.searchParams.get('service');
  const selectedTier = service
    ? pickTierFromTrip(trip, service)
    : trip.combined;
  if (!selectedTier) {
    const png = renderMissingOgPng(
      `Service tier '${service}' was not found on ${trip.originName} → ${trip.destName}.`,
    );
    return cachedPngResponse(request, png, 404);
  }

  const png = renderTripOgPng(trip, selectedTier);
  logEdgeEvent('og_trip', {
    originSlug,
    destSlug,
    service: selectedTier.slug,
  });
  return cachedPngResponse(request, png);
};
