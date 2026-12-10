import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeIndex,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
} from '../../../../../../data/edge.js';

/** Marks the agency OD alias API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the agency OD alias endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Resolves an agency stop-ID or alias pair and returns its WaitGrade JSON evaluation. */
export const GET: APIRoute = async ({request, params, url}) => {
  const agency = params.agency ?? '';
  const rawOrigin = params.origin ?? '';
  const rawDest = params.dest ?? '';
  const trip = await resolveOrEvaluateRawOdEdge(
    request,
    agency,
    rawOrigin,
    rawDest,
  );
  const originSlug = trip?.originSlug ?? rawOrigin;
  const destSlug = trip?.destSlug ?? rawDest;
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
      {error: `Alias '${agency}/${originSlug}/${destSlug}' not found`},
      404,
    );
  }

  const explicitService = url.searchParams.get('service');
  if (explicitService) {
    const explicitTier = pickTierFromTrip(trip, explicitService);
    if (!explicitTier) {
      return cachedJsonResponse(
        request,
        {
          error: `Service tier '${explicitService}' not found on ${originSlug} -> ${destSlug}`,
          availableTiers: ['combined', ...trip.tiers.map((t) => t.slug)],
        },
        404,
      );
    }
  }

  const service = explicitService ?? agency;
  const selected = pickTierFromTrip(trip, service) ?? trip.combined;
  logEdgeEvent('api_od_alias', {
    agency,
    originSlug,
    destSlug,
    selected: selected.slug,
  });
  return cachedJsonResponse(request, {
    ...trip,
    resolvedFromAlias: {
      agency,
      origin: params.origin,
      destination: params.dest,
    },
    selectedService: selected.slug,
    selectedTier: selected,
  });
};
