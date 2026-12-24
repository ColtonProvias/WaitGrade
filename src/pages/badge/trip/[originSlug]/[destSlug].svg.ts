import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  missingBadgeResponse,
  pickTierFromTrip,
  resolveOrEvaluateTripEdge,
  unavailableBadgeResponse,
} from '../../../../data/edge.js';
import {
  parseBadgeQuery,
  renderBadgeSvg,
} from '../../../../design-system/badge.js';

/** Marks the trip SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for trip SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge for a station-to-station trip pair. */
export const GET: APIRoute = async ({request, params, url}) => {
  const originSlug = (params.originSlug ?? '').trim().toLowerCase();
  const destSlug = (params.destSlug ?? '').trim().toLowerCase();
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }

  const service = url.searchParams.get('service');
  const tier = service ? pickTierFromTrip(trip, service) : trip.combined;
  if (!tier) {
    return missingBadgeResponse(request, url);
  }
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...parseBadgeQuery(url),
  });

  logEdgeEvent('badge_trip', {
    originSlug,
    destSlug,
    service: service ?? 'combined',
  });
  return cachedSvgResponse(request, svg);
};
