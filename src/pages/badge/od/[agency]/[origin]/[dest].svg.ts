import type {APIRoute} from 'astro';
import {parseOdApiParams} from '../../../../../core/api-param-schemas.js';
import {
  hasEdgeSnapshotMeta,
  logEdgeEvent,
  pickTierFromTrip,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateRawOdEdge,
} from '../../../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedSvgResponse,
  corsPreflightResponse,
  invalidBadgeResponse,
  missingBadgeResponse,
  unavailableBadgeResponse,
} from '../../../../../http/edge-http.js';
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
  const parsed = parseOdApiParams(
    params.agency,
    params.origin,
    params.dest,
    url.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return invalidBadgeResponse(request, url);
  }
  const {
    agency,
    origin: rawOrigin,
    dest: rawDest,
    service: explicitService,
  } = parsed;
  const resolved = await resolveOrEvaluateRawOdEdge(
    request,
    agency,
    rawOrigin,
    rawDest,
  );
  if (!resolved) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }
  const {trip, resolvedFeedId} = resolved;

  if (explicitService && !pickTierFromTrip(trip, explicitService)) {
    return missingBadgeResponse(request, url);
  }

  const service = explicitService || resolvedFeedId;
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const svg = renderBadgeSvg({
    ...parseBadgeQuery(url),
    wd: tier.summary.weekdayGrade,
    wd247: Boolean(tier.summary.is247Weekday),
    we: tier.summary.weekendGrade,
    we247: Boolean(tier.summary.is247Weekend),
  });
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'badge-od',
    epoch,
    ids: [trip.originSlug, trip.destSlug],
    dates: trip.dates,
    variant: `${resolvedFeedId}:${tier.slug}:${url.search}`,
  });

  logEdgeEvent('badge_od_alias', {
    agency: resolvedFeedId,
    originSlug: trip.originSlug,
    destSlug: trip.destSlug,
  });
  return cachedSvgResponse(request, svg, 200, etagSeed);
};
