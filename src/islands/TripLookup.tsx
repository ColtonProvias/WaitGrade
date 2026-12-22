import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {REGION_META} from '../core/constants.js';
import {
  computeReachableFeeds,
  findUnambiguousStationMatch,
  normalizeSearchText,
  scoreStationSearch,
} from '../core/search.js';
import type {GeoIndex, GeoPlaceEntry} from '../core/types.js';
import {
  type LookupStationOption,
  formatPlaceOptionKind,
  inferGeoRegionsForQuery,
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  mergeLookupStations,
  quantizeCoord,
  resolveBestGeoPlace,
  scoreGeoPlaceMatch,
} from './client-index.js';
import {StationCombobox} from './StationCombobox.js';

export type {LookupStationOption};

/** Pre-built origin/destination corridor link used to prioritize featured trip pairs. */
export interface LookupTripPair {
  readonly originSlug: string;
  readonly destSlug: string;
}

/** Props for the accessible origin/destination, station, and nearby lookup widget. */
export interface TripLookupProps {
  readonly stations: readonly LookupStationOption[];
  readonly trips: readonly LookupTripPair[];
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly feedMeta?: Readonly<Record<string, {readonly name: string}>>;
  readonly totalStationCount?: number;
  readonly initialOrigin?: string;
  readonly initialDest?: string;
  readonly variant?: 'hero' | 'compact';
}

type LookupTabMode = 'trip' | 'station' | 'near';

const MAX_SUGGESTIONS = 28;
const MAX_NEAR_SUGGESTIONS = 12;
const TAB_ORDER: readonly LookupTabMode[] = ['trip', 'station', 'near'];

const HERO_EXAMPLES: ReadonlyArray<{
  readonly label: string;
  readonly originSlug: string;
  readonly destSlug: string;
}> = [
  {
    label: 'NYC: Times Sq → Union Sq',
    originSlug: 'usnyc-tsq',
    destSlug: 'usnyc-usq',
  },
  {
    label: 'Chicago: Clark/Lake → Midway',
    originSlug: 'uschi-clk',
    destSlug: 'uschi-mdw',
  },
  {
    label: 'DC: Washington → Baltimore',
    originSlug: 'uswas-was',
    destSlug: 'usbal-bal',
  },
  {
    label: 'Bay Area: Embarcadero → Daly City',
    originSlug: 'ussfo-embr',
    destSlug: 'ussfo-daly',
  },
];

const NEAR_EXAMPLES: ReadonlyArray<{
  readonly label: string;
  readonly href: string;
}> = [
  {
    label: 'SF Mission (94110)',
    href: '/near?q=94110&region=bay-area&label=94110%20(Mission)',
  },
  {
    label: 'Chicago Logan Sq (60647)',
    href: '/near?q=60647&region=chicago&label=60647%20(Logan%20Sq)',
  },
  {
    label: 'NYC Midtown (10001)',
    href: '/near?q=10001&region=nyc&label=10001%20(Midtown)',
  },
];

function formatFallbackFeedName(feedId: string): string {
  return feedId
    .split('-')
    .filter(Boolean)
    .map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1))
    .join(' ');
}

function rankLookupStation(
  station: LookupStationOption,
  query: string,
): number {
  const q = query.trim();
  if (!q) {
    return (
      (station.isFeatured ? 20 : 1) +
      Math.min(Math.max(station.weekdayTrips ?? 0, 0), 5000) / 1000
    );
  }
  return scoreStationSearch(station, q);
}

function mergeGeoPlaces(
  base: readonly GeoPlaceEntry[],
  incoming: readonly GeoPlaceEntry[],
): GeoPlaceEntry[] {
  const byKey = new Map<string, GeoPlaceEntry>();
  for (const p of base) {
    byKey.set(`${p.region}:${p.kind}:${p.key}:${p.label}`, p);
  }
  for (const p of incoming) {
    byKey.set(`${p.region}:${p.kind}:${p.key}:${p.label}`, p);
  }
  return Array.from(byKey.values());
}

function buildNearPlaceUrl(place: GeoPlaceEntry): string {
  const params = new URLSearchParams({
    lat: String(quantizeCoord(place.lat)),
    lon: String(quantizeCoord(place.lon)),
    label: place.label,
    region: place.region,
    q: place.key,
  });
  return `/near?${params.toString()}`;
}

/**
 * Multi-mode tabbed transit lookup widget supporting Trip O-D, Station Board, and Near Me modes.
 */
