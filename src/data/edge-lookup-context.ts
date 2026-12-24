import {isCanonicalEntityId} from '../core/ids.js';
import type {
  EntityIndex,
  SiteIndex,
  StationHubSnapshot,
} from '../core/types.js';
import {
  resolveAgencyInEntityIndex,
  resolveStationInIndex,
} from './edge-aliases.js';
import {loadEdgeEntityIndex} from './edge-entity-storage.js';
import {
  loadEdgeMeta,
  loadEdgeMetaWithTime,
  resolveEdgeAgency,
  resolveEdgeLine,
  resolveEdgeStation,
} from './edge-id-storage.js';
import {loadEdgeIndex, loadEdgeIndexWithMeta} from './edge-storage.js';

/** Returns `true` when either `v1/meta.json` or legacy `v1/index.json` is available. */
export async function hasEdgeSnapshotMeta(request: Request): Promise<boolean> {
  return Boolean(
    (await loadEdgeMeta(request)) ?? (await loadEdgeIndex(request)),
  );
}

/** Resolves a trip's endpoints and routing metadata using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeTripContext(
  request: Request,
  originSlug: string,
  destSlug: string,
): Promise<{
  origSt: SiteIndex['stations'][number];
  destSt: SiteIndex['stations'][number];
  featuredKeys: Set<string>;
  feedGraph: SiteIndex['feedGraph'];
  feedMeta: SiteIndex['feedMeta'];
} | null> {
  const meta = await loadEdgeMeta(request);
  if (meta) {
    const [origSt, destSt] = await Promise.all([
      resolveEdgeStation(request, originSlug),
      resolveEdgeStation(request, destSlug),
    ]);
    if (!origSt || !destSt || origSt.slug === destSt.slug) {
      return null;
    }
    return {
      origSt,
      destSt,
      featuredKeys: new Set(meta.featuredTripKeys ?? []),
      feedGraph: meta.feedGraph,
      feedMeta: meta.feedMeta,
    };
  }
  const index = await loadEdgeIndex(request);
  if (!index) {
    return null;
  }
  const origSt = resolveStationInIndex(index, originSlug);
  const destSt = resolveStationInIndex(index, destSlug);
  if (!origSt || !destSt || origSt.slug === destSt.slug) {
    return null;
  }
  const featuredKeys = new Set<string>();
  for (const ft of index.featuredTrips) {
    featuredKeys.add(`${ft.originSlug}__${ft.destSlug}`);
    if (ft.tripSlug) {
      featuredKeys.add(ft.tripSlug);
    }
  }
  return {
    origSt,
    destSt,
    featuredKeys,
    feedGraph: index.feedGraph,
    feedMeta: index.feedMeta,
  };
}

/** Resolves a station entry and importance map using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeStationContext(
  request: Request,
  stationSlug: string,
): Promise<{
  station: SiteIndex['stations'][number];
  loadedAt: number;
  importance: Record<string, {isFeatured?: boolean; serviceCount: number}>;
} | null> {
  const metaEntry = await loadEdgeMetaWithTime(request);
  if (metaEntry) {
    const station = await resolveEdgeStation(request, stationSlug);
    if (!station) {
      return null;
    }
    return {
      station,
      loadedAt: metaEntry.loadedAt,
      importance: metaEntry.value.stationImportance ?? {},
    };
  }
  const indexEntry = await loadEdgeIndexWithMeta(request);
  if (!indexEntry) {
    return null;
  }
  const station = resolveStationInIndex(indexEntry.value, stationSlug);
  if (!station) {
    return null;
  }
  const importance: Record<
    string,
    {isFeatured?: boolean; serviceCount: number}
  > = {};
  for (const s of indexEntry.value.stations) {
    importance[s.slug] = {
      isFeatured: s.isFeatured,
      serviceCount: s.services.length,
    };
  }
  return {station, loadedAt: indexEntry.loadedAt, importance};
}

/** Resolves an agency slug/alias to its canonical feed ID using `meta.json`+buckets first, else `entity-index.json`. */
export async function resolveEdgeAgencyId(
  request: Request,
  agencyLow: string,
): Promise<string> {
  if (await loadEdgeMeta(request)) {
    const resolved = await resolveEdgeAgency(request, agencyLow);
    return resolved ? resolved.feedId.trim().toLowerCase() : agencyLow;
  }
  const entityIndex = await loadEdgeEntityIndex(request);
  const resolved = entityIndex
    ? resolveAgencyInEntityIndex(entityIndex, agencyLow)
    : null;
  return resolved ? resolved.feedId.trim().toLowerCase() : agencyLow;
}

