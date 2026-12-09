import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
} from '../../../../../data/edge.js';
import {renderBadgeSvg} from '../../../../../design-system/badge.js';
import {parseBadgeQuery} from '../../../custom.svg.js';

/** Marks the OD alias SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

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
  const originSlug = trip?.originSlug ?? rawOrigin;
  const destSlug = trip?.destSlug ?? rawDest;
  if (!trip) {
    const svg = renderBadgeSvg({wd: '—', we: '—', ...parseBadgeQuery(url)});
    return cachedSvgResponse(request, svg, 404);
  }

  const service = url.searchParams.get('service') ?? agency;
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...parseBadgeQuery(url),
  });

  logEdgeEvent('badge_od_alias', {agency, originSlug, destSlug});
  return cachedSvgResponse(request, svg);
};
