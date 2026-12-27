import type {APIRoute} from 'astro';
import {
  type StationsSearchParams,
  type StationsSearchResponse,
  encodeStationsCursor,
  filterAndSortStations,
  parseStationsSearchParams,
  resolveAgencyFilterKey,
} from '../../../core/stations-search.js';
import type {ClientSiteIndex, ClientSiteStation} from '../../../core/types.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  loadEdgeClientIndex,
  loadEdgeRegionSearch,
  logEdgeEvent,
} from '../../../data/edge.js';

const REGION_SCAN_BATCH_SIZE = 4;

/** Marks the station directory API endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the stations directory endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

function mergeDeduplicatedStations(
  lists: ReadonlyArray<readonly ClientSiteStation[]>,
): ClientSiteStation[] {
  const byStationId = new Map<string, ClientSiteStation>();
  for (const list of lists) {
    for (const st of list) {
      const stationId = st.id ?? st.slug;
      if (!byStationId.has(stationId)) {
        byStationId.set(stationId, st);
      }
    }
  }
  return Array.from(byStationId.values());
}

async function scanRegionalShardsBounded(
  request: Request,
  clientIndex: ClientSiteIndex,
): Promise<ClientSiteStation[]> {
  const regionEntries = Object.entries(clientIndex.regions ?? {}).sort(
    (a, b) => (b[1]?.stationCount ?? 0) - (a[1]?.stationCount ?? 0),
  );
  const regionKeys = regionEntries.map(([reg]) => reg);
  if (regionKeys.length === 0) {
    return clientIndex.stations;
  }
  const collected: Array<readonly ClientSiteStation[]> = [];
  for (let i = 0; i < regionKeys.length; i += REGION_SCAN_BATCH_SIZE) {
    const batch = regionKeys.slice(i, i + REGION_SCAN_BATCH_SIZE);
    const results = await Promise.all(
      batch.map((reg) => loadEdgeRegionSearch(request, reg)),
    );
    for (const shard of results) {
      if (shard && shard.stations.length > 0) {
        collected.push(shard.stations);
      }
    }
  }
  collected.push(clientIndex.stations);
  return mergeDeduplicatedStations(collected);
}

async function loadBoundedStationPool(
  request: Request,
  clientIndex: ClientSiteIndex,
  params: StationsSearchParams,
): Promise<{pool: readonly ClientSiteStation[]; totalOverride?: number}> {
  if (params.region) {
    const shard = await loadEdgeRegionSearch(request, params.region);
    if (shard) {
      return {pool: shard.stations};
    }
    return {
      pool: clientIndex.stations.filter((st) => st.region === params.region),
    };
  }

  if (params.agency) {
    const canonical = resolveAgencyFilterKey(
      params.agency,
      clientIndex.feedMeta,
    );
    const agencyRegion = canonical
      ? clientIndex.feedMeta?.[canonical]?.region
      : undefined;
    if (
      agencyRegion &&
      agencyRegion !== 'national' &&
      clientIndex.regions?.[agencyRegion]
    ) {
      const shard = await loadEdgeRegionSearch(request, agencyRegion);
      return {pool: shard ? shard.stations : clientIndex.stations};
    }
    return {pool: await scanRegionalShardsBounded(request, clientIndex)};
  }

  const isDefaultBrowse =
    !params.q &&
    !params.mode &&
    params.sort === 'trips' &&
    params.dir === 'desc';
  if (
    isDefaultBrowse &&
    params.offset + params.limit <= clientIndex.stations.length
  ) {
    return {
      pool: clientIndex.stations,
      totalOverride: Math.max(
        clientIndex.totalStationCount,
        clientIndex.stations.length,
      ),
    };
  }

  return {pool: await scanRegionalShardsBounded(request, clientIndex)};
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
  const {pool, totalOverride} = await loadBoundedStationPool(
    request,
    clientIndex,
    parsed,
  );
  const filtered = filterAndSortStations(pool, parsed, feedMeta);
  const total =
    totalOverride !== undefined
      ? Math.max(totalOverride, filtered.length)
      : filtered.length;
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
