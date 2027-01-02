import {z} from 'zod/mini';
import type {DisplayGrade, EntityIndex, SiteIndex} from './types.js';

const nonEmptyString = z.string().check(z.minLength(1));

/**
 * `zod/mini` schema for structured feed license metadata.
 *
 * @public
 */
export const feedLicenseSchema = z.object({
  name: nonEmptyString,
  url: z.string(),
  spdx: z.optional(nonEmptyString),
});

/** Compact station-importance entry used in `v1/station-importance.json`. */
export interface StationImportanceEntry {
  isFeatured?: boolean;
  serviceCount: number;
}

/** Sidecar map of featured/multi-service stations stored at `v1/station-importance.json`. */
export interface StationImportanceFile {
  schemaVersion: 1;
  stations: Record<string, StationImportanceEntry>;
}

/** Sidecar list of featured trip keys stored at `v1/featured-trips.json`. */
export interface FeaturedTripsFile {
  schemaVersion: 1;
  keys: string[];
}

/** Compact snapshot metadata stored at `v1/meta.json` (< 50 KB). */
export interface EdgeMeta {
  metaSchemaVersion: number;
  schemaVersion: number;
  transferGraphSchemaVersion: number;
  specVersion: string;
  generatedAt: string;
  contentSha256?: string;
  zipSha256?: string;
  idBucketCount: number;
  idBucketPrefixBits?: number;
  stationCount: number;
  feedMeta: NonNullable<SiteIndex['feedMeta']>;
  curatedMeta?: SiteIndex['curatedMeta'];
  feedGraph?: Record<string, string[]>;
  featuredTripKeys?: string[];
  transferRegions?: string[];
  stationImportance?: Record<string, StationImportanceEntry>;
}

/** One deterministic ID lookup bucket stored at `v1/ids/<hex>.json`. */
export interface IdBucketFile {
  schemaVersion: number;
  bucket: string;
  stations: Record<string, SiteIndex['stations'][number]>;
  stationAliases: Record<string, string>;
  agencies: EntityIndex['agencies'];
  agencyAliases: Record<string, string>;
  lines: EntityIndex['lines'];
  lineAliases: Record<string, string>;
  locations?: EntityIndex['locations'];
  locationAliases?: Record<string, string>;
}

const stationImportanceEntrySchema = z.object({
  isFeatured: z.optional(z.boolean()),
  serviceCount: z.number(),
});

/** `zod/mini` schema for `v1/station-importance.json`. */
export const stationImportanceFileSchema = z.object({
  schemaVersion: z.literal(1),
  stations: z.record(z.string(), stationImportanceEntrySchema),
});

/** `zod/mini` schema for `v1/featured-trips.json`. */
export const featuredTripsFileSchema = z.object({
  schemaVersion: z.literal(1),
  keys: z.array(z.string()),
});

/** `zod/mini` schema for `v1/meta.json`. */
export const edgeMetaSchema = z.object({
  metaSchemaVersion: z.number(),
  schemaVersion: z.number(),
  transferGraphSchemaVersion: z.number(),
  specVersion: nonEmptyString,
  generatedAt: z.string(),
  contentSha256: z.optional(z.string()),
  zipSha256: z.optional(z.string()),
  idBucketCount: z.number(),
  idBucketPrefixBits: z.optional(z.number()),
  stationCount: z.number(),
  feedMeta: z.record(z.string(), z.unknown()),
  curatedMeta: z.optional(z.array(z.unknown())),
  feedGraph: z.optional(z.record(z.string(), z.array(z.string()))),
  featuredTripKeys: z.optional(z.array(z.string())),
  transferRegions: z.optional(z.array(z.string())),
  stationImportance: z.optional(
    z.record(z.string(), stationImportanceEntrySchema),
  ),
});

/** `zod/mini` schema for `v1/ids/<hex>.json`. */
export const idBucketSchema = z.object({
  schemaVersion: z.number(),
  bucket: z.string().check(z.regex(/^[0-9a-f]{2,3}$/)),
  stations: z.record(z.string(), z.unknown()),
  stationAliases: z.record(z.string(), z.string()),
  agencies: z.record(z.string(), z.unknown()),
  agencyAliases: z.record(z.string(), z.string()),
  lines: z.record(z.string(), z.unknown()),
  lineAliases: z.record(z.string(), z.string()),
  locations: z.optional(z.record(z.string(), z.unknown())),
  locationAliases: z.optional(z.record(z.string(), z.string())),
});

