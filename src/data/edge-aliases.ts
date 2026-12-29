import type {
  EntityIndex,
  EntityIndexLocationEntry,
  SiteIndex,
} from '../core/types.js';

/** Resolved canonical agency record from {@link EntityIndex}. */
export interface ResolvedAgencyEntity {
  entityId: string;
  feedId: string;
  feedIds?: string[];
  aliases: string[];
  /** `true` only when the input matched the exact lowercase canonical `entityId`. */
  isCanonicalMatch: boolean;
}

/** Resolved canonical line record from {@link EntityIndex}. */
export interface ResolvedLineEntity {
  entityId: string;
  feedId: string;
  lineSlug: string;
  agencyId: string;
  aliases: string[];
  /** `true` only when the input matched the exact lowercase canonical `entityId`. */
  isCanonicalMatch: boolean;
}

/** Resolved canonical location record from {@link EntityIndex}. */
export interface ResolvedLocationEntity {
  entityId: string;
  city: string;
  locode?: string;
  region?: EntityIndexLocationEntry['region'];
  aliases: string[];
  /** `true` only when the input matched the exact lowercase canonical `entityId`. */
  isCanonicalMatch: boolean;
}

/**
 * Resolves a canonical station UUID, legacy slug, or configured alias
 * (`index.stations[].aliases`) against `SiteIndex`. Returns `null` when empty
 * or unmatched.
 */
export function resolveStationInIndex(
  index: SiteIndex,
  raw: string,
): SiteIndex['stations'][number] | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  const exact = index.stations.find((s) => s.slug === clean || s.id === clean);
  if (exact) {
    return exact;
  }
  return (
    index.stations.find((s) =>
      s.aliases?.some((alias) => alias.toLowerCase() === clean),
    ) ?? null
  );
}

/**
 * Resolves a canonical agency UUID or legacy feed/alias identifier against
 * `EntityIndex`. Returns `null` when empty or unmatched.
 */
export function resolveAgencyInEntityIndex(
  entityIndex: EntityIndex,
  raw: string,
): ResolvedAgencyEntity | null {
  const trimmed = raw.trim();
  const clean = trimmed.toLowerCase();
  if (!clean) {
    return null;
  }
  const direct = entityIndex.agencies[clean];
  if (direct) {
    return {
      entityId: clean,
      feedId: direct.feedId,
      ...(direct.feedIds !== undefined ? {feedIds: direct.feedIds} : {}),
      aliases: direct.aliases,
      isCanonicalMatch: trimmed === clean,
    };
  }
  const aliasTarget = entityIndex.agencyAliases[clean];
  if (aliasTarget) {
    const entry = entityIndex.agencies[aliasTarget];
    if (entry) {
      return {
        entityId: aliasTarget,
        feedId: entry.feedId,
        ...(entry.feedIds !== undefined ? {feedIds: entry.feedIds} : {}),
        aliases: entry.aliases,
        isCanonicalMatch: false,
      };
    }
  }
  for (const [entityId, entry] of Object.entries(entityIndex.agencies)) {
    if (
      entry.feedId.toLowerCase() === clean ||
      (entry.feedIds ?? []).some((fid) => fid.toLowerCase() === clean) ||
      entry.aliases.some((alias) => alias.toLowerCase() === clean)
    ) {
      return {
        entityId,
        feedId: entry.feedId,
        ...(entry.feedIds !== undefined ? {feedIds: entry.feedIds} : {}),
        aliases: entry.aliases,
        isCanonicalMatch: false,
      };
    }
  }
  return null;
}

/**
 * Resolves a canonical line UUID (single-arg form) or legacy `(feedId, lineSlug)`
 * pair (two-arg form, also supporting an agency UUID in the first position)
 * against `EntityIndex`. Returns `null` when empty or unmatched.
 */
