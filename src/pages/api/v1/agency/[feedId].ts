import type {APIRoute} from 'astro';
import {parseAgencyApiParams} from '../../../../core/api-param-schemas.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  hasEdgeSnapshotMeta,
  isValidSlug,
  loadEdgeAgencies,
  loadEdgeFeedState,
  loadEdgeMeta,
  logEdgeEvent,
  resolveEdgeAgency,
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
  const parsed = parseAgencyApiParams(params.feedId);
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }
  const cleanParam = parsed.feedId;

  const [resolvedAgency, agencies, feedState, meta] = await Promise.all([
    resolveEdgeAgency(request, cleanParam),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
    loadEdgeMeta(request),
  ]);

  const directoryMatch = !resolvedAgency
    ? agencies?.feeds.find(
        (f) => f.entityId === cleanParam || f.id === cleanParam,
      )
    : undefined;
  const canonicalEntityId =
    resolvedAgency?.entityId ?? directoryMatch?.entityId;

  const report =
    canonicalEntityId && isValidSlug(canonicalEntityId)
      ? await loadEdgeAgencyReport(request, canonicalEntityId)
      : null;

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
