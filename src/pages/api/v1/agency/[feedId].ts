import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  isValidSlug,
  loadEdgeAgencies,
  loadEdgeFeedState,
  loadEdgeIndex,
  logEdgeEvent,
  safeDecodeParam,
} from '../../../../data/edge.js';
import {loadEdgeAgencyReport} from '../../../../data/edge-storage.js';

/** Marks the per-agency report card JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/agency/[feedId]`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves a precompiled agency report card (`v1/agencies/<feedId>.json`) with merged
 * live freshness health from `v1/feed-state.json` and `v1/agencies.json`.
 */
export const GET: APIRoute = async ({request, params}) => {
  const feedId = safeDecodeParam(params.feedId).toLowerCase();
  if (!isValidSlug(feedId)) {
    return cachedJsonResponse(
      request,
      {error: 'Invalid agency identifier'},
      404,
    );
  }

  const [report, agencies, feedState] = await Promise.all([
    loadEdgeAgencyReport(request, feedId),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
  ]);

  if (!report) {
    if (!agencies && !(await loadEdgeIndex(request))) {
      return cachedJsonResponse(
        request,
        {error: 'Agency report index unavailable'},
        503,
      );
    }
    return cachedJsonResponse(
      request,
      {error: `Agency '${feedId}' report card not found`},
      404,
    );
  }

  const agencyEntry = agencies?.feeds.find((f) => f.id === report.feedId);
  const liveHealth = feedState?.feeds?.[report.feedId];
  const mergedHealth =
    report.health || agencyEntry?.health || liveHealth
      ? {
          ...agencyEntry?.health,
          ...report.health,
          ...liveHealth,
        }
      : undefined;

  logEdgeEvent('api_agency', {
    feedId: report.feedId,
    lines: report.lines.length,
    stations: report.stationCount,
  });

  return cachedJsonResponse(request, {
    ...report,
    ...(mergedHealth ? {health: mergedHealth} : {}),
  });
};
