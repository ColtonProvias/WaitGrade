import type {EntityIndex} from './types.js';

/** Minimal line metadata used to resolve a canonical `/line/<id>` entity ID. */
export interface StationLineLinkInput {
  readonly id?: string | null;
  readonly shortName?: string | null;
  readonly longName?: string | null;
  readonly operatorSlug?: string | null;
}

function normalizeToken(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase();
}

function slugifyToken(raw: string | null | undefined): string {
  return normalizeToken(raw)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolves a canonical agency entity ID from an `EntityIndex` given a feed ID,
 * operator slug, or known alias. Returns `null` when unavailable.
 */
export function resolveAgencyEntityId(
  entityIndex: EntityIndex | null | undefined,
  feedIdOrSlug: string | null | undefined,
): string | null {
  if (!entityIndex || !feedIdOrSlug) {
    return null;
  }
  const raw = feedIdOrSlug.trim();
  if (!raw) {
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(entityIndex.agencies, raw)) {
    return raw;
  }
  const norm = raw.toLowerCase();
  const aliasHit =
    entityIndex.agencyAliases[raw] ?? entityIndex.agencyAliases[norm];
  if (
    aliasHit &&
    Object.prototype.hasOwnProperty.call(entityIndex.agencies, aliasHit)
  ) {
    return aliasHit;
  }
  for (const [id, entry] of Object.entries(entityIndex.agencies)) {
    if (
      entry.feedId.toLowerCase() === norm ||
      (entry.feedIds ?? []).some((fid) => fid.toLowerCase() === norm)
    ) {
      return id;
    }
    if (entry.aliases.some((alias) => alias.toLowerCase() === norm)) {
      return id;
    }
  }
  return null;
}

function collectLineCandidates(
  opNorm: string,
  line: StationLineLinkInput,
): string[] {
  const seen = new Set<string>();
  const add = (val: string | null | undefined) => {
    const norm = normalizeToken(val);
    if (norm) {
      seen.add(norm);
    }
    const slug = slugifyToken(val);
    if (slug) {
      seen.add(slug);
    }
  };

  const rawId = normalizeToken(line.id);
  if (rawId) {
    for (const prefix of [`${opNorm}__`, `${opNorm}-`]) {
      if (opNorm && rawId.startsWith(prefix)) {
        add(rawId.slice(prefix.length));
      }
    }
    add(rawId);
  }
  add(line.shortName);
  add(line.longName);
  return [...seen];
}

/**
 * Resolves a canonical line entity ID from an `EntityIndex` for a station route row.
 * Matches exact entity IDs, stripped `${operatorSlug}__`/`${operatorSlug}-` suffixes,
 * `shortName`, `longName`, aliases, and falls back to the sole line when a feed has one.
 */
export function resolveStationLineEntityId(
  entityIndex: EntityIndex | null | undefined,
  operatorSlug: string | null | undefined,
  line: StationLineLinkInput,
): string | null {
  if (!entityIndex) {
    return null;
  }
  const directId = (line.id ?? '').trim();
  if (
    directId &&
    Object.prototype.hasOwnProperty.call(entityIndex.lines, directId)
  ) {
    return directId;
  }

  const opRaw = operatorSlug ?? line.operatorSlug ?? '';
  const opNorm = normalizeToken(opRaw);
  const agencyId = resolveAgencyEntityId(entityIndex, opRaw);

  const exactFeedLines = Object.entries(entityIndex.lines).filter(([, entry]) =>
    Boolean(opNorm && entry.feedId.toLowerCase() === opNorm),
  );
  const agencyFallbackLines = Object.entries(entityIndex.lines).filter(
    ([, entry]) =>
      Boolean(
        agencyId &&
        entry.agencyId === agencyId &&
        !(opNorm && entry.feedId.toLowerCase() === opNorm),
      ),
  );

  if (exactFeedLines.length === 0 && agencyFallbackLines.length === 0) {
    return null;
  }

  const candidates = collectLineCandidates(opNorm, line);
  const opLineMap = new Map([...exactFeedLines, ...agencyFallbackLines]);

  // 1. Check explicit lineAliases scoped to this operator.
  for (const cand of candidates) {
    for (const aliasKey of [
      opNorm ? `${opNorm}/${cand}` : '',
      opNorm ? `${opNorm}:${cand}` : '',
      opNorm ? `${opNorm}__${cand}` : '',
      cand,
    ]) {
      if (!aliasKey) {
        continue;
      }
      const target = entityIndex.lineAliases[aliasKey];
      if (target && opLineMap.has(target)) {
        return target;
      }
    }
  }

  // 2. Match exact/slugified lineSlug, then aliases — preferring exact feedId
  // before falling back to other feeds sharing the same consolidated agencyId.
  const searchGroups = [exactFeedLines, agencyFallbackLines];
  for (const group of searchGroups) {
    for (const cand of candidates) {
      for (const [id, entry] of group) {
        const slugNorm = normalizeToken(entry.lineSlug);
        const slugClean = slugifyToken(entry.lineSlug);
        if (cand === slugNorm || cand === slugClean) {
          return id;
        }
      }
    }
    for (const cand of candidates) {
      for (const [id, entry] of group) {
        if (
          entry.aliases.some((alias) => {
            const norm = normalizeToken(alias);
            return cand === norm || cand === slugifyToken(alias);
          })
        ) {
          return id;
        }
      }
    }
  }

  // 3. Single-line feed fallback (e.g. Caltrain Mainline).
  if (exactFeedLines.length === 1) {
    return exactFeedLines[0][0];
  }
  if (exactFeedLines.length === 0 && agencyFallbackLines.length === 1) {
    return agencyFallbackLines[0][0];
  }

  return null;
}

/** Builds a canonical `/agency/<id>` href, resolving via `EntityIndex` when supplied. */
export function canonicalAgencyHref(
  feedIdOrEntityId: string,
  entityIndex?: EntityIndex | null,
): string {
  const resolved = resolveAgencyEntityId(entityIndex, feedIdOrEntityId);
  const target = resolved ?? feedIdOrEntityId;
  return `/agency/${encodeURIComponent(target)}`;
}

/** Builds a canonical `/line/<entityId>` href. */
export function canonicalLineHref(entityId: string): string {
  return `/line/${encodeURIComponent(entityId)}`;
}

/** Builds a canonical `/station/<stationId>` href. */
export function canonicalStationHref(stationId: string): string {
  return `/station/${encodeURIComponent(stationId)}`;
}

/** Builds agency and line entity ID lookup maps for a station page. */
export function buildStationEntityMaps(
  entityIndex: EntityIndex | null | undefined,
  services: ReadonlyArray<{slug: string}>,
  serviceLines: ReadonlyArray<{
    id: string;
    operatorSlug: string;
    shortName?: string | null;
    longName?: string | null;
  }>,
): {
  agencyEntityIds: Record<string, string>;
  lineEntityIds: Record<string, string>;
} {
  const agencyEntityIds: Record<string, string> = {};
  const lineEntityIds: Record<string, string> = {};
  if (!entityIndex) {
    return {agencyEntityIds, lineEntityIds};
  }
  for (const svc of services) {
    const resolved = resolveAgencyEntityId(entityIndex, svc.slug);
    if (resolved) {
      agencyEntityIds[svc.slug.toLowerCase()] = resolved;
    }
  }
  for (const line of serviceLines) {
    const opKey = line.operatorSlug.toLowerCase();
    if (!agencyEntityIds[opKey]) {
      const resolvedAgency = resolveAgencyEntityId(
        entityIndex,
        line.operatorSlug,
      );
      if (resolvedAgency) {
        agencyEntityIds[opKey] = resolvedAgency;
      }
    }
    const resolvedLine = resolveStationLineEntityId(
      entityIndex,
      line.operatorSlug,
      line,
    );
    if (resolvedLine) {
      lineEntityIds[line.id] = resolvedLine;
    }
  }
  return {agencyEntityIds, lineEntityIds};
}
