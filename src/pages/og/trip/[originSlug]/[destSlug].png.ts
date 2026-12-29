import type {APIRoute} from 'astro';
import {parseTripApiParams} from '../../../../core/api-param-schemas.js';
import {
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  pickTierFromTrip,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateTripEdge,
} from '../../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedPngResponse,
  corsPreflightResponse,
} from '../../../../http/edge-http.js';
import {
  getFallbackOgPng,
  renderTripOgPng,
} from '../../../../design-system/og-png.js';

/** Marks the trip OpenGraph PNG endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for trip OpenGraph PNG cards. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached 1200x630 OpenGraph PNG card for a station-to-station trip pair. */
export const GET: APIRoute = async ({request, params, url}) => {
  const reqUrl = url ?? new URL(request.url);
  const parsed = parseTripApiParams(
    params.originSlug,
    params.destSlug,
    reqUrl.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return cachedPngResponse(request, getFallbackOgPng('not-found'), 400);
  }
  const {originSlug, destSlug, service} = parsed;
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    const hasMeta = await hasEdgeSnapshotMeta(request);
    const kind = hasMeta ? 'not-found' : 'unavailable';
    return cachedPngResponse(
      request,
      getFallbackOgPng(kind),
      hasMeta ? 404 : 503,
    );
  }

  const selectedTier = service
    ? pickTierFromTrip(trip, service)
    : trip.combined;
  if (!selectedTier) {
    return cachedPngResponse(request, getFallbackOgPng('not-found'), 404);
  }

  const png = renderTripOgPng(trip, selectedTier);
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'og-trip',
    epoch,
    ids: [trip.originSlug, trip.destSlug],
    dates: trip.dates,
    variant: selectedTier.slug,
  });
  logEdgeEvent('og_trip', {
    originSlug,
    destSlug,
    service: selectedTier.slug,
  });
  return cachedPngResponse(request, png, 200, etagSeed);
};
