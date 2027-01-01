import regionMetaJson from './region-meta.json';
import type {RegionId} from './types.js';

/** Active WaitGrade grading and snapshot schema version. */
export const SPEC_VERSION = '0.4' as const;

/** HTTP response header identifying the WaitGrade specification version. */
export const SPEC_HEADER_NAME = 'X-WaitGrade-Spec';

/** Canonical public HTTPS origin used for SEO canonical links, OG tags, and embed URLs. */
export const SITE_ORIGIN = 'https://waitgrade.org';

/** Default Cache-Control header applied to successful edge API, badge, OG, and SSR responses. */
export const EDGE_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';

/** Edge CDN Cache-Control header enabling 24h edge caching with 7d stale-while-revalidate. */
export const EDGE_CDN_CACHE_CONTROL =
  'public, max-age=86400, stale-while-revalidate=604800';

/** Browser and shared-cache Cache-Control header for snapshot-backed SSR HTML pages. */
export const EDGE_PAGE_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';

/** Cache-Control header for permanent canonical 301 redirects. */
export const EDGE_REDIRECT_CACHE_CONTROL = 'public, max-age=86400';

/** Strict Content-Security-Policy sandbox applied to SVG badge responses. */
export const EDGE_SVG_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** Baseline Content-Security-Policy for HTML pages: no plugin content, no off-site `<base>`. */
export const HTML_CSP = "object-src 'none'; base-uri 'self'";

/**
 * Permissions-Policy for HTML pages: geolocation stays available to the site for "Use my
 * location", and the camera, microphone, payment, and USB APIs, which it never uses, are off.
 */
export const HTML_PERMISSIONS_POLICY =
  'camera=(), geolocation=(self), microphone=(), payment=(), usb=()';

/** X-Robots-Tag directive applied to API and SVG badge responses. */
export const ROBOTS_NOINDEX_NOFOLLOW = 'noindex, nofollow';

/** X-Robots-Tag directive applied to non-featured, 404, and 503 HTML page responses. */
export const ROBOTS_NOINDEX_FOLLOW = 'noindex, follow';

/** Number of minutes in a standard 24-hour service day. */
export const MINUTES_PER_DAY = 1440;

/** Mandatory independence and timetable-scope disclaimer surfaced on APIs and provenance pages. */
export const PROJECT_DISCLAIMER =
  'WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by any transit agency. Grades reflect published schedules only, not real-time operations.';

/** ISO-3166 country code assigned to each canonical WaitGrade region. */
export type RegionCountry = string;

/** Display descriptor for a WaitGrade geographic region filter bucket. */
export interface RegionSpec {
  readonly id: RegionId;
  readonly label: string;
  readonly country: RegionCountry;
  readonly order: number;
}

/**
 * Canonical CUE-derived metadata registry keyed by {@link RegionId}.
 */
export const REGION_META: Readonly<Record<string, Omit<RegionSpec, 'id'>>> =
  regionMetaJson as Readonly<Record<string, Omit<RegionSpec, 'id'>>>;

/**
 * Canonical ordered registry of geographic regions exposed in station directories
 * and prerendered seed bundles.
 */
export const REGIONS: readonly RegionSpec[] = (
  Object.entries(REGION_META) as Array<[RegionId, Omit<RegionSpec, 'id'>]>
)
  .map(([id, meta]) => ({id, ...meta}))
  .sort((a, b) => a.order - b.order);

/** Ordered list of canonical WaitGrade region identifiers matching {@link REGIONS}. */
export const REGION_IDS: readonly RegionId[] = REGIONS.map((r) => r.id);
