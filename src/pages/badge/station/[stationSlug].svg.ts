import type {APIRoute} from 'astro';
import {parseStationApiParams} from '../../../core/api-param-schemas.js';
import {
  hasEdgeSnapshotMeta,
  hasStationService,
  logEdgeEvent,
  pickStationSummaryGrades,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateStationEdge,
} from '../../../data/edge.js';
import {
  buildLazySnapshotEtagSeed,
  cachedSvgResponse,
  corsPreflightResponse,
  invalidBadgeResponse,
  missingBadgeResponse,
  unavailableBadgeResponse,
} from '../../../http/edge-http.js';
import {parseBadgeQuery, renderBadgeSvg} from '../../../design-system/badge.js';

/** Marks the station SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for station SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge summarizing a station hub. */
export const GET: APIRoute = async ({request, params, url}) => {
  const parsed = parseStationApiParams(
    params.stationSlug,
    url.searchParams.get('service'),
  );
  if (!parsed.ok) {
    return invalidBadgeResponse(request, url);
  }
  const {stationSlug, service: cleanService} = parsed;
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }

  if (
    cleanService &&
    cleanService !== 'all' &&
    !hasStationService(station, cleanService)
  ) {
    return missingBadgeResponse(request, url);
  }
  const summary = pickStationSummaryGrades(station, cleanService || null);
  const badgeQuery = parseBadgeQuery(url);
  const svg = renderBadgeSvg({
    ...badgeQuery,
    wd: summary.wd,
    wd247: Boolean(summary.wd247),
    we: summary.we,
    we247: Boolean(summary.we247),
  });
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'badge-station',
    epoch,
    ids: [station.slug],
    dates: station.sampleDates,
    variant: `${cleanService || 'all'}:${url.search}`,
  });

  logEdgeEvent('badge_station', {stationSlug, service: cleanService || 'all'});
  return cachedSvgResponse(request, svg, 200, etagSeed);
};
