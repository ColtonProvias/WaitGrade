import {useEffect, useRef, useState} from 'preact/hooks';
import type {GeoIndex, GeoPlaceEntry} from '../core/types.js';
import {
  type LookupStationOption,
  inferGeoRegionsForQuery,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  mergeLookupStations,
  searchStationsApi,
} from './client-index.js';
import {type LookupTripPair, mergeGeoPlaces} from './trip-lookup-state.js';

/** Options controlling lazy client-index, bounded API search, and geo gazetteer loading. */
export interface UseLookupDataOptions {
  readonly initialStations: readonly LookupStationOption[];
  readonly initialTrips: readonly LookupTripPair[];
  readonly initialFeedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly initialFeedMeta?: Readonly<Record<string, {readonly name: string}>>;
  readonly shouldLoadAllShards: boolean;
  readonly originSlug?: string;
  readonly originRegion?: string;
  readonly isUnifiedTabActive: boolean;
  readonly unifiedQuery: string;
  readonly searchQuery?: string;
}

/** Picks the currently active lookup search text across unified, origin, and destination fields. */
export function pickLookupSearchQuery(
  isUnified: boolean,
  unified: string,
  originEditing: boolean,
  origin: string,
  destEditing: boolean,
  dest: string,
): string {
  if (isUnified) {
    return unified;
  }
  if (originEditing) {
    return origin;
  }
  if (destEditing) {
    return dest;
  }
  return origin.trim().length >= 2 ? origin : dest;
}

/**
 * Manages lazy loading and caching of the client station index, bounded Worker station search,
 * single-region shards, and geo gazetteer files.
 */
export function useLookupData({
  initialStations,
  initialTrips,
  initialFeedGraph,
  initialFeedMeta,
  shouldLoadAllShards,
  originSlug,
  originRegion,
  isUnifiedTabActive,
  unifiedQuery,
  searchQuery,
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
  const [regionLoading, setRegionLoading] = useState(false);
  const [stationSearchLoading, setStationSearchLoading] = useState(false);
  const [geoIndexLoading, setGeoIndexLoading] = useState(false);
  const [geoPlacesLoading, setGeoPlacesLoading] = useState(false);

  const [geoIndex, setGeoIndex] = useState<GeoIndex | null>(null);
  const [geoRequested, setGeoRequested] = useState(false);
  const [geoPlaces, setGeoPlaces] = useState<readonly GeoPlaceEntry[]>([]);
  const [loadedPlaceRegions, setLoadedPlaceRegions] = useState<string[]>([]);
  const lastFetchedQueryRef = useRef<string>('');
  const loadedRegionsRef = useRef<Set<string>>(new Set());

  const activeQuery = (searchQuery ?? unifiedQuery).trim();
  const effectiveOriginRegion = originSlug
    ? allStations.find((s) => s.slug === originSlug)?.region
    : originRegion;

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
      activeQuery.length < 2 ||
      lastFetchedQueryRef.current === activeQuery.toLowerCase()
    ) {
      setStationSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    const qNorm = activeQuery.toLowerCase();
    setStationSearchLoading(true);
    const timer = window.setTimeout(() => {
      void searchStationsApi(
        {q: activeQuery, limit: 25},
        {signal: controller.signal},
      )
        .then((res) => {
          if (controller.signal.aborted || !res) {
            return;
          }
          lastFetchedQueryRef.current = qNorm;
          if (res.stations.length > 0) {
            setAllStations((prev) => mergeLookupStations(prev, res.stations));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setStationSearchLoading(false);
          }
        });
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setStationSearchLoading(false);
    };
  }, [shouldLoadAllShards, activeQuery, indexAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !effectiveOriginRegion ||
      effectiveOriginRegion === 'japan' ||
      effectiveOriginRegion === 'national' ||
      loadedRegionsRef.current.has(effectiveOriginRegion)
    ) {
      setRegionLoading(false);
      return;
    }
    let active = true;
    setRegionLoading(true);
    void loadRegionSearchStations(effectiveOriginRegion)
      .then((loaded) => {
        if (!active || !loaded) {
          return;
        }
        loadedRegionsRef.current.add(effectiveOriginRegion);
        if (loaded.length > 0) {
          setAllStations((prev) => mergeLookupStations(prev, loaded));
        }
      })
      .finally(() => {
        if (active) {
          setRegionLoading(false);
        }
      });
    return () => {
      active = false;
      setRegionLoading(false);
    };
  }, [effectiveOriginRegion]);

  const ensureGeoIndexLoaded = () => {
    if (typeof window === 'undefined' || geoIndex || geoRequested) {
      return;
    }
    setGeoRequested(true);
  };

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (!isUnifiedTabActive && !geoRequested) ||
      geoIndex
    ) {
      setGeoIndexLoading(false);
      return;
    }
    let active = true;
    setGeoIndexLoading(true);
    void loadGeoIndex()
      .then((idx) => {
        if (active && idx) {
          setGeoIndex(idx);
        }
      })
      .finally(() => {
        if (active) {
          setGeoIndexLoading(false);
        }
      });
    return () => {
      active = false;
      setGeoIndexLoading(false);
    };
  }, [isUnifiedTabActive, geoRequested, geoIndex, indexAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !isUnifiedTabActive ||
      !geoIndex ||
      unifiedQuery.trim().length < 2
    ) {
      setGeoPlacesLoading(false);
      return;
    }
    const candidates = inferGeoRegionsForQuery(unifiedQuery, geoIndex).filter(
      (r) => !loadedPlaceRegions.includes(r),
    );
    if (candidates.length === 0) {
      setGeoPlacesLoading(false);
      return;
    }
    let active = true;
    setGeoPlacesLoading(true);
    void Promise.all(candidates.map((r) => loadGeoPlaces(r)))
      .then((lists) => {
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
      })
      .finally(() => {
        if (active) {
          setGeoPlacesLoading(false);
        }
      });
    return () => {
      active = false;
      setGeoPlacesLoading(false);
    };
  }, [isUnifiedTabActive, geoIndex, unifiedQuery, loadedPlaceRegions]);

  const ensureAllShardsLoaded = async (
    queryOverride?: string,
  ): Promise<readonly LookupStationOption[]> => {
    const q = (queryOverride ?? activeQuery).trim();
    const res = await searchStationsApi(
      q.length >= 2
        ? {q, limit: 25}
        : {
            region:
              effectiveOriginRegion &&
              effectiveOriginRegion !== 'national' &&
              effectiveOriginRegion !== 'japan'
                ? effectiveOriginRegion
                : undefined,
            limit: 50,
          },
    );
    if (res && res.stations.length > 0) {
      const merged = mergeLookupStations(allStations, res.stations);
      setAllStations(merged);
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
    regionLoading,
    stationSearchLoading,
    geoLoading: geoIndexLoading || geoPlacesLoading,
    retryIndex: () => setIndexAttempt((n) => n + 1),
    ensureGeoIndexLoaded,
    ensureAllShardsLoaded,
    resolveGeoPlacesForQuery,
    geoPlaces,
  };
}
