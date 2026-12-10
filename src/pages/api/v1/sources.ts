import type {APIRoute} from 'astro';
import {PROJECT_DISCLAIMER} from '../../../core/constants.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeAgencies,
  loadEdgeFeedState,
  loadEdgeIndex,
  logEdgeEvent,
} from '../../../data/edge.js';

/** Marks the data sources & provenance API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the data sources endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves transit feed provenance, agency terms, snapshot dates, and curated metadata.
 * Preserves legacy `v1/sources` contract fields while merging derived agency coverage and metrics.
 */
export const GET: APIRoute = async ({request}) => {
  const [index, agencies, feedState] = await Promise.all([
    loadEdgeIndex(request),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
  ]);
  if (!index) {
    return cachedJsonResponse(
      request,
      {error: 'Data sources index unavailable'},
      503,
    );
  }
  const agencyById = new Map(
    (agencies?.feeds ?? []).map((entry) => [entry.id, entry]),
  );
  const feedMeta = index.feedMeta ?? {};
  const feeds = Object.keys(feedMeta)
    .sort()
    .map((id) => {
      const meta = feedMeta[id];
      const agency = agencyById.get(id);
      const st = feedState?.feeds?.[id];
      const mergedHealth =
        agency?.health || st
          ? {
              ...agency?.health,
              ...(st ?? {}),
            }
          : undefined;
      const updatedAt = mergedHealth?.updatedAt;
      const checkedAt = mergedHealth?.checkedAt;
      const lastModified = mergedHealth?.lastModified;
      return {
        id,
        ...meta,
        ...(agency
          ? {
              operatorGroup: agency.operatorGroup,
              websiteUrl: agency.websiteUrl,
              coverage: agency.coverage,
              modes: agency.modes,
              stationCount: agency.stationCount,
              routeCount: agency.routeCount,
              weekdayTripCount: agency.weekdayTripCount,
              featuredCorridorCount: agency.featuredCorridorCount,
              gradeDistribution: agency.gradeDistribution,
              calendarEndDate: agency.calendarEndDate,
            }
          : {}),
        ...(mergedHealth ? {health: mergedHealth} : {}),
        ...(updatedAt ? {updatedAt} : {}),
        ...(checkedAt ? {checkedAt} : {}),
        ...(lastModified ? {lastModified} : {}),
      };
    });

  const curated = agencies?.curated?.length
    ? agencies.curated
    : (index.curatedMeta ?? []);
  logEdgeEvent('api_sources', {
    feeds: feeds.length,
    curated: curated.length,
  });
  return cachedJsonResponse(request, {
    specVersion: index.specVersion,
    snapshotHorizonDate: index.generatedAt,
    disclaimer: PROJECT_DISCLAIMER,
    ...(agencies ? {totals: agencies.totals, regions: agencies.regions} : {}),
    feeds,
    curated,
  });
};
