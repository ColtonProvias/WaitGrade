import type {APIRoute} from 'astro';
import {parseAgencyApiParams} from '../../../../core/api-param-schemas.js';
import {hasEdgeSnapshotMeta, logEdgeEvent} from '../../../../data/edge.js';
import {resolveEdgeAgencyReportWithHealth} from '../../../../data/edge-agency.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../../http/edge-http.js';

/** Marks the per-agency report card JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/agency/[feedId]`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves a precompiled agency report card (`v1/agencies/<feedId>.json`) accepting
 * both canonical agency UUIDs and legacy feed slugs, with merged live freshness
 * health from `v1/feed-state.json` and `v1/agencies.json`.
 */
export const GET: APIRoute = async ({request, params}) => {
  const parsed = parseAgencyApiParams(params.feedId);
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  const cleanParam = parsed.feedId;

  const {report, agencies, meta} = await resolveEdgeAgencyReportWithHealth(
    request,
    cleanParam,
  );

  if (!report) {
    if (!meta && !agencies && !(await hasEdgeSnapshotMeta(request))) {
      return cachedJsonResponse(
        request,
        {error: 'Agency report index unavailable'},
        503,
      );
    }
    return cachedJsonResponse(
      request,
      {error: `Agency '${cleanParam}' report card not found`},
      404,
    );
  }

  logEdgeEvent('api_agency', {
    entityId: report.entityId,
    feedId: report.feedId,
    lines: report.lines.length,
    stations: report.stationCount,
  });

  return cachedJsonResponse(request, report);
};
