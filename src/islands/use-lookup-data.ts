import {useEffect, useState} from 'preact/hooks';
import type {GeoIndex, GeoPlaceEntry} from '../core/types.js';
import {
  type LookupStationOption,
  inferGeoRegionsForQuery,
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  mergeLookupStations,
} from './client-index.js';
import {type LookupTripPair, mergeGeoPlaces} from './trip-lookup-state.js';

/** Options controlling lazy client-index, search-shard, and geo gazetteer loading. */
export interface UseLookupDataOptions {
  readonly initialStations: readonly LookupStationOption[];
  readonly initialTrips: readonly LookupTripPair[];
  readonly initialFeedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly initialFeedMeta?: Readonly<Record<string, {readonly name: string}>>;
  readonly shouldLoadAllShards: boolean;
  readonly originRegion?: string;
  readonly isUnifiedTabActive: boolean;
  readonly unifiedQuery: string;
}

/**
 * Manages lazy loading and caching of the client station index, regional search shards,
 * and geo gazetteer files (loaded only when the unified `Station or place` tab is requested).
 */
export function useLookupData({
  initialStations,
  initialTrips,
  initialFeedGraph,
  initialFeedMeta,
  shouldLoadAllShards,
  originRegion,
  isUnifiedTabActive,
  unifiedQuery,
}: UseLookupDataOptions) {
  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(initialStations);
  const [allTrips, setAllTrips] =
    useState<readonly LookupTripPair[]>(initialTrips);
  const [activeFeedGraph, setActiveFeedGraph] = useState<
    Readonly<Record<string, readonly string[]>> | undefined
  >(initialFeedGraph);
  const [activeFeedMeta, setActiveFeedMeta] = useState<
    Readonly<Record<string, {readonly name: string}>> | undefined
  >(initialFeedMeta);

  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [indexAttempt, setIndexAttempt] = useState(0);
  const [shardsLoaded, setShardsLoaded] = useState(false);
  const [failedShardAttempt, setFailedShardAttempt] = useState(-1);

  const [geoIndex, setGeoIndex] = useState<GeoIndex | null>(null);
  const [geoRequested, setGeoRequested] = useState(false);
  const [geoPlaces, setGeoPlaces] = useState<readonly GeoPlaceEntry[]>([]);
  const [loadedPlaceRegions, setLoadedPlaceRegions] = useState<string[]>([]);

  useEffect(() => {
    if (initialFeedGraph) {
      setActiveFeedGraph(initialFeedGraph);
    }
  }, [initialFeedGraph]);

  useEffect(() => {
    if (initialFeedMeta) {
      setActiveFeedMeta(initialFeedMeta);
    }
  }, [initialFeedMeta]);

  useEffect(() => {
    let active = true;
    setIndexLoading(true);
    setIndexError(false);
    loadClientSiteIndex().then((payload) => {
      if (!active) {
        return;
      }
      if (!payload || payload.stations.length === 0) {
        setIndexError(true);
        setIndexLoading(false);
        return;
      }
      setIndexError(false);
      setIndexLoading(false);
      setAllStations((prev) => mergeLookupStations(prev, payload.stations));
      if (payload.featuredTrips.length > 0) {
        setAllTrips(payload.featuredTrips);
      }
      if (payload.feedGraph) {
        setActiveFeedGraph(payload.feedGraph);
      }
      if (payload.feedMeta) {
        setActiveFeedMeta(payload.feedMeta);
      }
    });
    return () => {
      active = false;
    };
  }, [indexAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !shouldLoadAllShards ||
      shardsLoaded ||
      failedShardAttempt === indexAttempt
    ) {
      return;
    }
    let active = true;
    void loadAllRegionSearchStations().then((loaded) => {
      if (!active) {
        return;
      }
      if (loaded && loaded.length > 0) {
        setAllStations((prev) => mergeLookupStations(prev, loaded));
        setShardsLoaded(true);
      } else {
        setFailedShardAttempt(indexAttempt);
      }
    });
    return () => {
      active = false;
    };
  }, [shouldLoadAllShards, shardsLoaded, indexAttempt, failedShardAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !originRegion ||
      originRegion === 'japan' ||
      originRegion === 'national' ||
      shardsLoaded
    ) {
      return;
    }
    let active = true;
    void loadRegionSearchStations(originRegion).then((loaded) => {
      if (active && loaded && loaded.length > 0) {
        setAllStations((prev) => mergeLookupStations(prev, loaded));
      }
    });
    return () => {
      active = false;
    };
  }, [originRegion, shardsLoaded]);

  const ensureGeoIndexLoaded = () => {
    if (typeof window === 'undefined' || geoIndex || geoRequested) {
      return;
    }
    setGeoRequested(true);
    void loadGeoIndex().then((idx) => {
      if (idx) {
        setGeoIndex(idx);
      }
    });
  };

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (!isUnifiedTabActive && !geoRequested) ||
      geoIndex
    ) {
      return;
    }
    let active = true;
    void loadGeoIndex().then((idx) => {
      if (active && idx) {
        setGeoIndex(idx);
      }
    });
    return () => {
      active = false;
    };
  }, [isUnifiedTabActive, geoRequested, geoIndex, indexAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !isUnifiedTabActive ||
      !geoIndex ||
      unifiedQuery.trim().length < 2
    ) {
      return;
    }
    const candidates = inferGeoRegionsForQuery(unifiedQuery, geoIndex).filter(
      (r) => !loadedPlaceRegions.includes(r),
    );
    if (candidates.length === 0) {
      return;
    }
    let active = true;
    void Promise.all(candidates.map((r) => loadGeoPlaces(r))).then((lists) => {
      if (!active) {
        return;
      }
      const nextLoaded: string[] = [];
      const merged: GeoPlaceEntry[] = [];
      lists.forEach((list, i) => {
        if (list) {
          nextLoaded.push(candidates[i]);
          merged.push(...list);
        }
      });
      if (nextLoaded.length > 0) {
        setLoadedPlaceRegions((prev) =>
          Array.from(new Set([...prev, ...nextLoaded])),
        );
        setGeoPlaces((prev) => mergeGeoPlaces(prev, merged));
      }
    });
    return () => {
      active = false;
    };
  }, [isUnifiedTabActive, geoIndex, unifiedQuery, loadedPlaceRegions]);

  const ensureAllShardsLoaded = async (): Promise<
    readonly LookupStationOption[]
  > => {
    if (shardsLoaded) {
      return allStations;
    }
    const loaded = await loadAllRegionSearchStations();
    if (loaded && loaded.length > 0) {
      const merged = mergeLookupStations(allStations, loaded);
      setAllStations(merged);
      setShardsLoaded(true);
      return merged;
    }
    return allStations;
  };

  const resolveGeoPlacesForQuery = async (
    query: string,
  ): Promise<readonly GeoPlaceEntry[]> => {
    const activeGeoIdx = geoIndex ?? (await loadGeoIndex());
    if (activeGeoIdx && !geoIndex) {
      setGeoIndex(activeGeoIdx);
    }
    if (!activeGeoIdx) {
      return geoPlaces;
    }
    const missing = inferGeoRegionsForQuery(query, activeGeoIdx).filter(
      (r) => !loadedPlaceRegions.includes(r),
    );
    if (missing.length === 0) {
      return geoPlaces;
    }
    const lists = await Promise.all(missing.map((r) => loadGeoPlaces(r)));
    const nextLoaded: string[] = [];
    const fetched: GeoPlaceEntry[] = [];
    lists.forEach((list, i) => {
      if (list) {
        nextLoaded.push(missing[i]);
        fetched.push(...list);
      }
    });
    if (nextLoaded.length > 0) {
      setLoadedPlaceRegions((prev) =>
        Array.from(new Set([...prev, ...nextLoaded])),
      );
      const combined = mergeGeoPlaces(geoPlaces, fetched);
      setGeoPlaces(combined);
      return combined;
    }
    return geoPlaces;
  };

  return {
    allStations,
    allTrips,
    activeFeedGraph,
    activeFeedMeta,
    indexLoading,
    indexError,
    retryIndex: () => setIndexAttempt((n) => n + 1),
    ensureGeoIndexLoaded,
    ensureAllShardsLoaded,
    resolveGeoPlacesForQuery,
    geoPlaces,
  };
}
