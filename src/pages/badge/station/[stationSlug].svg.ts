import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  logEdgeEvent,
  missingBadgeResponse,
  pickStationSummaryGrades,
  resolveOrEvaluateStationEdge,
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
    return missingBadgeResponse(request, url);
  }

  const service = url.searchParams.get('service');
  const summary = pickStationSummaryGrades(station, service);
  const svg = renderBadgeSvg({
    wd: summary.wd,
    we: summary.we,
    ...parseBadgeQuery(url),
  });

  logEdgeEvent('badge_station', {stationSlug, service: service ?? 'all'});
  return cachedSvgResponse(request, svg);
};
