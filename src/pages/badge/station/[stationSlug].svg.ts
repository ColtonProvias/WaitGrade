import type {APIRoute} from 'astro';
import {
  buildLazySnapshotEtagSeed,
  cachedSvgResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  hasStationService,
  logEdgeEvent,
  missingBadgeResponse,
  pickStationSummaryGrades,
  resolveEdgeSnapshotEpoch,
  resolveOrEvaluateStationEdge,
  unavailableBadgeResponse,
} from '../../../data/edge.js';
import {parseBadgeQuery, renderBadgeSvg} from '../../../design-system/badge.js';

/** Marks the station SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for station SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge summarizing a station hub. */
export const GET: APIRoute = async ({request, params, url}) => {
  const stationSlug = (params.stationSlug ?? '').trim().toLowerCase();
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    if (!(await hasEdgeSnapshotMeta(request))) {
      return unavailableBadgeResponse(request, url);
    }
    return missingBadgeResponse(request, url);
  }

  const service = url.searchParams.get('service');
  const cleanService = (service ?? '').trim().toLowerCase();
  if (
    cleanService &&
    cleanService !== 'all' &&
    !hasStationService(station, cleanService)
  ) {
    return missingBadgeResponse(request, url);
  }
  const summary = pickStationSummaryGrades(station, service);
  const badgeQuery = parseBadgeQuery(url);
  const svg = renderBadgeSvg({
    wd: summary.wd,
    we: summary.we,
    ...badgeQuery,
  });
  const epoch = await resolveEdgeSnapshotEpoch(request);
  const etagSeed = buildLazySnapshotEtagSeed({
    kind: 'badge-station',
    epoch,
    ids: [station.slug],
    dates: station.sampleDates,
    variant: `${cleanService || 'all'}:${url.search}`,
  });

  logEdgeEvent('badge_station', {stationSlug, service: service ?? 'all'});
  return cachedSvgResponse(request, svg, 200, etagSeed);
};
