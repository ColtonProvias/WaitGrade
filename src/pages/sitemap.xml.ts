import type {APIRoute} from 'astro';
import {SITE_ORIGIN} from '../core/constants.js';
import {isLocalBusOnlyStation} from '../core/station-indexing.js';
import {
  getAgenciesDirectory,
  getAgencyReport,
  getSiteIndex,
} from '../data/local.js';
import {xmlEsc} from '../design-system/tokens.js';

/** Marks the XML sitemap endpoint as prerendered static build output (`/sitemap.xml`). */
export const prerender = true;

const STATIC_SITEMAP_PATHS = [
  '/',
  '/explore',
  '/agencies',
  '/changes',
  '/about',
  '/methodology',
  '/terms',
  '/spec',
  '/design',
  '/near',
] as const;

/**
 * Builds the curated XML sitemap (`sitemap.xml`) containing static pages, `/location/*`,
 * canonical `/agency/<uuid>`, `/line/<uuid>` (via {@link getAgencyReport}),
 * `/station/<uuid>`, and curated `featuredTrips` only (zero combinatorial trip pairs).
 */
export function buildSitemapXml(siteOrigin = SITE_ORIGIN): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  const index = getSiteIndex();
  const agencies = getAgenciesDirectory();
  const parsedGen = Date.parse(index.generatedAt);
  const lastmod = Number.isFinite(parsedGen)
    ? new Date(parsedGen).toISOString().slice(0, 10)
    : undefined;

  const paths: string[] = [...STATIC_SITEMAP_PATHS];

  const locationSlugs = Array.from(
    new Set(
      index.stations
        .map((s) => s.citySlug.trim())
        .filter((slug) => slug.length > 0),
    ),
  ).sort((a, b) => a.localeCompare(b));
  for (const slug of locationSlugs) {
    paths.push(`/location/${encodeURIComponent(slug)}`);
  }

  const sortedFeeds = agencies.feeds
    .filter((f) => f.id.trim().length > 0 && f.entityId.trim().length > 0)
    .slice()
    .sort((a, b) => a.entityId.localeCompare(b.entityId));
  for (const feed of sortedFeeds) {
    const agencyId = feed.entityId.trim();
    paths.push(`/agency/${encodeURIComponent(agencyId)}`);
    const report = getAgencyReport(agencyId);
    if (report) {
      const lineIds = report.lines
        .map((l) => l.entityId.trim())
        .filter((id) => id.length > 0)
        .sort((a, b) => a.localeCompare(b));
      for (const lineId of lineIds) {
        paths.push(`/line/${encodeURIComponent(lineId)}`);
      }
    }
  }

  const stationSlugs = Array.from(
    new Set(
      index.stations
        .filter((s) => !isLocalBusOnlyStation(s))
        .map((s) => s.slug.trim())
        .filter((slug) => slug.length > 0),
    ),
  ).sort((a, b) => a.localeCompare(b));
  for (const slug of stationSlugs) {
    paths.push(`/station/${encodeURIComponent(slug)}`);
  }

  const featuredTripPaths = Array.from(
    new Set(
      index.featuredTrips
        .filter((ft) => ft.originSlug && ft.destSlug)
        .map(
          (ft) =>
            `/trip/${encodeURIComponent(ft.originSlug)}/${encodeURIComponent(ft.destSlug)}`,
        ),
    ),
  ).sort((a, b) => a.localeCompare(b));
  for (const tripPath of featuredTripPaths) {
    paths.push(tripPath);
  }

  const seen = new Set<string>();
  const urlElements: string[] = [];
  for (const path of paths) {
    if (seen.has(path)) {
      continue;
    }
    seen.add(path);
    const loc = xmlEsc(`${cleanOrigin}${path}`);
    const lastmodTag = lastmod ? `<lastmod>${xmlEsc(lastmod)}</lastmod>` : '';
    urlElements.push(`  <url><loc>${loc}</loc>${lastmodTag}</url>`);
  }

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${urlElements.join('\n')}\n` +
    `</urlset>\n`
  );
}

/** Serves the prerendered XML sitemap containing curated indexable WaitGrade URLs. */
export const GET: APIRoute = () =>
  new Response(buildSitemapXml(), {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
