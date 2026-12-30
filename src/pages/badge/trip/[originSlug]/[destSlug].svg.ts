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
  cachedSvgResponse,
  corsPreflightResponse,
  invalidBadgeResponse,
  missingBadgeResponse,
  unavailableBadgeResponse,
} from '../../../../http/edge-http.js';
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
  const parsed = parseTripApiParams(
    params.originSlug,
    params.destSlug,
    url.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return invalidBadgeResponse(request, url);
  }
  const {originSlug, destSlug, service} = parsed;
  const trip = await resolveOrEvaluateTripEdge(request, originSlug, destSlug);
  if (!trip) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }

  const tier = service ? pickTierFromTrip(trip, service) : trip.combined;
  if (!tier) {
    return missingBadgeResponse(request, url);
  }
  const svg = renderBadgeSvg({
    ...parseBadgeQuery(url),
    wd: tier.summary.weekdayGrade,
    wd247: Boolean(tier.summary.is247Weekday),
    we: tier.summary.weekendGrade,
    we247: Boolean(tier.summary.is247Weekend),
  });
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'badge-trip',
    epoch,
    ids: [trip.originSlug, trip.destSlug],
    dates: trip.dates,
    variant: `${tier.slug}:${url.search}`,
  });

  logEdgeEvent('badge_trip', {
    originSlug,
    destSlug,
    service: service || 'combined',
  });
  return cachedSvgResponse(request, svg, 200, etagSeed);
};
