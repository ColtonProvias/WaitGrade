import type {APIRoute} from 'astro';
import {
  type StationsSearchParams,
  type StationsSearchResponse,
  encodeStationsCursor,
  filterAndSortIndexedStations,
  parseStationsSearchParams,
  resolveAgencyFilterKey,
} from '../../../core/stations-search.js';
import type {ClientSiteIndex, ClientSiteStation} from '../../../core/types.js';
import {
  loadEdgeClientIndex,
  loadEdgeRegionSearch,
  logEdgeEvent,
} from '../../../data/edge.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
} from '../../../http/edge-http.js';
import {
  getIndexedStations,
  loadMergedStationPool,
  mergeDeduplicatedIndexedStations,
} from '../../../data/stations-pool.js';

/** Marks the station directory API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the stations directory endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

async function resolveFilteredStations(
  request: Request,
  clientIndex: ClientSiteIndex,
  params: StationsSearchParams,
): Promise<readonly ClientSiteStation[]> {
  const feedMeta = clientIndex.feedMeta ?? {};

  if (params.region) {
    const shard = await loadEdgeRegionSearch(request, params.region);
    const pool = getIndexedStations(
      shard
        ? shard.stations
        : clientIndex.stations.filter((st) => st.region === params.region),
    );
    return filterAndSortIndexedStations(pool, params, feedMeta);
  }

  if (params.agency) {
    const canonical = resolveAgencyFilterKey(params.agency, feedMeta);
    const feedRegions = canonical ? feedMeta[canonical]?.regions : undefined;
    if (
      Array.isArray(feedRegions) &&
      feedRegions.length > 0 &&
      clientIndex.regions &&
      feedRegions.every((r) => Boolean(clientIndex.regions?.[r]))
    ) {
      const shards = await Promise.all(
        feedRegions.map((r) => loadEdgeRegionSearch(request, r)),
      );
      if (feedRegions.length === 1) {
        const pool = getIndexedStations(
          shards[0] ? shards[0].stations : clientIndex.stations,
        );
        return filterAndSortIndexedStations(pool, params, feedMeta);
      }
      const hasMissingShard = shards.some((shard) => !shard);
      const collected = shards
        .filter((s): s is NonNullable<typeof s> =>
          Boolean(s && s.stations.length > 0),
        )
        .map((s) => getIndexedStations(s.stations));
      if (hasMissingShard || collected.length === 0) {
        collected.push(getIndexedStations(clientIndex.stations));
      }
      const pool =
        collected.length === 1
          ? collected[0]
          : mergeDeduplicatedIndexedStations(collected);
      return filterAndSortIndexedStations(pool, params, feedMeta);
    }
    // Missing/incomplete feedMeta.regions falls back to the merged pool for pre-refresh snapshots and national/unknown agencies.
    const merged = await loadMergedStationPool(request, clientIndex);
    return filterAndSortIndexedStations(merged.entries, params, feedMeta);
  }

  const isDefaultBrowse =
    !params.q &&
    !params.mode &&
    params.sort === 'trips' &&
    params.dir === 'desc';
  const merged = await loadMergedStationPool(request, clientIndex);
  if (isDefaultBrowse) {
    return merged.byTripsDesc;
  }
  return filterAndSortIndexedStations(merged.entries, params, feedMeta);
}

/** Serves the paginated, bounded WaitGrade station search API payload. */
export const GET: APIRoute = async ({request}) => {
  const parsed = parseStationsSearchParams(new URL(request.url));
  if (!parsed.ok) {
    return cachedJsonResponse(request, {error: parsed.error}, 400);
  }

  const clientIndex = await loadEdgeClientIndex(request);
  if (!clientIndex) {
    return cachedJsonResponse(
      request,
      {error: 'Station index unavailable'},
      503,
    );
  }

  const feedMeta = clientIndex.feedMeta ?? {};
  const curatedMeta = clientIndex.curatedMeta ?? [];
  const filtered = await resolveFilteredStations(request, clientIndex, parsed);
  const total = filtered.length;
  const stations = filtered.slice(parsed.offset, parsed.offset + parsed.limit);
  const hasMore = parsed.offset + stations.length < total;
  const nextCursor = hasMore
    ? encodeStationsCursor(parsed.offset + stations.length)
    : null;

  logEdgeEvent('api_stations', {
    count: stations.length,
    total,
    region: parsed.region ?? null,
    hasQuery: Boolean(parsed.q),
  });

  const payload: StationsSearchResponse = {
    specVersion: clientIndex.specVersion,
    generatedAt: clientIndex.generatedAt,
    region: parsed.region ?? null,
    query: parsed.q,
    mode: parsed.mode ?? null,
    agency: parsed.agency ?? null,
    total,
    limit: parsed.limit,
    offset: parsed.offset,
    hasMore,
    nextCursor,
    feedMeta,
    curatedMeta,
    stations,
  };
  return cachedJsonResponse(request, payload);
};
