import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  GeoRegionStopsFile,
  LineReportSnapshot,
  LocationPageSnapshot,
  SiteIndex,
} from '../src/core/types.js';
import * as aliases from '../src/data/edge-aliases.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';

/** Mutable in-memory backing state shared by edge-route unit tests. */
export interface MockEdgeStorageState {
  index: SiteIndex | null;
  entityIndex: EntityIndex | null;
  agencies: AgenciesDirectoryData | null;
  feedState: edgeStorageModule.EdgeFeedState | null;
  changelog: ChangelogData | null;
  geoIndex: GeoIndex | null;
  jsonMap: Map<string, unknown>;
  bytesMap: Map<string, Uint8Array>;
}

function okSlug(s: string): boolean {
  return /^[a-z0-9-]+$/.test(s) && s.length <= 128;
}

/** Builds a Vitest mock implementation for `src/data/edge-storage.js` backed by `state`. */
export function createEdgeStorageMock(state: MockEdgeStorageState) {
  const buildMeta = () =>
    state.index
      ? {
          metaSchemaVersion: 1,
          schemaVersion: 3,
          transferGraphSchemaVersion: 2,
          specVersion: state.index.specVersion,
          generatedAt: state.index.generatedAt,
          idBucketCount: 256,
          idBucketPrefixBits: 8,
          stationCount: state.index.stations.length,
          feedMeta: state.index.feedMeta ?? {},
          curatedMeta: state.index.curatedMeta,
          feedGraph: state.index.feedGraph,
          featuredTripKeys: state.index.featuredTrips.map(
            (t) => `${t.originSlug}__${t.destSlug}`,
          ),
        }
      : null;
  const loadIdx = async () => state.index;
  return {
    ISOLATE_TTL_MS: 300_000,
    isFixtureSnapshotsEnabled: () => false,
    loadEdgeIndex: loadIdx,
    loadEdgeIndexWithMeta: async () =>
      state.index ? {value: state.index, loadedAt: 1} : null,
    loadEdgeMeta: async () => buildMeta(),
    loadEdgeMetaWithTime: async () => {
      const m = buildMeta();
      return m ? {value: m, loadedAt: 1, epoch: m.generatedAt} : null;
    },
    resolveEdgeSnapshotEpoch: async () => state.index?.generatedAt ?? '',
    loadEdgeStationImportanceWithTime: async () =>
      state.index
        ? {
            value: Object.fromEntries(
              state.index.stations.map((st) => [
                st.slug,
                {isFeatured: st.isFeatured, serviceCount: st.services.length},
              ]),
            ),
            loadedAt: 1,
          }
        : null,
    loadEdgeFeaturedTrips: async () =>
      state.index
        ? state.index.featuredTrips.map((t) => `${t.originSlug}__${t.destSlug}`)
        : null,
    resolveEdgeFeaturedTripKeys: async () =>
      new Set(
        state.index?.featuredTrips.map(
          (t) => `${t.originSlug}__${t.destSlug}`,
        ) ?? [],
      ),
    loadEdgeClientIndex: loadIdx,
    loadEdgeIdBucket: async () => null,
    resetEdgeIdLookupCache: () => {},
    resolveEdgeStation: async (_r: Request, q: string) =>
      state.index ? aliases.resolveStationInIndex(state.index, q) : null,
    resolveEdgeAgency: async (_r: Request, q: string) =>
      state.entityIndex
        ? aliases.resolveAgencyInEntityIndex(state.entityIndex, q)
        : null,
    resolveEdgeLine: async (_r: Request, a: string, b?: string) =>
      state.entityIndex
        ? aliases.resolveLineInEntityIndex(state.entityIndex, a, b)
        : null,
    hasEdgeSnapshotMeta: async () => Boolean(state.index),
    resolveEdgeTripContext: async (_r: Request, o: string, d: string) => {
      if (!state.index) {
        return null;
      }
      const origSt = aliases.resolveStationInIndex(state.index, o);
      const destSt = aliases.resolveStationInIndex(state.index, d);
      if (!origSt || !destSt || origSt.slug === destSt.slug) {
        return null;
      }
      return {
        origSt,
        destSt,
        featuredKeys: new Set(
          state.index.featuredTrips.flatMap((ft) =>
            [`${ft.originSlug}__${ft.destSlug}`, ft.tripSlug].filter(Boolean),
          ),
        ),
        feedGraph: state.index.feedGraph,
        feedMeta: state.index.feedMeta,
      };
    },
    resolveEdgeStationContext: async (_r: Request, s: string) => {
      if (!state.index) {
        return null;
      }
      const station = aliases.resolveStationInIndex(state.index, s);
      if (!station) {
        return null;
      }
      return {
        station,
        loadedAt: 1,
        importance: Object.fromEntries(
          state.index.stations.map((st) => [
            st.slug,
            {isFeatured: st.isFeatured, serviceCount: st.services.length},
          ]),
        ),
      };
    },
    resolveEdgeAgencyId: async (_r: Request, a: string) =>
      state.entityIndex
        ? (aliases
            .resolveAgencyInEntityIndex(state.entityIndex, a)
            ?.feedId.toLowerCase() ?? a)
        : a,
    resolveEdgeStationPair: async (_r: Request, o: string, d: string) => [
      state.index?.stations.find((s) => s.slug === o) ?? null,
      state.index?.stations.find((s) => s.slug === d) ?? null,
    ],
    filterIndexedStationSlugs: async (
      _r: Request,
      _o: string,
      c: readonly string[],
    ) =>
      Array.from(new Set(c)).filter((sl) =>
        state.index?.stations.some((s) => s.slug === sl),
      ),
    loadEdgeRegionSearch: async (_r: Request, reg: string) => {
      const c = reg.trim().toLowerCase();
      return okSlug(c)
        ? ((state.jsonMap.get(`regions/${c}.search.json`) as unknown) ?? null)
        : null;
    },
    resetEdgeRegionSearchCache: () => {},
    loadEdgeEntityIndex: async () => state.entityIndex,
    resetEdgeEntityIndexCache: () => {},
    loadEdgeAgencies: async () => state.agencies,
    loadEdgeFeedState: async () => state.feedState,
    loadEdgeChangelog: async () => state.changelog,
    loadEdgeGeoIndex: async () => state.geoIndex,
    loadEdgeGeoRegionStops: async (_r: Request, reg: string) => {
      const c = reg.trim().toLowerCase();
      return okSlug(c)
        ? ((state.jsonMap.get(`geo/${c}.stops.json`) as
            GeoRegionStopsFile | undefined) ?? null)
        : null;
    },
    resetEdgeGeoCache: () => {},
    loadEdgeBytes: async (_r: Request, rel: string) =>
      state.bytesMap.get(rel) ?? null,
    loadEdgeJson: async (_r: Request, rel: string) =>
      state.jsonMap.get(rel) ?? null,
    loadEdgeAgencyReport: async (_r: Request, f: string) => {
      const c = f.trim().toLowerCase();
      return okSlug(c)
        ? ((state.jsonMap.get(`agencies/${c}.json`) as
            AgencyReportSnapshot | undefined) ?? null)
        : null;
    },
    loadEdgeLineReport: async (_r: Request, l: string) => {
      const cl = l.trim().toLowerCase();
      return okSlug(cl)
        ? ((state.jsonMap.get(`lines/${cl}.json`) as
            LineReportSnapshot | undefined) ?? null)
        : null;
    },
    loadEdgeLocationPage: async (_r: Request, loc: string) => {
      const c = loc.trim().toLowerCase();
      return okSlug(c)
        ? ((state.jsonMap.get(`locations/${c}.json`) as
            LocationPageSnapshot | undefined) ?? null)
        : null;
    },
    resolveEdgeLocation: async (_r: Request, raw: string) => {
      const trimmed = raw.trim();
      const clean = trimmed.toLowerCase();
      const locs = state.entityIndex?.locations;
      if (!clean || !locs) {
        return null;
      }
      const direct = locs[clean];
      if (direct) {
        return {
          entityId: clean,
          ...direct,
          isCanonicalMatch: trimmed === clean,
        };
      }
      const target = state.entityIndex?.locationAliases?.[clean];
      if (target && locs[target]) {
        return {entityId: target, ...locs[target], isCanonicalMatch: false};
      }
      return null;
    },
  };
}
