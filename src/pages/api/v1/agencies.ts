import type {APIRoute} from 'astro';
import {PROJECT_DISCLAIMER} from '../../../core/constants.js';
import {
  loadEdgeAgencies,
  loadEdgeFeedState,
  logEdgeEvent,
} from '../../../data/edge.js';
import {mergeFeedHealth} from '../../../data/edge-agency.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../http/edge-http.js';

/** Marks the supported agencies manifest API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/api/v1/agencies`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves derived transit agency metadata, coverage scopes, grade distributions,
 * representative dates, calendar end dates, and live freshness health from `v1/agencies.json`.
 */
export const GET: APIRoute = async ({request}) => {
  const [agencies, feedState] = await Promise.all([
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
  ]);
  if (!agencies) {
    return cachedJsonResponse(
      request,
      {error: 'Agencies manifest unavailable'},
      503,
    );
  }

  const feeds = agencies.feeds.map((feed) => {
    const health = mergeFeedHealth(
      feed.health,
      undefined,
      feedState?.feeds?.[feed.id],
    );
    return health ? {...feed, health} : feed;
  });

  logEdgeEvent('api_agencies', {
    feeds: feeds.length,
    curated: agencies.curated.length,
    regions: agencies.regions.length,
  });

  return cachedJsonResponse(request, {
    ...agencies,
    disclaimer: agencies.disclaimer || PROJECT_DISCLAIMER,
    feeds,
  });
};
