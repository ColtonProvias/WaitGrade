import type {RegionId} from './types.js';

/** Active WaitGrade grading and snapshot schema version. */
export const SPEC_VERSION = '0.3' as const;

/** HTTP response header identifying the WaitGrade specification version. */
export const SPEC_HEADER_NAME = 'X-WaitGrade-Spec';

/** Canonical public HTTPS origin used for SEO canonical links, OG tags, and embed URLs. */
export const SITE_ORIGIN = 'https://waitgrade.org';

/** Default browser Cache-Control header applied to successful edge API, badge, and SSR responses. */
export const EDGE_CACHE_CONTROL =
  'public, max-age=3600, stale-while-revalidate=86400';

/** Edge CDN Cache-Control header enabling 24h edge caching with 7d stale-while-revalidate. */
export const EDGE_CDN_CACHE_CONTROL =
  'public, max-age=86400, stale-while-revalidate=604800';

/** Cache-Control header for permanent canonical 301 redirects. */
export const EDGE_REDIRECT_CACHE_CONTROL = 'public, max-age=86400';

/** Strict Content-Security-Policy sandbox applied to SVG badge responses. */
export const EDGE_SVG_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** Number of minutes in a standard 24-hour service day. */
export const MINUTES_PER_DAY = 1440;

/** Mandatory independence and timetable-scope disclaimer surfaced on APIs and provenance pages. */
export const PROJECT_DISCLAIMER =
  'WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by any transit agency. Grades reflect published schedules only, not real-time operations.';

/** Display descriptor for a WaitGrade geographic region filter bucket. */
export interface RegionSpec {
  readonly id: RegionId;
  readonly label: string;
}

/**
 * Canonical ordered registry of geographic regions exposed in station directories
 * and prerendered seed bundles.
 */
export const REGIONS: readonly RegionSpec[] = [
  {id: 'nyc', label: 'NYC Metro'},
  {id: 'bay-area', label: 'Bay Area'},
  {id: 'chicago', label: 'Chicago'},
  {id: 'boston', label: 'Boston'},
  {id: 'dc-baltimore', label: 'DC–Baltimore'},
  {id: 'philadelphia', label: 'Philadelphia'},
  {id: 'los-angeles', label: 'Los Angeles'},
  {id: 'toronto', label: 'Toronto'},
  {id: 'seattle', label: 'Seattle'},
  {id: 'montreal', label: 'Montreal'},
  {id: 'national', label: 'US National'},
  {id: 'japan', label: 'Japan'},
];

/** Ordered list of canonical WaitGrade region identifiers matching {@link REGIONS}. */
export const REGION_IDS: readonly RegionId[] = REGIONS.map((r) => r.id);
