import type { APIRoute } from "astro";
import {
  cachedSvgResponse,
  logEdgeEvent,
  pickTierFromTrip,
  resolveOrEvaluateRawOdEdge,
} from "../../../../../data/edge.js";
import { renderBadgeSvg } from "../../../../../design-system/badge.js";
import { parseBadgeQuery } from "../../../custom.svg.js";

export const prerender = false;

export const GET: APIRoute = async ({ request, params, url }) => {
  const agency = params.agency ?? "";
  const rawOrigin = params.origin ?? "";
  const rawDest = params.dest ?? "";
  const trip = await resolveOrEvaluateRawOdEdge(request, agency, rawOrigin, rawDest);
  const originSlug = trip?.originSlug ?? rawOrigin;
  const destSlug = trip?.destSlug ?? rawDest;
  if (!trip) {
    const svg = renderBadgeSvg({ wd: "—", we: "—", ...parseBadgeQuery(url) });
    return cachedSvgResponse(request, svg, 404);
  }

  const service = url.searchParams.get("service") ?? agency;
  const tier = pickTierFromTrip(trip, service) ?? trip.combined;
  const svg = renderBadgeSvg({
    wd: tier.summary.weekdayGrade,
    we: tier.summary.weekendGrade,
    ...parseBadgeQuery(url),
  });

  logEdgeEvent("badge_od_alias", { agency, originSlug, destSlug });
  return cachedSvgResponse(request, svg);
};
