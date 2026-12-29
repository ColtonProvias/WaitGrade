import type {RegionId} from './types.js';

/** Canonical agency entry inside `v1/entity-index.json`. */
export interface EntityIndexAgencyEntry {
  feedId: string;
  feedIds?: string[];
  aliases: string[];
}

/** Canonical line entry inside `v1/entity-index.json`. */
export interface EntityIndexLineEntry {
  feedId: string;
  lineSlug: string;
  agencyId: string;
  aliases: string[];
}

/** Canonical location entry inside `v1/entity-index.json` and `v1/ids/<bb>.json`. */
export interface EntityIndexLocationEntry {
  city: string;
  /** Optional lowercase UN/LOCODE display/alias metadata only. */
  locode?: string;
  region?: RegionId;
  aliases: string[];
}

/**
 * Canonical agency, line, and location ID-to-alias lookup manifest (`v1/entity-index.json`)
 * backing opaque `/agency/<uuid>`, `/line/<uuid>`, and `/location/<uuid>` routing and
 * legacy `301` redirects.
 */
export interface EntityIndex {
  schemaVersion: 1;
  agencies: Record<string, EntityIndexAgencyEntry>;
  agencyAliases: Record<string, string>;
  lines: Record<string, EntityIndexLineEntry>;
  lineAliases: Record<string, string>;
  locations?: Record<string, EntityIndexLocationEntry>;
  locationAliases?: Record<string, string>;
}