/** Resolves two station slugs using `meta.json`+buckets first, else `index.json`. */
export async function resolveEdgeStationPair(
  request: Request,
  originSlug: string,
  destSlug: string,
): Promise<
  [SiteIndex['stations'][number] | null, SiteIndex['stations'][number] | null]
> {
  if (await loadEdgeMeta(request)) {
    return Promise.all([
      resolveEdgeStation(request, originSlug),
      resolveEdgeStation(request, destSlug),
    ]);
  }
  const index = await loadEdgeIndex(request);
  if (!index) {
    return [null, null];
  }
  return [
    index.stations.find((s) => s.slug === originSlug) ?? null,
    index.stations.find((s) => s.slug === destSlug) ?? null,
  ];
}

/** Filters candidate destination/stop slugs to indexed stations with 0 R2 reads for canonical IDs. */
export async function filterIndexedStationSlugs(
  request: Request,
  ownerSlug: string,
  candidates: readonly string[],
): Promise<string[]> {
  const unique = Array.from(new Set(candidates));
  if (isCanonicalEntityId(ownerSlug) && unique.every(isCanonicalEntityId)) {
    return unique;
  }
  const checked = await Promise.all(
    unique.map(async (slug) =>
      isCanonicalEntityId(slug) || (await resolveEdgeStation(request, slug))
        ? slug
        : null,
    ),
  );
  return checked.filter((slug): slug is string => slug !== null);
}

/** Builds a minimal `EntityIndex` scoped to a station's services and lines via partitioned ID buckets. */
export async function resolveStationEntityIndex(
  request: Request,
  station: StationHubSnapshot,
  stationFeeds: readonly string[],
): Promise<EntityIndex> {
  const agencySlugs = Array.from(
    new Set([...station.services.map((s) => s.slug), ...stationFeeds]),
  ).filter((s) => s && s !== 'curated');
  const lineQueries = (station.serviceLines ?? []).flatMap((l) => {
    const out: Array<[string, string?]> = [];
    if (l.id) {
      out.push([l.id]);
    }
    const op = l.operatorSlug.trim().toLowerCase();
    const shortSlug = l.shortName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (op && shortSlug) {
      out.push([op, shortSlug]);
    }
    return out;
  });
  const [agencyRes, lineRes] = await Promise.all([
    Promise.all(agencySlugs.map((s) => resolveEdgeAgency(request, s))),
    Promise.all(lineQueries.map(([a, b]) => resolveEdgeLine(request, a, b))),
  ]);
  const agencies: EntityIndex['agencies'] = {};
  const agencyAliases: EntityIndex['agencyAliases'] = {};
  for (const a of agencyRes) {
    if (!a) {
      continue;
    }
    agencies[a.entityId] = {feedId: a.feedId, aliases: a.aliases};
    agencyAliases[a.feedId.toLowerCase()] = a.entityId;
  }
  const lines: EntityIndex['lines'] = {};
  const lineAliases: EntityIndex['lineAliases'] = {};
  for (const l of lineRes) {
    if (!l) {
      continue;
    }
    lines[l.entityId] = {
      feedId: l.feedId,
      lineSlug: l.lineSlug,
      agencyId: l.agencyId,
      aliases: l.aliases,
    };
    lineAliases[`${l.feedId}/${l.lineSlug}`.toLowerCase()] = l.entityId;
  }
  return {schemaVersion: 1, agencies, agencyAliases, lines, lineAliases};
}
