import {isValidSlug} from '../core/api-param-schemas.js';
import type {
  AgenciesDirectoryData,
  AgencyDirectoryEntry,
  AgencyReportHealth,
  AgencyReportSnapshot,
} from '../core/types.js';
import {loadEdgeAgencyReport, type EdgeFeedStateEntry} from './edge-storage.js';
import {
  loadEdgeAgencies,
  loadEdgeFeedState,
  loadEdgeMeta,
  resolveEdgeAgency,
} from './edge.js';

/** Result returned by {@link resolveEdgeAgencyReportWithHealth}. */
export interface EdgeAgencyReportResolution {
  report: AgencyReportSnapshot | null;
  resolvedAgency: Awaited<ReturnType<typeof resolveEdgeAgency>>;
  canonicalEntityId: string | undefined;
  targetFeedId: string;
  feedEntry: AgencyDirectoryEntry | undefined;
  agencies: AgenciesDirectoryData | null;
  meta: Awaited<ReturnType<typeof loadEdgeMeta>>;
  isDataUnavailable: boolean;
}

/**
 * Merges base directory health, precompiled report health, and live feed-state
 * health entries in ascending precedence order. Returns `undefined` when none
 * are present.
 */
export function mergeFeedHealth(
  base?: AgencyReportHealth,
  reportHealth?: AgencyReportHealth,
  liveHealth?: EdgeFeedStateEntry,
): AgencyReportHealth | undefined {
  if (!base && !reportHealth && !liveHealth) {
    return undefined;
  }
  return {
    ...base,
    ...reportHealth,
    ...liveHealth,
  };
}

/**
 * Resolves an agency by canonical UUID or legacy feed slug, loads its report
 * card, and merges directory + report + live feed-state freshness health.
 */
export async function resolveEdgeAgencyReportWithHealth(
  request: Request,
  decodedParam: string,
): Promise<EdgeAgencyReportResolution> {
  const cleanParam = decodedParam.toLowerCase();
  const [resolvedAgency, agencies, feedState, meta] = await Promise.all([
    decodedParam
      ? resolveEdgeAgency(request, decodedParam)
      : Promise.resolve(null),
    loadEdgeAgencies(request),
    loadEdgeFeedState(request),
    loadEdgeMeta(request),
  ]);

  const directoryMatch =
    !resolvedAgency && cleanParam
      ? agencies?.feeds.find(
          (f) => f.entityId === cleanParam || f.id === cleanParam,
        )
      : undefined;
  const canonicalEntityId =
    resolvedAgency?.entityId ?? directoryMatch?.entityId;
  const targetFeedId =
    resolvedAgency?.feedId ?? directoryMatch?.id ?? cleanParam;

  const rawReport =
    canonicalEntityId && isValidSlug(canonicalEntityId)
      ? await loadEdgeAgencyReport(request, canonicalEntityId)
      : null;

  const feedEntry = rawReport
    ? agencies?.feeds.find((f) => f.id === rawReport.feedId)
    : undefined;
  const liveHealth = rawReport
    ? feedState?.feeds?.[rawReport.feedId]
    : undefined;
  const mergedHealth = rawReport
    ? mergeFeedHealth(feedEntry?.health, rawReport.health, liveHealth)
    : undefined;
  const report = rawReport
    ? {
        ...rawReport,
        ...(mergedHealth ? {health: mergedHealth} : {}),
      }
    : null;

  const isDataUnavailable =
    meta === null && agencies === null && !resolvedAgency;

  return {
    report,
    resolvedAgency,
    canonicalEntityId,
    targetFeedId,
    feedEntry,
    agencies,
    meta,
    isDataUnavailable,
  };
}
