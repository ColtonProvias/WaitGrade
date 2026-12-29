import type {APIRoute} from 'astro';
import {loadEdgeChangelog, logEdgeEvent} from '../../../data/edge.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../http/edge-http.js';

/** Marks the rolling 7-day changelog API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/changes`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves the rolling 7-day WaitGrade schedule and grade changelog manifest (`v1/changelog.json`)
 * with edge-cached JSON, CORS, spec version, and ETag 304 negotiation headers.
 */
export const GET: APIRoute = async ({request}) => {
  const changelog = await loadEdgeChangelog(request);
  if (!changelog) {
    return cachedJsonResponse(request, {error: 'Changelog unavailable'}, 503);
  }

  logEdgeEvent('api_changes', {
    days: changelog.days.length,
    upgrades: changelog.summary.upgrades,
    downgrades: changelog.summary.downgrades,
    coverageChanges: changelog.summary.coverageChanges,
  });

  return cachedJsonResponse(request, changelog);
};