export function TripLookup({
  stations,
  trips,
  feedGraph,
  feedMeta,
  totalStationCount,
  initialOrigin = '',
  initialDest = '',
  variant = 'hero',
}: TripLookupProps) {
  const isCompact = variant === 'compact';

  const [lookupTab, setLookupTab] = useState<LookupTabMode>('trip');
  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);
  const [activeFeedGraph, setActiveFeedGraph] = useState<
    Readonly<Record<string, readonly string[]>> | undefined
  >(feedGraph);
  const [activeFeedMeta, setActiveFeedMeta] = useState<
    Readonly<Record<string, {readonly name: string}>> | undefined
  >(feedMeta);
  const [liveTotalCount, setLiveTotalCount] = useState<number | undefined>(
    totalStationCount,
  );

  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [indexAttempt, setIndexAttempt] = useState(0);
  const [shardsLoaded, setShardsLoaded] = useState(false);
  const [failedShardAttempt, setFailedShardAttempt] = useState(-1);

  const [geoIndex, setGeoIndex] = useState<GeoIndex | null>(null);
  const [geoRequested, setGeoRequested] = useState(false);
  const [geoPlaces, setGeoPlaces] = useState<readonly GeoPlaceEntry[]>([]);
  const [loadedPlaceRegions, setLoadedPlaceRegions] = useState<string[]>([]);
  const [nearInput, setNearInput] = useState('');
  const [selectedNearPlace, setSelectedNearPlace] =
    useState<GeoPlaceEntry | null>(null);
  const [nearOpen, setNearOpen] = useState(false);
  const [nearActiveIdx, setNearActiveIdx] = useState(-1);
  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');

  useEffect(() => {
    if (feedGraph) {
      setActiveFeedGraph(feedGraph);
    }
  }, [feedGraph]);

  useEffect(() => {
    if (feedMeta) {
      setActiveFeedMeta(feedMeta);
    }
  }, [feedMeta]);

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
      if (payload.totalStationCount > 0) {
        setLiveTotalCount((prev) => prev ?? payload.totalStationCount);
      }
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

  const formatAgencyLabel = (station: LookupStationOption): string => {
    const names =
      station.services && station.services.length > 0
        ? station.services
        : (station.feeds ?? []).map(
            (f) => activeFeedMeta?.[f]?.name ?? formatFallbackFeedName(f),
          );
    if (names.length === 0) {
      return '';
    }
    return names.length > 2
      ? `${names.slice(0, 2).join(' · ')} +${names.length - 2}`
      : names.join(' · ');
  };

  const stationBySlug = useMemo(() => {
    const map = new Map<string, LookupStationOption>();
    for (const s of allStations) {
      map.set(s.slug, s);
    }
    return map;
  }, [allStations]);

  const initialOriginStation = stationBySlug.get(initialOrigin);
  const initialDestStation = stationBySlug.get(initialDest);

  const [originSlug, setOriginSlug] = useState(initialOrigin);
  const [originInput, setOriginInput] = useState(
    initialOriginStation?.name ?? '',
  );
  const [originEditing, setOriginEditing] = useState(false);
  const [originOpen, setOriginOpen] = useState(false);
  const [originActiveIdx, setOriginActiveIdx] = useState(-1);
  const [originNavigated, setOriginNavigated] = useState(false);

  const [destSlug, setDestSlug] = useState(initialDest);
  const [destInput, setDestInput] = useState(initialDestStation?.name ?? '');
  const [destEditing, setDestEditing] = useState(false);
  const [destOpen, setDestOpen] = useState(false);
  const [destActiveIdx, setDestActiveIdx] = useState(-1);
  const [destNavigated, setDestNavigated] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const originWrapRef = useRef<HTMLDivElement>(null);
  const destWrapRef = useRef<HTMLDivElement>(null);
  const nearWrapRef = useRef<HTMLDivElement>(null);
  const originInputRef = useRef<HTMLInputElement>(null);
  const destInputRef = useRef<HTMLInputElement>(null);
  const nearInputRef = useRef<HTMLInputElement>(null);
  const tripTabRef = useRef<HTMLButtonElement>(null);
  const stationTabRef = useRef<HTMLButtonElement>(null);
  const nearTabRef = useRef<HTMLButtonElement>(null);

  const shouldLoadAllShards =
    lookupTab !== 'near' &&
    (originInput.trim().length >= 2 || destInput.trim().length >= 2);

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
    if (lookupTab !== 'near' && !geoRequested) {
      return;
    }
    if (typeof window === 'undefined' || geoIndex) {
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
  }, [lookupTab, geoRequested, geoIndex, indexAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      lookupTab !== 'near' ||
      !geoIndex ||
      nearInput.trim().length < 2
    ) {
      return;
    }
    const candidates = inferGeoRegionsForQuery(nearInput, geoIndex).filter(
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
  }, [lookupTab, geoIndex, nearInput, loadedPlaceRegions]);

  useEffect(() => {
    if (!originEditing && originSlug) {
      const found = stationBySlug.get(originSlug);
      if (found && originInput !== found.name) {
        setOriginInput(found.name);
      }
    }
    if (!destEditing && destSlug) {
      const found = stationBySlug.get(destSlug);
      if (found && destInput !== found.name) {
        setDestInput(found.name);
      }
    }
  }, [
    stationBySlug,
    originSlug,
    destSlug,
    originEditing,
    destEditing,
    originInput,
    destInput,
  ]);

  useEffect(() => {
    if (!originOpen || originActiveIdx < 0) {
      return;
    }
    const el = document.getElementById(`lookup-origin-opt-${originActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [originOpen, originActiveIdx]);

  useEffect(() => {
    if (!destOpen || destActiveIdx < 0) {
      return;
    }
    const el = document.getElementById(`lookup-dest-opt-${destActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [destOpen, destActiveIdx]);

  useEffect(() => {
    if (!nearOpen || nearActiveIdx < 0) {
      return;
    }
    const el = document.getElementById(`lookup-near-opt-${nearActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [nearOpen, nearActiveIdx]);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        originWrapRef.current &&
        target &&
        !originWrapRef.current.contains(target)
      ) {
        setOriginOpen(false);
        setOriginEditing(false);
        setOriginActiveIdx(-1);
        setOriginNavigated(false);
      }
      if (
        destWrapRef.current &&
        target &&
        !destWrapRef.current.contains(target)
      ) {
        setDestOpen(false);
        setDestEditing(false);
        setDestActiveIdx(-1);
        setDestNavigated(false);
      }
      if (
        nearWrapRef.current &&
        target &&
        !nearWrapRef.current.contains(target)
      ) {
        setNearOpen(false);
        setNearActiveIdx(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

  const originStation = stationBySlug.get(originSlug);

  useEffect(() => {
    const reg = originStation?.region;
    if (
      typeof window === 'undefined' ||
      !reg ||
      reg === 'japan' ||
      reg === 'national' ||
      shardsLoaded
    ) {
      return;
    }
    let active = true;
    void loadRegionSearchStations(reg).then((loaded) => {
      if (active && loaded && loaded.length > 0) {
        setAllStations((prev) => mergeLookupStations(prev, loaded));
      }
    });
    return () => {
      active = false;
    };
  }, [originStation?.region, shardsLoaded]);

  const reachableFeedsFromOrigin = useMemo(
    () => computeReachableFeeds(originStation?.feeds, activeFeedGraph, 4),
    [originStation, activeFeedGraph],
  );

  const reachableDestStations = useMemo(() => {
    const candidates = allStations.filter((s) => s.slug !== originSlug);
    if (!originSlug) {
      return candidates;
    }

    const featuredDestSlugs = new Set<string>();
    for (const pair of allTrips) {
      if (pair.originSlug === originSlug) {
        featuredDestSlugs.add(pair.destSlug);
      }
    }

    if (reachableFeedsFromOrigin.size === 0 && featuredDestSlugs.size === 0) {
      return candidates;
    }

    const reachable = candidates.filter((s) => {
      if (featuredDestSlugs.has(s.slug)) {
        return true;
      }
      return Boolean(
        s.feeds?.some((f) => reachableFeedsFromOrigin.has(f.toLowerCase())),
      );
    });

    return reachable.length > 0 ? reachable : candidates;
  }, [allStations, allTrips, originSlug, reachableFeedsFromOrigin]);

  const originSuggestions = useMemo(() => {
    const q = originEditing ? originInput.trim() : '';
    const scored = allStations
      .map((s) => ({station: s, score: rankLookupStation(s, q)}))
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.station.name.localeCompare(b.station.name),
      );
    return {
      total: scored.length,
      items: scored.slice(0, MAX_SUGGESTIONS).map((item) => item.station),
    };
  }, [allStations, originInput, originEditing]);

  const destSuggestions = useMemo(() => {
    const featuredForOrigin = new Set(
      allTrips
        .filter((t) => t.originSlug === originSlug)
        .map((t) => t.destSlug),
    );
    const originDirectFeeds = new Set(originStation?.feeds ?? []);
    const q = destEditing ? destInput.trim() : '';
    const scored = reachableDestStations
      .map((s) => {
        let score = rankLookupStation(s, q);
        if (score > 0) {
          if (featuredForOrigin.has(s.slug)) {
            score += 30;
          } else if (s.feeds?.some((f) => originDirectFeeds.has(f))) {
            score += 15;
          }
        }
        return {station: s, score};
      })
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.station.name.localeCompare(b.station.name),
      );
    return {
      total: scored.length,
      items: scored.slice(0, MAX_SUGGESTIONS).map((item) => item.station),
    };
  }, [
    reachableDestStations,
    allTrips,
    originSlug,
    originStation,
    destInput,
    destEditing,
  ]);

  const nearSuggestions = useMemo(() => {
    const q = nearInput.trim();
    if (q.length < 2) {
      return [];
    }
    return geoPlaces
      .map((place) => ({place, score: scoreGeoPlaceMatch(place, q)}))
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.place.region !== 'national') -
            Number(a.place.region !== 'national') ||
          a.place.label.localeCompare(b.place.label),
      )
      .slice(0, MAX_NEAR_SUGGESTIONS)
      .map((item) => item.place);
  }, [geoPlaces, nearInput]);

  const selectOrigin = (station: LookupStationOption) => {
    setOriginSlug(station.slug);
    setOriginInput(station.name);
    setOriginEditing(false);
    setOriginOpen(false);
    setOriginActiveIdx(-1);
    setOriginNavigated(false);
    setSubmitError('');

    if (destSlug) {
      if (destSlug === station.slug) {
        setDestSlug('');
        setDestInput('');
      } else {
        const currentDest = stationBySlug.get(destSlug);
        const origReachableFeeds = computeReachableFeeds(
          station.feeds,
          activeFeedGraph,
          4,
        );
        const sharesReachableFeed = Boolean(
          currentDest?.feeds?.some((f) =>
            origReachableFeeds.has(f.toLowerCase()),
          ),
        );
        const isFeaturedPair = allTrips.some(
          (t) => t.originSlug === station.slug && t.destSlug === destSlug,
        );
        if (
          origReachableFeeds.size > 0 &&
          !sharesReachableFeed &&
          !isFeaturedPair
        ) {
          setDestSlug('');
          setDestInput('');
        }
      }
    }
  };

  const selectDest = (station: LookupStationOption) => {
    setDestSlug(station.slug);
    setDestInput(station.name);
    setDestEditing(false);
    setDestOpen(false);
    setDestActiveIdx(-1);
    setDestNavigated(false);
    setSubmitError('');
  };

  const selectNearPlace = (place: GeoPlaceEntry) => {
    setSelectedNearPlace(place);
    setNearInput(place.label);
    setNearOpen(false);
    setNearActiveIdx(-1);
    setSubmitError('');
    setGpsStatus('');
  };

  const handleSwap = () => {
    if (!originSlug && !destSlug) {
      return;
    }
    const prevOrigSlug = originSlug;
    const prevOrigInput = originInput;
    const prevDestSlug = destSlug;
    const prevDestInput = destInput;

    setOriginSlug(prevDestSlug);
    setOriginInput(prevDestInput);
    setOriginEditing(false);
    setOriginOpen(false);
    setOriginActiveIdx(-1);
    setOriginNavigated(false);

    setDestSlug(prevOrigSlug);
    setDestInput(prevOrigInput);
    setDestEditing(false);
    setDestOpen(false);
    setDestActiveIdx(-1);
    setDestNavigated(false);
    setSubmitError('');
  };

  const resolveSlugFromInput = (
    slug: string,
    rawInput: string,
    pool: readonly LookupStationOption[],
  ): {slug: string; ambiguous: boolean} => {
    const trimmed = rawInput.trim();
    const selected = slug ? stationBySlug.get(slug) : undefined;
    if (selected) {
      if (
        trimmed === '' ||
        normalizeSearchText(trimmed) === normalizeSearchText(selected.name)
      ) {
        return {slug, ambiguous: false};
      }
    }
    const qNorm = normalizeSearchText(trimmed);
    if (!qNorm) {
      return {slug: '', ambiguous: false};
    }
    const exact = findUnambiguousStationMatch(pool, qNorm);
    if (exact) {
      return {slug: exact.slug, ambiguous: false};
    }
    const ranked = pool
      .map((s) => ({s, score: scoreStationSearch(s, trimmed)}))
      .filter((x) => x.score > 0);
    if (ranked.length === 1) {
      return {slug: ranked[0].s.slug, ambiguous: false};
    }
    return {slug: '', ambiguous: ranked.length > 1};
  };

  const isStationMode = !isCompact && lookupTab === 'station';
  const isNearMode = !isCompact && lookupTab === 'near';

  const submitNearLookup = async () => {
    setSubmitError('');
    setGpsStatus('');
    const trimmed = nearInput.trim();
    if (!trimmed) {
      setSubmitError(
        'Enter a neighborhood, ZIP code, or landmark, or use your location.',
      );
      nearInputRef.current?.focus();
      return;
    }

    if (
      selectedNearPlace &&
      normalizeSearchText(trimmed) ===
        normalizeSearchText(selectedNearPlace.label)
    ) {
      window.location.href = buildNearPlaceUrl(selectedNearPlace);
      return;
    }

    const activeGeoIdx = geoIndex ?? (await loadGeoIndex());
    if (activeGeoIdx && !geoIndex) {
      setGeoIndex(activeGeoIdx);
    }
    if (!activeGeoIdx) {
      const params = new URLSearchParams({q: trimmed, label: trimmed});
      window.location.href = `/near?${params.toString()}`;
      return;
    }

    const candidateRegions = inferGeoRegionsForQuery(trimmed, activeGeoIdx);
    const missingRegions = candidateRegions.filter(
      (r) => !loadedPlaceRegions.includes(r),
    );
    let combinedPlaces = [...geoPlaces];
    if (missingRegions.length > 0) {
      const lists = await Promise.all(
        missingRegions.map((r) => loadGeoPlaces(r)),
      );
      const nextLoaded: string[] = [];
      const fetched: GeoPlaceEntry[] = [];
      lists.forEach((list, i) => {
        if (list) {
          nextLoaded.push(missingRegions[i]);
          fetched.push(...list);
        }
      });
      if (nextLoaded.length > 0) {
        setLoadedPlaceRegions((prev) =>
          Array.from(new Set([...prev, ...nextLoaded])),
        );
        combinedPlaces = mergeGeoPlaces(combinedPlaces, fetched);
        setGeoPlaces(combinedPlaces);
      }
    }

    const best = resolveBestGeoPlace(combinedPlaces, trimmed);
    if (best) {
      window.location.href = buildNearPlaceUrl(best);
      return;
    }

    const params = new URLSearchParams({q: trimmed, label: trimmed});
    window.location.href = `/near?${params.toString()}`;
  };

  const submitLookup = async () => {
    if (isNearMode) {
      await submitNearLookup();
      return;
    }

    setSubmitError('');
    let workingStations = allStations;
    let originRes = resolveSlugFromInput(
      originSlug,
      originInput,
      workingStations,
    );

    if (!originRes.slug && originInput.trim().length >= 2 && !shardsLoaded) {
      const loaded = await loadAllRegionSearchStations();
      if (loaded && loaded.length > 0) {
        workingStations = mergeLookupStations(workingStations, loaded);
        setAllStations(workingStations);
        setShardsLoaded(true);
        originRes = resolveSlugFromInput(
          originSlug,
          originInput,
          workingStations,
        );
      }
    }

    const resolvedOrigin = originRes.slug;
    if (!resolvedOrigin) {
      if (originRes.ambiguous) {
        setOriginOpen(true);
        setOriginEditing(true);
        setOriginActiveIdx(0);
        setOriginNavigated(false);
        setSubmitError(
          `Multiple stations match "${originInput.trim()}" — select a city from the list.`,
        );
      } else {
        setSubmitError(
          isStationMode
            ? 'Select a matching station from the list.'
            : 'Select a matching origin station from the list.',
        );
      }
      originInputRef.current?.focus();
      return;
    }

    if (!isCompact && lookupTab === 'station') {
      window.location.href = `/station/${resolvedOrigin}`;
      return;
    }

    const trimmedDest = destInput.trim();
    if (!trimmedDest) {
      setSubmitError('Select a destination station to compare a trip.');
      destInputRef.current?.focus();
      return;
    }

    let workingDestPool = reachableDestStations;
    let destRes = resolveSlugFromInput(destSlug, trimmedDest, workingDestPool);
    if (!destRes.slug && trimmedDest.length >= 2 && !shardsLoaded) {
      const loaded = await loadAllRegionSearchStations();
      if (loaded && loaded.length > 0) {
        workingStations = mergeLookupStations(workingStations, loaded);
        setAllStations(workingStations);
        setShardsLoaded(true);
        workingDestPool = workingStations.filter(
          (s) => s.slug !== resolvedOrigin,
        );
        destRes = resolveSlugFromInput(destSlug, trimmedDest, workingDestPool);
      }
    }

    const resolvedDest = destRes.slug;
    if (resolvedDest && resolvedDest !== resolvedOrigin) {
      window.location.href = `/trip/${resolvedOrigin}/${resolvedDest}`;
      return;
    }

    if (resolvedDest === resolvedOrigin) {
      setSubmitError('Origin and destination stations must be different.');
      destInputRef.current?.focus();
      return;
    }

    if (destRes.ambiguous) {
      setDestOpen(true);
      setDestEditing(true);
      setDestActiveIdx(0);
      setDestNavigated(false);
      setSubmitError(
        `Multiple destinations match "${trimmedDest}" — select a city from the list.`,
      );
      destInputRef.current?.focus();
      return;
    }

    const resolvedOriginStation = workingStations.find(
      (s) => s.slug === resolvedOrigin,
    );
    setSubmitError(
      resolvedOriginStation
        ? `No connected route from ${resolvedOriginStation.name} matches "${trimmedDest}". Clear the origin or pick from suggestions.`
        : 'Select a matching destination station from the list.',
    );
    destInputRef.current?.focus();
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    void submitLookup();
  };

  const handleUseMyLocation = () => {
    setSubmitError('');
    setGpsStatus('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus(
        'Location services are unavailable in this browser. Enter a ZIP code, neighborhood, or landmark instead.',
      );
      nearInputRef.current?.focus();
      return;
    }
    setGpsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocating(false);
        const lat = quantizeCoord(pos.coords.latitude);
        const lon = quantizeCoord(pos.coords.longitude);
        const params = new URLSearchParams({
          lat: String(lat),
          lon: String(lon),
          gps: '1',
        });
        window.location.href = `/near?${params.toString()}`;
      },
      (err) => {
        setGpsLocating(false);
        if (err.code === 1) {
          setGpsStatus(
            'Location access was blocked. Enter a neighborhood, ZIP code, or landmark instead.',
          );
        } else {
          setGpsStatus(
            'Unable to determine your location right now. Enter a neighborhood, ZIP code, or landmark instead.',
          );
        }
        nearInputRef.current?.focus();
      },
      {enableHighAccuracy: false, timeout: 10000, maximumAge: 60000},
    );
  };

  const createKeyDownHandler =
    (
      items: readonly LookupStationOption[],
      open: boolean,
      activeIdx: number,
      editing: boolean,
      navigated: boolean,
      setOpen: (v: boolean) => void,
      setEditing: (v: boolean) => void,
      setActiveIdx: (fn: (prev: number) => number) => void,
      setNavigated: (v: boolean) => void,
      onPick: (st: LookupStationOption) => void,
    ) =>
    (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
        if (items.length === 0) {
          setActiveIdx(() => -1);
          return;
        }
        setNavigated(true);
        setActiveIdx((i) => (i < 0 ? 0 : Math.min(items.length - 1, i + 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length === 0) {
          setActiveIdx(() => -1);
          return;
        }
        setNavigated(true);
        setActiveIdx((i) => (i <= 0 ? 0 : i - 1));
      } else if (e.key === 'Enter') {
        if (
          open &&
          items.length > 0 &&
          activeIdx >= 0 &&
          activeIdx < items.length &&
          (editing || navigated)
        ) {
          e.preventDefault();
          onPick(items[activeIdx]);
        } else {
          e.preventDefault();
          setOpen(false);
          setEditing(false);
          setNavigated(false);
          void submitLookup();
        }
      } else if (e.key === 'Escape') {
        setOpen(false);
        setNavigated(false);
      } else if (e.key === 'Tab') {
        setOpen(false);
        setEditing(false);
        setNavigated(false);
      }
    };

  const handleOriginKeyDown = createKeyDownHandler(
    originSuggestions.items,
    originOpen,
    originActiveIdx,
    originEditing,
    originNavigated,
    setOriginOpen,
    setOriginEditing,
    setOriginActiveIdx,
    setOriginNavigated,
    selectOrigin,
  );

  const handleDestKeyDown = createKeyDownHandler(
    destSuggestions.items,
    destOpen,
    destActiveIdx,
    destEditing,
    destNavigated,
    setDestOpen,
    setDestEditing,
    setDestActiveIdx,
    setDestNavigated,
    selectDest,
  );

  const handleNearKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setNearOpen(true);
      if (nearSuggestions.length === 0) {
        setNearActiveIdx(-1);
        return;
      }
      setNearActiveIdx((i) =>
        i < 0 ? 0 : Math.min(nearSuggestions.length - 1, i + 1),
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (nearSuggestions.length === 0) {
        setNearActiveIdx(-1);
        return;
      }
      setNearActiveIdx((i) => (i <= 0 ? 0 : i - 1));
    } else if (e.key === 'Enter') {
      if (
        nearOpen &&
        nearSuggestions.length > 0 &&
        nearActiveIdx >= 0 &&
        nearActiveIdx < nearSuggestions.length
      ) {
        e.preventDefault();
        const chosen = nearSuggestions[nearActiveIdx];
        selectNearPlace(chosen);
        window.location.href = buildNearPlaceUrl(chosen);
      } else {
        e.preventDefault();
        setNearOpen(false);
        void submitNearLookup();
      }
    } else if (e.key === 'Escape') {
      setNearOpen(false);
      setNearActiveIdx(-1);
    } else if (e.key === 'Tab') {
      setNearOpen(false);
      setNearActiveIdx(-1);
    }
  };

  const switchLookupTab = (next: LookupTabMode) => {
    setLookupTab(next);
    setSubmitError('');
    setGpsStatus('');
    if (next === 'station' || next === 'near') {
      setDestOpen(false);
      setDestEditing(false);
      setDestActiveIdx(-1);
      setDestNavigated(false);
    }
    if (next === 'near') {
      setOriginOpen(false);
      setOriginEditing(false);
      setOriginActiveIdx(-1);
      setOriginNavigated(false);
      ensureGeoIndexLoaded();
    } else {
      setNearOpen(false);
      setNearActiveIdx(-1);
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent) => {
    if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'Home' ||
      e.key === 'End'
    ) {
      e.preventDefault();
      const idx = TAB_ORDER.indexOf(lookupTab);
      let next: LookupTabMode;
      if (e.key === 'Home') {
        next = 'trip';
      } else if (e.key === 'End') {
        next = 'near';
      } else if (e.key === 'ArrowLeft') {
        next = TAB_ORDER[(idx + TAB_ORDER.length - 1) % TAB_ORDER.length];
      } else {
        next = TAB_ORDER[(idx + 1) % TAB_ORDER.length];
      }
      switchLookupTab(next);
      if (next === 'trip') {
        tripTabRef.current?.focus();
      } else if (next === 'station') {
        stationTabRef.current?.focus();
      } else {
        nearTabRef.current?.focus();
      }
    }
  };

  const compactCls = isCompact ? ' is-compact' : '';
  const hasOrigin = Boolean(originSlug || originInput.trim());
  const hasDest = Boolean(destSlug || destInput.trim());
  const hasNear = Boolean(nearInput.trim());
  const canSubmit = isNearMode
    ? hasNear && !gpsLocating
    : isStationMode
      ? hasOrigin
      : isCompact
        ? hasOrigin
        : hasOrigin && hasDest;

  const originNoun = isStationMode ? 'station' : 'origin station';
  const liveStatus = isNearMode
    ? nearOpen && nearInput.trim().length >= 2
      ? nearSuggestions.length === 0
        ? 'No matching places in covered metros.'
        : `${nearSuggestions.length} matching location${nearSuggestions.length === 1 ? '' : 's'} found.`
      : ''
    : originOpen
      ? originSuggestions.items.length === 0
        ? `No matching ${originNoun}s found.`
        : `${originSuggestions.total} ${originNoun}${originSuggestions.total === 1 ? '' : 's'} found, showing ${originSuggestions.items.length}.`
      : destOpen
        ? destSuggestions.items.length === 0
          ? 'No matching destination stations found.'
          : `${destSuggestions.total} reachable destination ${destSuggestions.total === 1 ? 'station' : 'stations'} found, showing ${destSuggestions.items.length}.`
        : '';

  const destEmptyContent = (
    <>
      <span>
        {originStation && destInput.trim()
          ? `No reachable destinations from ${originStation.name} match "${destInput.trim()}".`
          : destInput.trim()
            ? `No destinations match "${destInput.trim()}".`
            : 'Type a destination name or city.'}
      </span>
      {originStation && destInput.trim() && (
        <button
          type="button"
          class="lookup-empty-action"
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => {
            setOriginSlug('');
            setOriginInput('');
            setOriginEditing(true);
            setOriginActiveIdx(-1);
            setOriginNavigated(false);
            setDestActiveIdx(-1);
            setDestNavigated(false);
            setSubmitError('');
            destInputRef.current?.focus();
          }}
        >
          Clear origin to search all stations
        </button>
      )}
    </>
  );

  const nearSafeActiveIdx =
    nearActiveIdx >= 0 && nearActiveIdx < nearSuggestions.length
      ? nearActiveIdx
      : -1;
  const nearActiveDescendant =
    nearOpen && nearSafeActiveIdx >= 0
      ? `lookup-near-opt-${nearSafeActiveIdx}`
      : undefined;

  const nearPanelBody = (
    <>
      <div class="lookup-near-row">
        <div
          ref={nearWrapRef}
          class="lookup-field lookup-near-field"
          onBlur={(e) => {
            const related = e.relatedTarget as Node | null;
            if (
              nearWrapRef.current &&
              related &&
              !nearWrapRef.current.contains(related)
            ) {
              setNearOpen(false);
              setNearActiveIdx(-1);
            }
          }}
        >
          <label for="lookup-near" class="lookup-label">
            Neighborhood, ZIP, or landmark
          </label>
          <div class="lookup-input-wrap">
            <input
              ref={nearInputRef}
              id="lookup-near"
              type="text"
              role="combobox"
              aria-label="Neighborhood, ZIP, or landmark"
              aria-expanded={nearOpen && nearSuggestions.length > 0}
              aria-autocomplete="list"
              aria-controls={
                nearOpen && nearSuggestions.length > 0
                  ? 'lookup-near-list'
                  : undefined
              }
              aria-activedescendant={nearActiveDescendant}
              autocomplete="off"
              placeholder="ZIP or neighborhood..."
              value={nearInput}
              class="lookup-input lookup-input--near"
              onFocus={() => {
                ensureGeoIndexLoaded();
                if (nearInput.trim().length >= 2) {
                  setNearOpen(true);
                  setNearActiveIdx(-1);
                }
              }}
              onInput={(e) => {
                const val = (e.currentTarget as HTMLInputElement).value;
                setNearInput(val);
                setSelectedNearPlace(null);
                setNearOpen(val.trim().length >= 2);
                setNearActiveIdx(-1);
                setSubmitError('');
                setGpsStatus('');
                ensureGeoIndexLoaded();
              }}
              onKeyDown={handleNearKeyDown}
            />
            {nearInput && (
              <button
                type="button"
                aria-label="Clear location"
                onClick={() => {
                  setNearInput('');
                  setSelectedNearPlace(null);
                  setNearOpen(false);
                  setNearActiveIdx(-1);
                  setSubmitError('');
                  setGpsStatus('');
                  nearInputRef.current?.focus();
                }}
                class="lookup-clear-btn"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>

          {nearOpen && nearSuggestions.length > 0 && (
            <div class="lookup-popover">
              <div
                id="lookup-near-list"
                role="listbox"
                aria-label="Matching places"
                class="lookup-listbox"
              >
                {nearSuggestions.map((place, idx) => {
                  const isHighlighted = idx === nearSafeActiveIdx;
                  const regionLabel =
                    REGION_META[place.region]?.label ?? place.region;
                  return (
                    <button
                      key={`${place.region}-${place.kind}-${place.key}-${place.label}`}
                      id={`lookup-near-opt-${idx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onClick={() => selectNearPlace(place)}
                      onMouseMove={(e) => {
                        if (
                          nearSafeActiveIdx !== idx &&
                          (e.movementX !== 0 || e.movementY !== 0)
                        ) {
                          setNearActiveIdx(idx);
                        }
                      }}
                      class={`lookup-option${isHighlighted ? ' is-highlighted' : ''}`}
                    >
                      <span class="lookup-option-top">
                        <span class="lookup-option-name">{place.label}</span>
                        <span class="lookup-option-agency">{regionLabel}</span>
                      </span>
                      <span class="lookup-option-meta">
                        <span class="lookup-city-pill">
                          {formatPlaceOptionKind(place)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleUseMyLocation}
          disabled={gpsLocating}
          class="lookup-gps-btn"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            class="lookup-gps-icon"
          >
            <circle
              cx="8"
              cy="8"
              r="5"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <circle cx="8" cy="8" r="1.5" fill="currentColor" />
            <path
              d="M8 1v2M8 13v2M1 8h2M13 8h2"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
          <span>{gpsLocating ? 'Locating...' : 'Use my location'}</span>
        </button>
      </div>

      {gpsStatus && (
        <div role="status" class="lookup-gps-status">
          {gpsStatus}
        </div>
      )}

      {submitError && (
        <div role="alert" class="lookup-error">
          {submitError}
        </div>
      )}

      <div class="lookup-hero-meta lookup-near-helper">
        Find nearby stations (straight-line distance) &amp; transit convenience
        across 10 metros
      </div>

      <div class="lookup-near-actions">
        <button type="submit" disabled={!canSubmit} class="lookup-submit-btn">
          Find Nearby Stations
        </button>
      </div>

      <div class="lookup-examples" aria-label="Example locations across metros">
        <span class="lookup-examples-label">Examples:</span>
        <div class="lookup-examples-list">
          {NEAR_EXAMPLES.map((ex) => (
            <a key={ex.href} href={ex.href} class="lookup-example-chip">
              {ex.label}
            </a>
          ))}
        </div>
      </div>
    </>
  );

  const lookupPanelBody = isNearMode ? (
    nearPanelBody
  ) : (
    <>
      <div class={isStationMode ? 'lookup-field' : `lookup-grid${compactCls}`}>
        <StationCombobox
          inputId="lookup-origin"
          listId="lookup-origin-list"
          optionIdPrefix="lookup-origin-opt"
          label={isStationMode ? 'Station' : 'From'}
          ariaLabel={isStationMode ? 'Station search' : 'From station'}
          placeholder={
            isStationMode
              ? 'Station name or city...'
              : 'SF, NYC, Chicago, DC...'
          }
          clearAriaLabel={
            isStationMode ? 'Clear station' : 'Clear origin station'
          }
          inputValue={originInput}
          selectedSlug={originSlug}
          open={originOpen}
          activeIdx={originActiveIdx}
          suggestions={originSuggestions.items}
          totalMatches={originSuggestions.total}
          compactCls={compactCls}
          moreHintSuffix="stations — keep typing to narrow"
          formatAgencyLabel={formatAgencyLabel}
          wrapRef={originWrapRef}
          inputRef={originInputRef}
          onBlurOutside={() => {
            setOriginOpen(false);
            setOriginEditing(false);
            setOriginActiveIdx(-1);
            setOriginNavigated(false);
          }}
          onFocusInput={() => {
            setOriginOpen(true);
            setOriginActiveIdx(-1);
            setOriginNavigated(false);
          }}
          onClickInput={() => setOriginOpen(true)}
          onInputText={(val) => {
            setOriginInput(val);
            setOriginEditing(true);
            setOriginOpen(true);
            setOriginActiveIdx(-1);
            setOriginNavigated(false);
            setSubmitError('');
            const qNorm = normalizeSearchText(val);
            if (!qNorm) {
              setOriginSlug('');
              return;
            }
            const exact = findUnambiguousStationMatch(allStations, qNorm);
            setOriginSlug(exact ? exact.slug : '');
          }}
          onKeyDownInput={handleOriginKeyDown}
          onClear={() => {
            setOriginSlug('');
            setOriginInput('');
            setOriginEditing(true);
            setOriginOpen(true);
            setOriginActiveIdx(-1);
            setOriginNavigated(false);
            setSubmitError('');
            originInputRef.current?.focus();
          }}
          onSelectStation={selectOrigin}
          onHighlightIdx={setOriginActiveIdx}
        />

        {!isStationMode && (
          <>
            <button
              type="button"
              onClick={handleSwap}
              aria-label="Swap origin and destination"
              title="Swap stations"
              class={`lookup-swap-btn${compactCls}`}
            >
              <span aria-hidden="true">⇄</span>
            </button>

            <StationCombobox
              inputId="lookup-dest"
              listId="lookup-dest-list"
              optionIdPrefix="lookup-dest-opt"
              label="To"
              ariaLabel="To station"
              placeholder="Destination station..."
              clearAriaLabel="Clear destination station"
              inputValue={destInput}
              selectedSlug={destSlug}
              open={destOpen}
              activeIdx={destActiveIdx}
              suggestions={destSuggestions.items}
              totalMatches={destSuggestions.total}
              compactCls={compactCls}
              moreHintSuffix="reachable stops"
              formatAgencyLabel={formatAgencyLabel}
              emptyContent={destEmptyContent}
              wrapRef={destWrapRef}
              inputRef={destInputRef}
              onBlurOutside={() => {
                setDestOpen(false);
                setDestEditing(false);
                setDestActiveIdx(-1);
                setDestNavigated(false);
              }}
              onFocusInput={() => {
                setDestOpen(true);
                setDestActiveIdx(-1);
                setDestNavigated(false);
              }}
              onClickInput={() => setDestOpen(true)}
              onInputText={(val) => {
                setDestInput(val);
                setDestEditing(true);
                setDestOpen(true);
                setDestActiveIdx(-1);
                setDestNavigated(false);
                setSubmitError('');
                const qNorm = normalizeSearchText(val);
                if (!qNorm) {
                  setDestSlug('');
                  return;
                }
                const exact = findUnambiguousStationMatch(
                  reachableDestStations,
                  qNorm,
                );
                setDestSlug(exact ? exact.slug : '');
              }}
              onKeyDownInput={handleDestKeyDown}
              onClear={() => {
                setDestSlug('');
                setDestInput('');
                setDestEditing(true);
                setDestOpen(true);
                setDestActiveIdx(-1);
                setDestNavigated(false);
                setSubmitError('');
                destInputRef.current?.focus();
              }}
              onSelectStation={selectDest}
              onHighlightIdx={setDestActiveIdx}
            />
          </>
        )}

        {isCompact && (
          <button type="submit" disabled={!canSubmit} class="lookup-go-btn">
            Go
          </button>
        )}
      </div>

      {indexError && (
        <div
          role="alert"
          class={`lookup-error lookup-error--index${compactCls}`}
        >
          <span>
            Unable to load the full station directory. Featured stations remain
            searchable — retry when back online.
          </span>
          <button
            type="button"
            disabled={indexLoading}
            onClick={() => setIndexAttempt((n) => n + 1)}
            class="lookup-retry-btn"
          >
            {indexLoading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      {submitError && (
        <div role="alert" class={`lookup-error${compactCls}`}>
          {submitError}
        </div>
      )}

      {!isCompact && (
        <>
          <div class="lookup-hero-foot">
            <div class="lookup-hero-meta">
              Search {(liveTotalCount ?? allStations.length).toLocaleString()}{' '}
              fixed-route stations across 10 North American metros (47 official
              transit schedules), Amtrak &amp; Shinkansen
            </div>
            <div class="lookup-hero-actions">
              <button
                type="submit"
                disabled={!canSubmit}
                class="lookup-submit-btn"
              >
                {isStationMode ? 'Open Station Board' : 'Check Wait Grade'}
              </button>
            </div>
          </div>

          {!isStationMode && (
            <div
              class="lookup-examples"
              aria-label="Example corridors across metros"
            >
              <span class="lookup-examples-label">Examples:</span>
              <div class="lookup-examples-list">
                {HERO_EXAMPLES.map((ex) => {
                  const orig = allStations.find(
                    (s) =>
                      s.slug === ex.originSlug ||
                      s.aliases?.includes(ex.originSlug),
                  );
                  const dest = allStations.find(
                    (s) =>
                      s.slug === ex.destSlug ||
                      s.aliases?.includes(ex.destSlug),
                  );
                  const origSlug = orig?.slug ?? ex.originSlug;
                  const destSlug = dest?.slug ?? ex.destSlug;
                  return (
                    <a
                      key={`${ex.originSlug}-${ex.destSlug}`}
                      href={`/trip/${origSlug}/${destSlug}`}
                      class="lookup-example-chip"
                    >
                      {ex.label}
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );

  const activeTabId =
    lookupTab === 'near'
      ? 'tl-tab-near'
      : lookupTab === 'station'
        ? 'tl-tab-station'
        : 'tl-tab-trip';

  return (
    <form
      onSubmit={handleSubmit}
      class={isCompact ? 'lookup-form--compact' : 'web-card lookup-form'}
    >
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {!isCompact && (
        <div class="tl-tabs" role="tablist" aria-label="Lookup mode">
          <button
            ref={tripTabRef}
            id="tl-tab-trip"
            type="button"
            role="tab"
            tabIndex={lookupTab === 'trip' ? 0 : -1}
            aria-selected={lookupTab === 'trip'}
            aria-controls="tl-panel-lookup"
            onKeyDown={handleTabKeyDown}
            class={`tl-tab${lookupTab === 'trip' ? ' is-active' : ''}`}
            onClick={() => switchLookupTab('trip')}
          >
            Trip
          </button>
          <button
            ref={stationTabRef}
            id="tl-tab-station"
            type="button"
            role="tab"
            tabIndex={lookupTab === 'station' ? 0 : -1}
            aria-selected={lookupTab === 'station'}
            aria-controls="tl-panel-lookup"
            onKeyDown={handleTabKeyDown}
            class={`tl-tab${lookupTab === 'station' ? ' is-active' : ''}`}
            onClick={() => switchLookupTab('station')}
          >
            Station
          </button>
          <button
            ref={nearTabRef}
            id="tl-tab-near"
            type="button"
            role="tab"
            tabIndex={lookupTab === 'near' ? 0 : -1}
            aria-selected={lookupTab === 'near'}
            aria-controls="tl-panel-lookup"
            onKeyDown={handleTabKeyDown}
            onFocus={ensureGeoIndexLoaded}
            class={`tl-tab${lookupTab === 'near' ? ' is-active' : ''}`}
            onClick={() => switchLookupTab('near')}
          >
            Near Me
          </button>
        </div>
      )}

      {!isCompact ? (
        <div id="tl-panel-lookup" role="tabpanel" aria-labelledby={activeTabId}>
          {lookupPanelBody}
        </div>
      ) : (
        lookupPanelBody
      )}
    </form>
  );
}
