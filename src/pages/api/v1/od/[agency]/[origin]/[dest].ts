import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
} from '../../../../../../data/edge.js';

/** Marks the agency OD alias API endpoint as dynamic Worker SSR. */
export const prerender = false;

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
    return cachedJsonResponse(
      request,
      {error: `Alias '${agency}/${originSlug}/${destSlug}' not found`},
      404,
    );
  }

  const service = url.searchParams.get('service') ?? agency;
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