export function resolveLineInEntityIndex(
  entityIndex: EntityIndex,
  rawIdOrFeed: string,
  rawLineSlug?: string,
): ResolvedLineEntity | null {
  if (rawLineSlug === undefined) {
    const trimmed = rawIdOrFeed.trim();
    const clean = trimmed.toLowerCase();
    if (!clean) {
      return null;
    }
    const direct = entityIndex.lines[clean];
    if (direct) {
      return {
        entityId: clean,
        feedId: direct.feedId,
        lineSlug: direct.lineSlug,
        agencyId: direct.agencyId,
        aliases: direct.aliases,
        isCanonicalMatch: trimmed === clean,
      };
    }
    const aliasTarget = entityIndex.lineAliases[clean];
    if (aliasTarget) {
      const entry = entityIndex.lines[aliasTarget];
      if (entry) {
        return {
          entityId: aliasTarget,
          feedId: entry.feedId,
          lineSlug: entry.lineSlug,
          agencyId: entry.agencyId,
          aliases: entry.aliases,
          isCanonicalMatch: false,
        };
      }
    }
    return null;
  }

  const cleanFeed = rawIdOrFeed.trim().toLowerCase();
  const cleanLine = rawLineSlug.trim().toLowerCase();
  if (!cleanFeed || !cleanLine) {
    return null;
  }
  const resolvedAgency = resolveAgencyInEntityIndex(entityIndex, cleanFeed);
  const agencyFeeds = resolvedAgency
    ? (resolvedAgency.feedIds?.length
        ? resolvedAgency.feedIds
        : [resolvedAgency.feedId]
      ).map((fid) => fid.trim().toLowerCase())
    : [];
  const feedCandidates = Array.from(new Set([cleanFeed, ...agencyFeeds]));

  for (const feed of feedCandidates) {
    const aliasKey = `${feed}/${cleanLine}`;
    const aliasTarget = entityIndex.lineAliases[aliasKey];
    if (aliasTarget) {
      const entry = entityIndex.lines[aliasTarget];
      if (entry) {
        return {
          entityId: aliasTarget,
          feedId: entry.feedId,
          lineSlug: entry.lineSlug,
          agencyId: entry.agencyId,
          aliases: entry.aliases,
          isCanonicalMatch: false,
        };
      }
    }
  }

  for (const [entityId, entry] of Object.entries(entityIndex.lines)) {
    if (
      feedCandidates.includes(entry.feedId.toLowerCase()) &&
      entry.lineSlug.toLowerCase() === cleanLine
    ) {
      return {
        entityId,
        feedId: entry.feedId,
        lineSlug: entry.lineSlug,
        agencyId: entry.agencyId,
        aliases: entry.aliases,
        isCanonicalMatch: false,
      };
    }
  }

  return null;
}

/**
 * Resolves a canonical location UUID, UN/LOCODE, or legacy city slug/alias
 * against `EntityIndex`. Returns `null` when empty or unmatched.
 */
export function resolveLocationInEntityIndex(
  entityIndex: EntityIndex,
  raw: string,
): ResolvedLocationEntity | null {
  const trimmed = raw.trim();
  const clean = trimmed.toLowerCase();
  if (!clean || !entityIndex.locations) {
    return null;
  }
  const direct = entityIndex.locations[clean];
  if (direct) {
    return {
      entityId: clean,
      city: direct.city,
      ...(direct.locode !== undefined ? {locode: direct.locode} : {}),
      ...(direct.region !== undefined ? {region: direct.region} : {}),
      aliases: direct.aliases,
      isCanonicalMatch: trimmed === clean,
    };
  }
  const aliasTarget = entityIndex.locationAliases?.[clean];
  if (aliasTarget) {
    const entry = entityIndex.locations[aliasTarget];
    if (entry) {
      return {
        entityId: aliasTarget,
        city: entry.city,
        ...(entry.locode !== undefined ? {locode: entry.locode} : {}),
        ...(entry.region !== undefined ? {region: entry.region} : {}),
        aliases: entry.aliases,
        isCanonicalMatch: false,
      };
    }
  }
  for (const [entityId, entry] of Object.entries(entityIndex.locations)) {
    if (
      entry.locode?.toLowerCase() === clean ||
      entry.aliases.some((alias) => alias.toLowerCase() === clean)
    ) {
      return {
        entityId,
        city: entry.city,
        ...(entry.locode !== undefined ? {locode: entry.locode} : {}),
        ...(entry.region !== undefined ? {region: entry.region} : {}),
        aliases: entry.aliases,
        isCanonicalMatch: false,
      };
    }
  }
  return null;
}
