import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {
  computeReachableFeeds,
  findUnambiguousStationMatch,
  normalizeSearchText,
  scoreStationSearch,
} from '../core/search.js';
import type {GeoPlaceEntry} from '../core/types.js';
import {
  type LookupStationOption,
  quantizeCoord,
  resolveBestGeoPlace,
  scoreGeoPlaceMatch,
} from './client-index.js';
import {FeaturedTripsStrip} from './FeaturedTripsStrip.js';
import {StationCombobox} from './StationCombobox.js';
import './TripLookup.css';
import {
  type LookupTripPair,
  type UnifiedLookupOption,
  buildNearPlaceUrl,
  formatFallbackFeedName,
  rankLookupStation,
} from './trip-lookup-state.js';
import {UnifiedPlaceCombobox} from './UnifiedPlaceCombobox.js';
import {useLookupData} from './use-lookup-data.js';

export type {LookupStationOption, LookupTripPair};

/** Props for the accessible origin/destination and unified station-or-place lookup widget. */
export interface TripLookupProps {
  readonly stations: readonly LookupStationOption[];
  readonly trips?: readonly LookupTripPair[];
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly feedMeta?: Readonly<Record<string, {readonly name: string}>>;
  readonly totalStationCount?: number;
  readonly initialOrigin?: string;
  readonly initialDest?: string;
  readonly variant?: 'hero' | 'compact';
}

type LookupTabMode = 'trip' | 'station';

const MAX_SUGGESTIONS = 28;
const MAX_UNIFIED_SUGGESTIONS = 20;
const TAB_ORDER: readonly LookupTabMode[] = ['trip', 'station'];

/**
 * Dual-mode tabbed transit lookup widget supporting Trip O-D and unified Station-or-place search.
 */
