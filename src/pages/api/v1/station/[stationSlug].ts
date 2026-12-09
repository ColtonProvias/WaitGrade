import type {APIRoute} from 'astro';
import {TIER_ORDER, displayGradeRank} from '../../../../core/tiers.js';
import type {DistanceTier, TierWinner} from '../../../../core/types.js';
import {
  cachedJsonResponse,
  corsPreflightResponse,
  logEdgeEvent,
  resolveOrEvaluateStationEdge,
} from '../../../../data/edge.js';

/** Marks the station JSON endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the station JSON endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns station convenience metrics, optionally filtered by service operator. */
export const GET: APIRoute = async ({request, params, url}) => {
  const stationSlug = (params.stationSlug ?? '').trim().toLowerCase();
  const station = await resolveOrEvaluateStationEdge(request, stationSlug);
  if (!station) {
    return cachedJsonResponse(
      request,
      {error: `Station '${stationSlug}' not found`},
      404,
    );
  }

  const service = (url.searchParams.get('service') ?? '').trim().toLowerCase();
  if (service && service !== 'all') {
    const filtered = station.destinations.filter(
      (d) =>
        d.operatorSlug.toLowerCase() === service ||
        d.operator.toLowerCase() === service,
    );
    const filteredServices = station.services.filter(
      (s) =>
        s.slug.toLowerCase() === service || s.name.toLowerCase() === service,
    );
    const allowedOperatorNames = new Set<string>([
      service,
      ...filteredServices.map((s) => s.name.toLowerCase()),
      ...filtered.map((d) => d.operator.toLowerCase()),
    ]);
    const filteredSampleDates: Record<string, string> = {};
    for (const [k, v] of Object.entries(station.sampleDates)) {
      if (allowedOperatorNames.has(k.toLowerCase())) {
        filteredSampleDates[k] = v;
      }
    }
    const filteredBestByTier: Record<DistanceTier, TierWinner | null> = {
      Urban: null,
      Regional: null,
      'Inter-City': null,
      'Long-Distance': null,
    };
    for (const tier of TIER_ORDER) {
      const tierRows = filtered.filter((d) => d.tier === tier);
      if (tierRows.length === 0) {
        continue;
      }
      const operating = tierRows.filter((d) => d.wdGrade !== '—');
      const pool = operating.length > 0 ? operating : tierRows;
      const best = [...pool].sort(
        (a, b) =>
          displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
          displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
          (a.wdHEff ?? Number.POSITIVE_INFINITY) -
            (b.wdHEff ?? Number.POSITIVE_INFINITY),
      )[0];
      filteredBestByTier[tier] = {
        route: best.routeLabel ?? best.operator,
        destination: best.destName,
        mode: best.mode,
        wdGrade: best.wdGrade,
        wdHEff: best.wdHEff,
        weGrade: best.weGrade,
        weHEff: best.weHEff,
      };
    }
    const filteredServiceLines = station.serviceLines?.filter(
      (l) =>
        l.operatorSlug.toLowerCase() === service ||
        l.operator.toLowerCase() === service,
    );

    logEdgeEvent('api_station', {stationSlug, service, rows: filtered.length});
    return cachedJsonResponse(request, {
      ...station,
      services: filteredServices,
      sampleDates: filteredSampleDates,
      bestByTier: filteredBestByTier,
      ...(filteredServiceLines ? {serviceLines: filteredServiceLines} : {}),
      activeServiceFilter: service,
      destinations: filtered,
    });
  }

  logEdgeEvent('api_station', {
    stationSlug,
    service: 'all',
    rows: station.destinations.length,
  });
  return cachedJsonResponse(request, station);
};
