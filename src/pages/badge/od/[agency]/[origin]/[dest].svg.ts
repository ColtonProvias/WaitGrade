import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
} from '../../../../../data/edge.js';
import {renderBadgeSvg} from '../../../../../design-system/badge.js';
import {parseBadgeQuery} from '../../../custom.svg.js';

/** Marks the OD alias SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for agency OD alias SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge for an agency stop-ID or alias pair. */
export const GET: APIRoute = async ({request, params, url}) => {
  const agency = params.agency ?? '';
  const rawOrigin = params.origin ?? '';
  const rawDest = params.dest ?? '';
  const opts = parseBadgeQuery(url);
  const trip = await resolveOrEvaluateRawOdEdge(
    request,
    agency,
    rawOrigin,
    rawDest,
  );
  const originSlug = trip?.originSlug ?? rawOrigin;
  const destSlug = trip?.destSlug ?? rawDest;
  if (!trip) {
    const svg = renderBadgeSvg({wd: '—', we: '—', ...opts});
    return cachedSvgResponse(request, svg, 404);
  }

  const explicitService = url.searchParams.get('service');
  if (explicitService && !pickTierFromTrip(trip, explicitService)) {
    const svg = renderBadgeSvg({wd: '—', we: '—', ...opts});
    return cachedSvgResponse(request, svg, 404);
  }

  const service = explicitService ?? agency;
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...opts,
  });

  logEdgeEvent('badge_od_alias', {agency, originSlug, destSlug});
  return cachedSvgResponse(request, svg);
};
