import type {APIRoute} from 'astro';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeFeedState,
  loadEdgeIndex,
  logEdgeEvent,
} from '../../../data/edge.js';

/** Marks the data sources & provenance API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the data sources endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Serves transit feed provenance, agency terms, snapshot dates, and curated metadata. */
export const GET: APIRoute = async ({request}) => {
  const index = await loadEdgeIndex(request);
  if (!index) {
    return cachedJsonResponse(
      request,
      {error: 'Data sources index unavailable'},
      503,
    );
  }
  const feedState = await loadEdgeFeedState(request);
  const feedMeta = index.feedMeta ?? {};
  const feeds = Object.keys(feedMeta)
    .sort()
    .map((id) => {
      const meta = feedMeta[id];
      const st = feedState?.feeds?.[id];
      return {
        id,
        ...meta,
        ...(st?.updatedAt ? {updatedAt: st.updatedAt} : {}),
        ...(st?.checkedAt ? {checkedAt: st.checkedAt} : {}),
        ...(st?.lastModified ? {lastModified: st.lastModified} : {}),
      };
    });

  const curated = index.curatedMeta ?? [];
  logEdgeEvent('api_sources', {
    feeds: feeds.length,
    curated: curated.length,
  });
  return cachedJsonResponse(request, {
    specVersion: index.specVersion,
    snapshotHorizonDate: index.generatedAt,
    disclaimer:
      'WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by any transit agency. Grades reflect published schedules only, not real-time operations.',
    feeds,
    curated,
  });
};