export function TripLookup({
  stations,
  trips = [],
  feedGraph,
  feedMeta,
  initialOrigin = '',
  initialDest = '',
  variant = 'hero',
}: TripLookupProps) {
  const isCompact = variant === 'compact';
  const [lookupTab, setLookupTab] = useState<LookupTabMode>('trip');
  const isUnifiedMode = !isCompact && lookupTab === 'station';

  const [originSlug, setOriginSlug] = useState(initialOrigin);
  const [originInput, setOriginInput] = useState(() => {
    if (!initialOrigin) {
      return '';
    }
    return stations.find((s) => s.slug === initialOrigin)?.name ?? '';
  });
  const [originEditing, setOriginEditing] = useState(false);
  const [originOpen, setOriginOpen] = useState(false);
  const [originActiveIdx, setOriginActiveIdx] = useState(-1);
  const [originNavigated, setOriginNavigated] = useState(false);

  const [destSlug, setDestSlug] = useState(initialDest);
  const [destInput, setDestInput] = useState(() => {
    if (!initialDest) {
      return '';
    }
    return stations.find((s) => s.slug === initialDest)?.name ?? '';
  });
  const [destEditing, setDestEditing] = useState(false);
  const [destOpen, setDestOpen] = useState(false);
  const [destActiveIdx, setDestActiveIdx] = useState(-1);
  const [destNavigated, setDestNavigated] = useState(false);

  const [unifiedInput, setUnifiedInput] = useState('');
  const [unifiedEditing, setUnifiedEditing] = useState(false);
  const [unifiedStationSlug, setUnifiedStationSlug] = useState('');
  const [unifiedPlace, setUnifiedPlace] = useState<GeoPlaceEntry | null>(null);
  const [unifiedOpen, setUnifiedOpen] = useState(false);
  const [unifiedActiveIdx, setUnifiedActiveIdx] = useState(-1);
  const [unifiedNavigated, setUnifiedNavigated] = useState(false);

  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');
  const [submitError, setSubmitError] = useState('');

  const originWrapRef = useRef<HTMLDivElement>(null);
  const destWrapRef = useRef<HTMLDivElement>(null);
  const unifiedWrapRef = useRef<HTMLDivElement>(null);
  const originInputRef = useRef<HTMLInputElement>(null);
  const destInputRef = useRef<HTMLInputElement>(null);
  const unifiedInputRef = useRef<HTMLInputElement>(null);
  const tripTabRef = useRef<HTMLButtonElement>(null);
  const stationTabRef = useRef<HTMLButtonElement>(null);

  const shouldLoadAllShards = isUnifiedMode
    ? unifiedInput.trim().length >= 2
    : originInput.trim().length >= 2 || destInput.trim().length >= 2;

  const initialOriginRegion = useMemo(
    () => stations.find((s) => s.slug === originSlug)?.region,
    [stations, originSlug],
  );

  const {
    allStations,
    allTrips,
    activeFeedGraph,
    activeFeedMeta,
    indexLoading,
    indexError,
    retryIndex,
    ensureGeoIndexLoaded,
    ensureAllShardsLoaded,
    resolveGeoPlacesForQuery,
    geoPlaces,
  } = useLookupData({
    initialStations: stations,
    initialTrips: trips,
    initialFeedGraph: feedGraph,
    initialFeedMeta: feedMeta,
    shouldLoadAllShards,
    originRegion: initialOriginRegion,
    isUnifiedTabActive: isUnifiedMode,
    unifiedQuery: unifiedInput,
  });

  const stationBySlug = useMemo(() => {
    const map = new Map<string, LookupStationOption>();
    for (const s of allStations) {
      map.set(s.slug, s);
    }
    return map;
  }, [allStations]);

  const originStation = stationBySlug.get(originSlug);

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
    document
      .getElementById(`lookup-origin-opt-${originActiveIdx}`)
      ?.scrollIntoView({block: 'nearest'});
  }, [originOpen, originActiveIdx]);

  useEffect(() => {
    if (!destOpen || destActiveIdx < 0) {
      return;
    }
    document
      .getElementById(`lookup-dest-opt-${destActiveIdx}`)
      ?.scrollIntoView({block: 'nearest'});
  }, [destOpen, destActiveIdx]);

  useEffect(() => {
    if (!unifiedOpen || unifiedActiveIdx < 0) {
      return;
    }
    document
      .getElementById(`lookup-unified-opt-${unifiedActiveIdx}`)
      ?.scrollIntoView({block: 'nearest'});
  }, [unifiedOpen, unifiedActiveIdx]);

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
        unifiedWrapRef.current &&
        target &&
        !unifiedWrapRef.current.contains(target)
      ) {
        setUnifiedOpen(false);
        setUnifiedEditing(false);
        setUnifiedActiveIdx(-1);
        setUnifiedNavigated(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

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
    const reachable = candidates.filter(
      (s) =>
        featuredDestSlugs.has(s.slug) ||
        Boolean(
          s.feeds?.some((f) => reachableFeedsFromOrigin.has(f.toLowerCase())),
        ),
    );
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

  const unifiedSuggestions = useMemo(() => {
    const q = unifiedEditing ? unifiedInput.trim() : '';
    const stationItems = allStations
      .map((station) => ({
        opt: {kind: 'station', station} as UnifiedLookupOption,
        score: rankLookupStation(station, q) + (q ? 10 : 0),
        label: station.name,
      }))
      .filter((item) => item.score > 0);
    const placeItems =
      q.length >= 2
        ? geoPlaces
            .map((place) => ({
              opt: {kind: 'place', place} as UnifiedLookupOption,
              score: scoreGeoPlaceMatch(place, q),
              label: place.label,
            }))
            .filter((item) => item.score > 0)
        : [];
    const combined = [...stationItems, ...placeItems].sort(
      (a, b) => b.score - a.score || a.label.localeCompare(b.label),
    );
    return {
      total: combined.length,
      items: combined.slice(0, MAX_UNIFIED_SUGGESTIONS).map((x) => x.opt),
    };
  }, [allStations, geoPlaces, unifiedInput, unifiedEditing]);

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

  const selectUnifiedStation = (station: LookupStationOption) => {
    setUnifiedStationSlug(station.slug);
    setUnifiedPlace(null);
    setUnifiedInput(station.name);
    setUnifiedEditing(false);
    setUnifiedOpen(false);
    setUnifiedActiveIdx(-1);
    setUnifiedNavigated(false);
    setSubmitError('');
    setGpsStatus('');
  };

  const selectUnifiedPlace = (place: GeoPlaceEntry) => {
    setUnifiedPlace(place);
    setUnifiedStationSlug('');
    setUnifiedInput(place.label);
    setUnifiedEditing(false);
    setUnifiedOpen(false);
    setUnifiedActiveIdx(-1);
    setUnifiedNavigated(false);
    setSubmitError('');
    setGpsStatus('');
  };

  const handleSwap = () => {
    if (!originSlug && !destSlug) {
      return;
    }
    const prevOrigSlug = originSlug;
    const prevOrigInput = originInput;
    setOriginSlug(destSlug);
    setOriginInput(destInput);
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
    if (
      selected &&
      (trimmed === '' ||
        normalizeSearchText(trimmed) === normalizeSearchText(selected.name))
    ) {
      return {slug, ambiguous: false};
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

  const submitUnifiedLookup = async () => {
    setSubmitError('');
    setGpsStatus('');
    const trimmed = unifiedInput.trim();
    if (!trimmed) {
      setSubmitError('Enter a station, neighborhood, ZIP code, or landmark.');
      unifiedInputRef.current?.focus();
      return;
    }

    if (
      unifiedStationSlug &&
      normalizeSearchText(trimmed) ===
        normalizeSearchText(stationBySlug.get(unifiedStationSlug)?.name ?? '')
    ) {
      window.location.href = `/station/${unifiedStationSlug}`;
      return;
    }
    if (
      unifiedPlace &&
      normalizeSearchText(trimmed) === normalizeSearchText(unifiedPlace.label)
    ) {
      window.location.href = buildNearPlaceUrl(unifiedPlace);
      return;
    }

    const workingStations =
      trimmed.length >= 2 ? await ensureAllShardsLoaded() : allStations;
    const stationMatch = resolveSlugFromInput(
      unifiedStationSlug,
      trimmed,
      workingStations,
    );
    if (stationMatch.slug) {
      window.location.href = `/station/${stationMatch.slug}`;
      return;
    }

    const combinedPlaces = await resolveGeoPlacesForQuery(trimmed);
    const bestPlace = resolveBestGeoPlace(combinedPlaces, trimmed);
    if (bestPlace) {
      window.location.href = buildNearPlaceUrl(bestPlace);
      return;
    }

    if (stationMatch.ambiguous) {
      setUnifiedOpen(true);
      setUnifiedEditing(true);
      setUnifiedActiveIdx(0);
      setUnifiedNavigated(false);
      setSubmitError(
        `Multiple matches for "${trimmed}" — pick one from the list.`,
      );
      unifiedInputRef.current?.focus();
      return;
    }

    const params = new URLSearchParams({q: trimmed, label: trimmed});
    window.location.href = `/near?${params.toString()}`;
  };

  const submitLookup = async () => {
    if (isUnifiedMode) {
      await submitUnifiedLookup();
      return;
    }

    setSubmitError('');
    let workingStations = allStations;
    let originRes = resolveSlugFromInput(
      originSlug,
      originInput,
      workingStations,
    );
    if (!originRes.slug && originInput.trim().length >= 2) {
      workingStations = await ensureAllShardsLoaded();
      originRes = resolveSlugFromInput(
        originSlug,
        originInput,
        workingStations,
      );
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
        setSubmitError('Select a matching origin station from the list.');
      }
      originInputRef.current?.focus();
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
    if (!destRes.slug && trimmedDest.length >= 2) {
      workingStations = await ensureAllShardsLoaded();
      workingDestPool = workingStations.filter(
        (s) => s.slug !== resolvedOrigin,
      );
      destRes = resolveSlugFromInput(destSlug, trimmedDest, workingDestPool);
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

  const handleUseMyLocation = () => {
    setSubmitError('');
    setGpsStatus('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus(
        'Location services are unavailable in this browser. Enter a ZIP code, neighborhood, or landmark instead.',
      );
      unifiedInputRef.current?.focus();
      return;
    }
    setGpsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocating(false);
        const params = new URLSearchParams({
          lat: String(quantizeCoord(pos.coords.latitude)),
          lon: String(quantizeCoord(pos.coords.longitude)),
          gps: '1',
        });
        window.location.href = `/near?${params.toString()}`;
      },
      (err) => {
        setGpsLocating(false);
        setGpsStatus(
          err.code === 1
            ? 'Location access was blocked. Enter a neighborhood, ZIP code, or landmark instead.'
            : 'Unable to determine your location right now. Enter a neighborhood, ZIP code, or landmark instead.',
        );
        unifiedInputRef.current?.focus();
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

  const handleUnifiedKeyDown = (e: KeyboardEvent) => {
    const items = unifiedSuggestions.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setUnifiedOpen(true);
      if (items.length === 0) {
        setUnifiedActiveIdx(-1);
        return;
      }
      setUnifiedNavigated(true);
      setUnifiedActiveIdx((i) =>
        i < 0 ? 0 : Math.min(items.length - 1, i + 1),
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length === 0) {
        setUnifiedActiveIdx(-1);
        return;
      }
      setUnifiedNavigated(true);
      setUnifiedActiveIdx((i) => (i <= 0 ? 0 : i - 1));
    } else if (e.key === 'Enter') {
      if (
        unifiedOpen &&
        items.length > 0 &&
        unifiedActiveIdx >= 0 &&
        unifiedActiveIdx < items.length &&
        (unifiedEditing || unifiedNavigated)
      ) {
        e.preventDefault();
        const chosen = items[unifiedActiveIdx];
        if (chosen.kind === 'station') {
          selectUnifiedStation(chosen.station);
          window.location.href = `/station/${chosen.station.slug}`;
        } else {
          selectUnifiedPlace(chosen.place);
          window.location.href = buildNearPlaceUrl(chosen.place);
        }
      } else {
        e.preventDefault();
        setUnifiedOpen(false);
        setUnifiedEditing(false);
        setUnifiedNavigated(false);
        void submitUnifiedLookup();
      }
    } else if (e.key === 'Escape') {
      setUnifiedOpen(false);
      setUnifiedNavigated(false);
    } else if (e.key === 'Tab') {
      setUnifiedOpen(false);
      setUnifiedEditing(false);
      setUnifiedNavigated(false);
    }
  };

  const switchLookupTab = (next: LookupTabMode) => {
    setLookupTab(next);
    setSubmitError('');
    setGpsStatus('');
    if (next === 'station') {
      setOriginOpen(false);
      setOriginEditing(false);
      setOriginActiveIdx(-1);
      setOriginNavigated(false);
      setDestOpen(false);
      setDestEditing(false);
      setDestActiveIdx(-1);
      setDestNavigated(false);
      ensureGeoIndexLoaded();
    } else {
      setUnifiedOpen(false);
      setUnifiedEditing(false);
      setUnifiedActiveIdx(-1);
      setUnifiedNavigated(false);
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
      const next: LookupTabMode =
        e.key === 'Home'
          ? 'trip'
          : e.key === 'End'
            ? 'station'
            : TAB_ORDER[
                (idx + (e.key === 'ArrowLeft' ? TAB_ORDER.length - 1 : 1)) %
                  TAB_ORDER.length
              ];
      switchLookupTab(next);
      (next === 'trip' ? tripTabRef : stationTabRef).current?.focus();
    }
  };

  const compactCls = isCompact ? ' is-compact' : '';
  const hasOrigin = Boolean(originSlug || originInput.trim());
  const hasDest = Boolean(destSlug || destInput.trim());
  const hasUnified = Boolean(
    unifiedStationSlug || unifiedPlace || unifiedInput.trim(),
  );
  const canSubmit = isUnifiedMode
    ? hasUnified && !gpsLocating
    : isCompact
      ? hasOrigin
      : hasOrigin && hasDest;

  const liveStatus = isUnifiedMode
    ? unifiedOpen
      ? unifiedSuggestions.items.length === 0
        ? 'No matching stations or places found.'
        : `${unifiedSuggestions.total} match${unifiedSuggestions.total === 1 ? '' : 'es'} found, showing ${unifiedSuggestions.items.length}.`
      : ''
    : originOpen
      ? originSuggestions.items.length === 0
        ? 'No matching origin stations found.'
        : `${originSuggestions.total} origin station${originSuggestions.total === 1 ? '' : 's'} found, showing ${originSuggestions.items.length}.`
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

  const indexErrorBanner = indexError && (
    <div role="alert" class={`lookup-error lookup-error--index${compactCls}`}>
      <span>
        Unable to load the full station directory. Featured stations remain
        searchable — retry when back online.
      </span>
      <button
        type="button"
        disabled={indexLoading}
        onClick={retryIndex}
        class="lookup-retry-btn"
      >
        {indexLoading ? 'Retrying...' : 'Retry'}
      </button>
    </div>
  );

  const lookupPanelBody = isUnifiedMode ? (
    <>
      <div class="lookup-unified-row">
        <UnifiedPlaceCombobox
          inputId="lookup-unified"
          listId="lookup-unified-list"
          optionIdPrefix="lookup-unified-opt"
          inputValue={unifiedInput}
          selectedStationSlug={unifiedStationSlug}
          open={unifiedOpen}
          activeIdx={unifiedActiveIdx}
          suggestions={unifiedSuggestions.items}
          totalMatches={unifiedSuggestions.total}
          formatAgencyLabel={formatAgencyLabel}
          wrapRef={unifiedWrapRef}
          inputRef={unifiedInputRef}
          onBlurOutside={() => {
            setUnifiedOpen(false);
            setUnifiedEditing(false);
            setUnifiedActiveIdx(-1);
            setUnifiedNavigated(false);
          }}
          onFocusInput={() => {
            ensureGeoIndexLoaded();
            setUnifiedOpen(true);
            setUnifiedActiveIdx(-1);
            setUnifiedNavigated(false);
          }}
          onClickInput={() => {
            ensureGeoIndexLoaded();
            setUnifiedOpen(true);
          }}
          onInputText={(val) => {
            ensureGeoIndexLoaded();
            setUnifiedInput(val);
            setUnifiedEditing(true);
            setUnifiedOpen(true);
            setUnifiedActiveIdx(-1);
            setUnifiedNavigated(false);
            setUnifiedPlace(null);
            setSubmitError('');
            setGpsStatus('');
            const qNorm = normalizeSearchText(val);
            if (!qNorm) {
              setUnifiedStationSlug('');
              return;
            }
            const exact = findUnambiguousStationMatch(allStations, qNorm);
            setUnifiedStationSlug(exact ? exact.slug : '');
          }}
          onKeyDownInput={handleUnifiedKeyDown}
          onClear={() => {
            setUnifiedInput('');
            setUnifiedStationSlug('');
            setUnifiedPlace(null);
            setUnifiedEditing(true);
            setUnifiedOpen(true);
            setUnifiedActiveIdx(-1);
            setUnifiedNavigated(false);
            setSubmitError('');
            setGpsStatus('');
            unifiedInputRef.current?.focus();
          }}
          onSelectStation={selectUnifiedStation}
          onSelectPlace={selectUnifiedPlace}
          onHighlightIdx={setUnifiedActiveIdx}
        />

        <div class="lookup-unified-actions">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={gpsLocating}
            aria-label={
              gpsLocating ? 'Locating...' : 'Near me — use my location'
            }
            class="btn btn-outline lookup-gps-btn"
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
            <span>{gpsLocating ? 'Locating...' : 'Near me'}</span>
          </button>

          <button
            type="submit"
            disabled={!canSubmit}
            class="btn btn-primary lookup-submit-btn lookup-submit-btn--inline"
          >
            Open
          </button>
        </div>
      </div>

      {gpsStatus && (
        <div role="status" class="lookup-gps-status">
          {gpsStatus}
        </div>
      )}

      {indexErrorBanner}

      {submitError && (
        <div role="alert" class="lookup-error">
          {submitError}
        </div>
      )}
    </>
  ) : (
    <>
      <div
        class={
          isCompact
            ? `lookup-grid${compactCls}`
            : 'lookup-grid lookup-row lookup-grid-hero'
        }
      >
        <StationCombobox
          inputId="lookup-origin"
          listId="lookup-origin-list"
          optionIdPrefix="lookup-origin-opt"
          label="From"
          ariaLabel="From station"
          placeholder="SF, NYC, Chicago, DC..."
          clearAriaLabel="Clear origin station"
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

        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap origin and destination"
          title="Swap stations"
          class={`btn btn-ghost btn-sm btn-square lookup-swap-btn${compactCls}`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m17 2 4 4-4 4M3 6h18M7 22l-4-4 4-4M21 18H3" />
          </svg>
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

        {isCompact ? (
          <button
            type="submit"
            disabled={!canSubmit}
            class="btn btn-primary btn-sm lookup-go-btn"
          >
            Go
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSubmit}
            class="btn btn-primary lookup-submit-btn lookup-submit-btn--inline"
          >
            Check
          </button>
        )}
      </div>

      {indexErrorBanner}

      {submitError && (
        <div role="alert" class={`lookup-error${compactCls}`}>
          {submitError}
        </div>
      )}
    </>
  );

  const activeTabId =
    lookupTab === 'station' ? 'tl-tab-station' : 'tl-tab-trip';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submitLookup();
      }}
      class={isCompact ? 'lookup-form--compact' : 'lookup-form'}
    >
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {!isCompact && (
        <div
          class="tabs tabs-border tl-tabs"
          role="tablist"
          aria-label="Lookup mode"
        >
          {(
            [
              ['trip', 'Trip', tripTabRef],
              ['station', 'Station or place', stationTabRef],
            ] as const
          ).map(([id, label, ref]) => (
            <button
              key={id}
              ref={ref}
              id={`tl-tab-${id}`}
              type="button"
              role="tab"
              tabIndex={lookupTab === id ? 0 : -1}
              aria-selected={lookupTab === id}
              aria-controls="tl-panel-lookup"
              onKeyDown={handleTabKeyDown}
              onFocus={id === 'station' ? ensureGeoIndexLoaded : undefined}
              class={`tab tl-tab${lookupTab === id ? ' tab-active is-active' : ''}`}
              onClick={() => switchLookupTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!isCompact ? (
        <div id="tl-panel-lookup" role="tabpanel" aria-labelledby={activeTabId}>
          {lookupPanelBody}
          {!isUnifiedMode && (
            <FeaturedTripsStrip trips={allTrips} stations={allStations} />
          )}
        </div>
      ) : (
        lookupPanelBody
      )}
    </form>
  );
}
