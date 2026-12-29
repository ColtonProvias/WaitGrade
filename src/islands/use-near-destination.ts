import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {computeReachableFeeds} from '../core/search.js';
import type {NearStopResult, RegionId} from '../core/types.js';
import {
  type LookupStationOption,
  loadClientSiteIndex,
  loadRegionSearchStations,
  mergeLookupStations,
  searchStationsApi,
} from './client-index.js';
import type {LookupTripPair} from './TripLookup.tsx';
import {MAX_DEST_SUGGESTIONS, type NearFeedMetaMap} from './near-format.js';
import {rankLookupStation} from './trip-lookup-state.js';

/** Inputs for `useNearDestination` to manage optional trip destination selection and lazy loading. */
export interface UseNearDestinationOptions {
  readonly urlHydrated: boolean;
  readonly stations: readonly LookupStationOption[];
  readonly trips: readonly LookupTripPair[];
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly feedMeta?: NearFeedMetaMap;
  readonly contextRegion: RegionId | undefined;
  readonly onMarkInteracted: () => void;
}

/** Manages destination hub picker state, lazy `client-index.json` loading, and origin-to-destination selection. */
export function useNearDestination({
  urlHydrated,
  stations,
  trips,
  feedGraph,
  feedMeta,
  contextRegion,
  onMarkInteracted,
}: UseNearDestinationOptions) {
  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);
  const [activeFeedGraph, setActiveFeedGraph] = useState<
    Readonly<Record<string, readonly string[]>> | undefined
  >(feedGraph);
  const [activeFeedMeta, setActiveFeedMeta] = useState<
    NearFeedMetaMap | undefined
  >(feedMeta);
  const [selectedOriginStop, setSelectedOriginStop] =
    useState<NearStopResult | null>(null);
  const [destSlug, setDestSlug] = useState('');
  const [destInput, setDestInput] = useState('');
  const [destEditing, setDestEditing] = useState(false);
  const [destOpen, setDestOpen] = useState(false);
  const [destActiveIdx, setDestActiveIdx] = useState(-1);
  const [destNavigated, setDestNavigated] = useState(false);

  const destSectionRef = useRef<HTMLDivElement>(null);
  const destWrapRef = useRef<HTMLDivElement>(null);
  const destInputRef = useRef<HTMLInputElement>(null);

  // Lazy-load client-index & destination stations when destination hub picker is opened/used
  useEffect(() => {
    const trimmedDest = destInput.trim();
    if (
      typeof window === 'undefined' ||
      !urlHydrated ||
      (!destSlug &&
        !destOpen &&
        trimmedDest.length < 2 &&
        selectedOriginStop === null)
    ) {
      return;
    }
    const controller = new AbortController();
    void loadClientSiteIndex().then(async (payload) => {
      if (controller.signal.aborted || !payload) {
        return;
      }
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
      const targetReg = selectedOriginStop?.region ?? contextRegion;
      const incoming =
        trimmedDest.length >= 2
          ? (
              await searchStationsApi(
                {q: trimmedDest, limit: 25},
                {signal: controller.signal},
              )
            )?.stations
          : targetReg
            ? await loadRegionSearchStations(targetReg)
            : null;
      if (!controller.signal.aborted && incoming?.length) {
        setAllStations((prev) => mergeLookupStations(prev, incoming));
      }
    });
    return () => controller.abort();
  }, [
    urlHydrated,
    destSlug,
    destOpen,
    destInput,
    selectedOriginStop,
    contextRegion,
  ]);

  const stationBySlug = useMemo(
    () => new Map(allStations.map((s) => [s.slug, s])),
    [allStations],
  );

  useEffect(() => {
    if (!destEditing && destSlug) {
      const found = stationBySlug.get(destSlug);
      if (found && destInput !== found.name) {
        setDestInput(found.name);
      }
    }
  }, [stationBySlug, destSlug, destEditing, destInput]);

  useEffect(() => {
    if (destOpen && destActiveIdx >= 0) {
      document
        .getElementById(`near-dest-opt-${destActiveIdx}`)
        ?.scrollIntoView({block: 'nearest'});
    }
  }, [destOpen, destActiveIdx]);

  const handlePickOriginStop = (stop: NearStopResult) => {
    onMarkInteracted();
    setSelectedOriginStop(stop);
    setDestOpen(true);
    setDestActiveIdx(-1);
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    destSectionRef.current?.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'center',
    });
    destInputRef.current?.focus();
  };

  const reachableFeedsFromOrigin = useMemo(
    () => computeReachableFeeds(selectedOriginStop?.feeds, activeFeedGraph, 4),
    [selectedOriginStop, activeFeedGraph],
  );

  const destSuggestions = useMemo(() => {
    const originSlug = selectedOriginStop?.slug ?? '';
    const candidates = allStations.filter((st) => st.slug !== originSlug);
    const featuredForOrigin = new Set(
      originSlug
        ? allTrips
            .filter((t) => t.originSlug === originSlug)
            .map((t) => t.destSlug)
        : [],
    );
    const pool =
      originSlug &&
      (reachableFeedsFromOrigin.size > 0 || featuredForOrigin.size > 0)
        ? candidates.filter(
            (st) =>
              featuredForOrigin.has(st.slug) ||
              Boolean(
                st.feeds?.some((f) =>
                  reachableFeedsFromOrigin.has(f.toLowerCase()),
                ),
              ),
          )
        : candidates;
    const effectivePool = pool.length > 0 ? pool : candidates;
    const originDirectFeeds = new Set(selectedOriginStop?.feeds ?? []);
    const activeRegion = selectedOriginStop?.region ?? contextRegion;
    const q = destEditing ? destInput.trim() : '';
    const scored = effectivePool
      .map((st) => {
        let score = rankLookupStation(st, q);
        if (score > 0) {
          score +=
            (activeRegion && st.region === activeRegion ? 140 : 0) +
            (st.isFeatured ? 80 : 0) +
            (featuredForOrigin.has(st.slug)
              ? 100
              : st.feeds?.some((f) => originDirectFeeds.has(f))
                ? 50
                : 0) +
            Math.min(60, Math.round((st.weekdayTrips ?? 0) / 25));
        }
        return {station: st, score};
      })
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.station.name.localeCompare(b.station.name),
      );
    return {
      total: scored.length,
      items: scored.slice(0, MAX_DEST_SUGGESTIONS).map((item) => item.station),
    };
  }, [
    allStations,
    allTrips,
    selectedOriginStop,
    reachableFeedsFromOrigin,
    contextRegion,
    destEditing,
    destInput,
  ]);

  const destStation = destSlug ? stationBySlug.get(destSlug) : undefined;

  return {
    allStations,
    allTrips,
    activeFeedGraph,
    activeFeedMeta,
    selectedOriginStop,
    setSelectedOriginStop,
    destSlug,
    setDestSlug,
    destInput,
    setDestInput,
    destEditing,
    setDestEditing,
    destOpen,
    setDestOpen,
    destActiveIdx,
    setDestActiveIdx,
    destNavigated,
    setDestNavigated,
    destSectionRef,
    destWrapRef,
    destInputRef,
    destStation,
    destSuggestions,
    handlePickOriginStop,
  };
}
