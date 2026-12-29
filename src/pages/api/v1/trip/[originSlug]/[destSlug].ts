import type {APIRoute} from 'astro';
import {parseTripApiParams} from '../../../../../core/api-param-schemas.js';
import {
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  pickTierFromTrip,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateTripEdge,
} from '../../../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../../../http/edge-http.js';

/** Marks the trip JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the trip JSON endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns corridor WaitGrade evaluations, optionally selecting a specific service tier. */
export const GET: APIRoute = async ({request, params, url}) => {
  const parsed = parseTripApiParams(
    params.originSlug,
    params.destSlug,
    url.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  const {originSlug, destSlug, service} = parsed;
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return cachedJsonResponse(
        request,
        {error: 'Station index unavailable'},
        503,
      );
    }
    return cachedJsonResponse(
      request,
      {error: `Trip corridor '${originSlug} -> ${destSlug}' not found`},
      404,
    );
  }

  const epoch = await resolveEdgeSnapshotEpoch(request);
  if (service) {
    const selected = pickTierFromTrip(trip, service);
    if (!selected) {
      return cachedJsonResponse(
        request,
        {
          error: `Service tier '${service}' not found on ${originSlug} -> ${destSlug}`,
          availableTiers: ['combined', ...trip.tiers.map((t) => t.slug)],
        },
        404,
      );
    }
    logEdgeEvent('api_trip', {originSlug, destSlug, service: selected.slug});
    const etagSeed = buildLazySnapshotEtagSeed({
      kind: 'api-trip',
      epoch,
      ids: [trip.originSlug, trip.destSlug],
      dates: trip.dates,
      variant: selected.slug,
    });
    return cachedJsonResponse(
      request,
      {
        ...trip,
        selectedService: selected.slug,
        selectedTier: selected,
      },
      200,
      etagSeed,
    );
  }

  logEdgeEvent('api_trip', {originSlug, destSlug, service: 'combined'});
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'api-trip',
    epoch,
    ids: [trip.originSlug, trip.destSlug],
    dates: trip.dates,
    variant: 'combined',
  });
  return cachedJsonResponse(request, trip, 200, etagSeed);
};