/** `zod/mini` schema for `v1/manifest.json`. */
export const snapshotManifestSchema = z.object({
  specVersion: nonEmptyString,
  generatedAt: z.string(),
  files: z.record(
    z.string(),
    z.object({
      sha256: z.string(),
      bytes: z.number(),
    }),
  ),
});

/** `zod/mini` schema for `v1/entity-index.json`. */
export const entityIndexSchema = z.object({
  schemaVersion: z.literal(1),
  agencies: z.record(z.string(), z.unknown()),
  agencyAliases: z.record(z.string(), z.string()),
  lines: z.record(z.string(), z.unknown()),
  lineAliases: z.record(z.string(), z.string()),
  locations: z.optional(z.record(z.string(), z.unknown())),
  locationAliases: z.optional(z.record(z.string(), z.string())),
});

/** `zod/mini` schema for `v1/agencies.json`. */
export const agenciesDirectorySchema = z.object({
  feeds: z.array(z.unknown()),
  regions: z.array(z.unknown()),
  curated: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/changelog.json`. */
export const changelogSchema = z.object({
  schemaVersion: z.literal(1),
  days: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/feed-state.json`. */
export const feedStateSchema = z.object({
  specVersion: z.optional(nonEmptyString),
  feeds: z.record(z.string(), z.unknown()),
});

/** `zod/mini` schema for `v1/geo/index.json`. */
export const geoIndexSchema = z.object({
  regions: z.record(z.string(), z.unknown()),
  zip3ToRegion: z.record(z.string(), z.string()),
  fsa1ToRegions: z.record(z.string(), z.array(z.string())),
  postalPrefixToRegions: z.optional(z.record(z.string(), z.array(z.string()))),
});

/** `zod/mini` schema for `v1/geo/<region>.stops.json`. */
export const geoRegionStopsSchema = z.object({
  region: z.string(),
  stops: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/agencies/<agencyUuid>.json`. */
export const agencyReportSchema = z.object({
  feedId: z.string(),
  feedIds: z.optional(z.array(z.string())),
  lines: z.array(z.unknown()),
});

/** `zod/mini` schema for lazily evaluated line report snapshots (and fixture-only `v1/lines/<lineUuid>.json`). */
export const lineReportSchema = z.object({
  feedId: z.string(),
  lineSlug: z.string(),
  stops: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/client-index.json`. */
export const clientIndexSchema = z.object({
  specVersion: nonEmptyString,
  generatedAt: z.string(),
  totalStationCount: z.number(),
  regions: z.record(z.string(), z.unknown()),
  stations: z.array(z.unknown()),
  featuredTrips: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/index.json`. */
export const siteIndexSchema = z.object({
  specVersion: nonEmptyString,
  generatedAt: z.string(),
  stations: z.array(z.unknown()),
  featuredTrips: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/regions/<region>.search.json`. */
export const regionSearchSchema = z.object({
  specVersion: nonEmptyString,
  region: nonEmptyString,
  stations: z.array(z.unknown()),
});

/** `zod/mini` schema for `v1/locations/<locationUuid>.json`. */
export const locationPageSchema = z.object({
  specVersion: nonEmptyString,
  generatedAt: z.string(),
  entityId: z.optional(nonEmptyString),
  locationSlug: nonEmptyString,
  city: nonEmptyString,
  locode: z.optional(z.string()),
  primaryRegionId: z.optional(z.string()),
  primaryRegionLabel: z.optional(z.string()),
  serviceList: z.array(z.string()),
  stations: z.array(z.unknown()),
});

const DISPLAY_GRADES = [
  'A',
  'B',
  'C',
  'D',
  'F',
  '—',
] as const satisfies readonly DisplayGrade[];

const archiveGradesSchema = z.object({
  hubsWd: z.enum(DISPLAY_GRADES),
  hubsWe: z.enum(DISPLAY_GRADES),
  floorWd: z.enum(DISPLAY_GRADES),
  floorWe: z.enum(DISPLAY_GRADES),
});

/** `zod/mini` schema for the monthly `v1/archive/<YYYY-MM>/summary.json`. */
export const archiveSummarySchema = z.object({
  schemaVersion: z.literal(1),
  month: z.string().check(z.regex(/^\d{4}-(0[1-9]|1[0-2])$/)),
  generatedAt: z.string(),
  agencies: z.record(
    z.string(),
    z.object({
      name: z.string(),
      grades: archiveGradesSchema,
      lines: z.record(z.string(), archiveGradesSchema),
    }),
  ),
});

/** Parsed monthly archive summary. */
export type ArchiveSummary = z.infer<typeof archiveSummarySchema>;
