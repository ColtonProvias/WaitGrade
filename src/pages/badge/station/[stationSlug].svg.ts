import type {APIRoute} from 'astro';
import {
  cachedSvgResponse,
  corsPreflightResponse,
  logEdgeEvent,
  pickStationSummaryGrades,
  resolveOrEvaluateStationEdge,
} from '../../../data/edge.js';
import {renderBadgeSvg} from '../../../design-system/badge.js';
import {parseBadgeQuery} from '../custom.svg.js';

/** Marks the station SVG badge endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for station SVG badges. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Renders an edge-cached WaitGrade SVG badge summarizing a station hub. */
export const GET: APIRoute = async ({request, params, url}) => {
  const stationSlug = (params.stationSlug ?? '').trim().toLowerCase();
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    const svg = renderBadgeSvg({wd: '—', we: '—', ...parseBadgeQuery(url)});
    return cachedSvgResponse(request, svg, 404);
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
