import type {APIRoute} from 'astro';
import {PROJECT_DISCLAIMER} from '../../../core/constants.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeAgencies,
  loadEdgeFeedState,
  loadEdgeIndex,
  loadEdgeMeta,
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
  const [meta, agencies, feedState] = await Promise.all([
    loadEdgeMeta(request),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
  ]);
  const snapshot = meta ?? (await loadEdgeIndex(request));
  if (!snapshot) {
    return cachedJsonResponse(
      request,
      {error: 'Data sources index unavailable'},
      503,
    );
  }
  const agencyById = new Map(
    (agencies?.feeds ?? []).map((entry) => [entry.id, entry]),
  );
  const feedMeta = snapshot.feedMeta ?? {};
  const feeds = Object.keys(feedMeta)
    .sort()
    .map((id) => {
      const fm = feedMeta[id];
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
      const license =
        agency?.license ??
        fm.license ??
        (agency ? {name: agency.licenseName, url: agency.termsUrl} : undefined);
      const attribution =
        agency?.attribution ??
        fm.attribution ??
        agency?.attributionText ??
        fm.attributionText;
      return {
        id,
        ...fm,
        ...(license !== undefined ? {license} : {}),
        ...(attribution !== undefined ? {attribution} : {}),
        ...(agency
          ? {
              operatorGroup: agency.operatorGroup,
              websiteUrl: agency.websiteUrl,
              agencyUrl: agency.agencyUrl,
              termsUrl: agency.termsUrl,
              licenseName: agency.licenseName,
              attributionText: agency.attributionText,
              ...(agency.requiredDisclaimer !== undefined
                ? {requiredDisclaimer: agency.requiredDisclaimer}
                : {}),
              ...(agency.sourceUrl !== undefined
                ? {sourceUrl: agency.sourceUrl}
                : {}),
              ...(agency.hostProvider !== undefined
                ? {hostProvider: agency.hostProvider}
                : {}),
              ...(agency.publicCommentUrl !== undefined
                ? {publicCommentUrl: agency.publicCommentUrl}
                : {}),
              ...(agency.publicCommentLabel !== undefined
                ? {publicCommentLabel: agency.publicCommentLabel}
                : {}),
              ...(agency.riderAdvocacyUrl !== undefined
                ? {riderAdvocacyUrl: agency.riderAdvocacyUrl}
                : {}),
              ...(agency.riderAdvocacyLabel !== undefined
                ? {riderAdvocacyLabel: agency.riderAdvocacyLabel}
                : {}),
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
    : (snapshot.curatedMeta ?? []);
  logEdgeEvent('api_sources', {
    feeds: feeds.length,
    curated: curated.length,
  });
  return cachedJsonResponse(request, {
    specVersion: snapshot.specVersion,
    snapshotHorizonDate: snapshot.generatedAt,
    disclaimer: PROJECT_DISCLAIMER,
    ...(agencies ? {totals: agencies.totals, regions: agencies.regions} : {}),
    feeds,
    curated,
  });
};
