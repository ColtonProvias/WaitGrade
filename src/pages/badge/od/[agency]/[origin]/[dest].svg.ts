import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  missingBadgeResponse,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
  unavailableBadgeResponse,
} from '../../../../../data/edge.js';
import {
  parseBadgeQuery,
  renderBadgeSvg,
} from '../../../../../design-system/badge.js';

/** Marks the OD alias SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for agency OD alias SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge for an agency stop-ID or alias pair. */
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
  if (!trip) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }

  const explicitService = url.searchParams.get('service');
  if (explicitService && !pickTierFromTrip(trip, explicitService)) {
    return missingBadgeResponse(request, url);
  }

  const service = explicitService ?? agency;
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...parseBadgeQuery(url),
  });

  logEdgeEvent('badge_od_alias', {
    agency,
    originSlug: trip.originSlug,
    destSlug: trip.destSlug,
  });
  return cachedSvgResponse(request, svg);
};
