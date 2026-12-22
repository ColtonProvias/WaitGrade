import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  isValidSlug,
  loadEdgeAgencies,
  loadEdgeEntityIndex,
  loadEdgeFeedState,
  loadEdgeIndex,
  logEdgeEvent,
  resolveAgencyInEntityIndex,
  safeDecodeParam,
} from '../../../../data/edge.js';
import {loadEdgeAgencyReport} from '../../../../data/edge-storage.js';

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
  const decodedParam = safeDecodeParam(params.feedId);
  const cleanParam = decodedParam.toLowerCase();
  if (!isValidSlug(cleanParam)) {
    return cachedJsonResponse(
      request,
      {error: 'Invalid agency identifier'},
      404,
    );
  }

  const [entityIndex, agencies, feedState] = await Promise.all([
    loadEdgeEntityIndex(request),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
  ]);

  const resolvedAgency = entityIndex
    ? resolveAgencyInEntityIndex(entityIndex, decodedParam)
    : null;
  const directoryMatch = !resolvedAgency
    ? agencies?.feeds.find(
        (f) => f.entityId === cleanParam || f.id === cleanParam,
      )
    : undefined;
  const targetFeedId =
    resolvedAgency?.feedId ?? directoryMatch?.id ?? cleanParam;

  const report = isValidSlug(targetFeedId)
    ? await loadEdgeAgencyReport(request, targetFeedId)
    : null;

  if (!report) {
    if (!entityIndex && !agencies && !(await loadEdgeIndex(request))) {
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
    entityId: report.entityId,
    feedId: report.feedId,
    lines: report.lines.length,
    stations: report.stationCount,
  });

  return cachedJsonResponse(request, {
    ...report,
    ...(mergedHealth ? {health: mergedHealth} : {}),
  });
};
