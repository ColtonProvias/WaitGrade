import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeIndex,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateTripEdge,
} from '../../../../../data/edge.js';

/** Marks the trip JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the trip JSON endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns corridor WaitGrade evaluations, optionally selecting a specific service tier. */
export const GET: APIRoute = async ({request, params, url}) => {
  const originSlug = (params.originSlug ?? '').trim().toLowerCase();
  const destSlug = (params.destSlug ?? '').trim().toLowerCase();
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    if (!(await loadEdgeIndex(request))) {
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

  const service = url.searchParams.get('service');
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
    return cachedJsonResponse(request, {
      ...trip,
      selectedService: selected.slug,
      selectedTier: selected,
    });
  }

  logEdgeEvent('api_trip', {originSlug, destSlug, service: 'combined'});
  return cachedJsonResponse(request, trip);
};
