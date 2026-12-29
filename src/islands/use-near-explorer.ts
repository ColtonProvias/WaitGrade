import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import type {GeoPlaceEntry, NearApiResponse, RegionId} from '../core/types.js';
import {type LookupStationOption, quantizeCoord} from './client-index.js';
import type {LookupTripPair} from './TripLookup.tsx';
import {stationMatchesModeFilter} from './mode-filter.js';
import {
  type NearCoords,
  type NearFeedMetaMap,
  type NearSortMode,
  type UnresolvedKind,
  buildNearLiveStatus,
  buildNearWatchlistItem,
  computeAvailableModes,
  computeNearEmptySubjectLabel,
  computeNearHeadingTitle,
  formatRadiusLabel,
  parseNearUrlParams,
  sortNearStops,
  syncNearUrlParams,
} from './near-format.js';
import {useNearDestination} from './use-near-destination.js';
import {useNearGeo} from './use-near-geo.js';

/** Seed inputs passed from `NearExplorer` into `useNearExplorer`. */
export interface UseNearExplorerOptions {
  readonly stations: readonly LookupStationOption[];
  readonly trips: readonly LookupTripPair[];
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  readonly feedMeta?: NearFeedMetaMap;
}

/** Return value of `useNearExplorer` shared across the controls and results sections. */
export type NearExplorerState = ReturnType<typeof useNearExplorer>;

/** Manages URL state, place resolution, `/api/v1/near` fetching, and lazy destination loading. */
export function useNearExplorer({
  stations,
  trips,
  feedGraph,
  feedMeta,
}: UseNearExplorerOptions) {
  const [urlHydrated, setUrlHydrated] = useState(false);
  const [nearInput, setNearInput] = useState('');
  const [displayLabel, setDisplayLabel] = useState('');
  const [urlQueryText, setUrlQueryText] = useState('');
  const [contextRegion, setContextRegion] = useState<RegionId>();
  const [contextCity, setContextCity] = useState('');
  const [queryCoords, setQueryCoords] = useState<NearCoords | null>(null);
  const [isGps, setIsGps] = useState(false);
  const [radiusM, setRadiusM] = useState(800);
  const [modeFilter, setModeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<NearSortMode>('distance');
  const [nearResponse, setNearResponse] = useState<NearApiResponse | null>(
    null,
  );
  const [apiLoading, setApiLoading] = useState(false);
  const [apiError, setApiError] = useState(false);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [uncoveredLabel, setUncoveredLabel] = useState<string | null>(null);
  const [unresolvedKind, setUnresolvedKind] = useState<UnresolvedKind | null>(
    null,
  );
  const [nearOpen, setNearOpen] = useState(false);
  const [nearActiveIdx, setNearActiveIdx] = useState(-1);
  const [selectedPlace, setSelectedPlace] = useState<GeoPlaceEntry | null>(
    null,
  );
  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [hasInteracted, setHasInteracted] = useState(false);

  const nearWrapRef = useRef<HTMLDivElement>(null);
  const nearInputRef = useRef<HTMLInputElement>(null);
  const resultsTopRef = useRef<HTMLDivElement>(null);

  const dest = useNearDestination({
    urlHydrated,
    stations,
    trips,
    feedGraph,
    feedMeta,
    contextRegion,
    onMarkInteracted: () => setHasInteracted(true),
  });

  const applySelectedPlace = (place: GeoPlaceEntry) => {
    setHasInteracted(true);
    setSelectedPlace(place);
    setNearInput(place.label);
    setDisplayLabel(place.label);
    setUrlQueryText(place.key);
    setContextRegion(place.region);
    setIsGps(false);
    setUncoveredLabel(null);
    setUnresolvedKind(null);
    setSubmitError('');
    setGpsStatus('');
    setNearOpen(false);
    setNearActiveIdx(-1);
    dest.setSelectedOriginStop(null);
    setModeFilter('ALL');
    setQueryCoords({
      lat: quantizeCoord(place.lat),
      lon: quantizeCoord(place.lon),
    });
  };

  const {nearSuggestions, cityQuickPlace, submitPlaceSearch} = useNearGeo({
    urlHydrated,
    fetchAttempt,
    nearInput,
    displayLabel,
    urlQueryText,
    contextRegion,
    contextCity,
    queryCoords,
    isGps,
    selectedPlace,
    onSetQueryCoords: setQueryCoords,
    onSetContextRegion: setContextRegion,
    onSetDisplayLabel: setDisplayLabel,
    onSetApiLoading: setApiLoading,
    onSetApiError: setApiError,
    onSetUncovered: (label, kind) => {
      setUncoveredLabel(label);
      setUnresolvedKind(kind);
    },
    onSubmitUnresolved: (trimmed, kind) => {
      setQueryCoords(null);
      setNearResponse(null);
      setIsGps(false);
      setDisplayLabel(trimmed);
      setUrlQueryText(trimmed);
      setUncoveredLabel(trimmed);
      setUnresolvedKind(kind);
      setNearOpen(false);
      setNearActiveIdx(-1);
    },
    onApplySelectedPlace: applySelectedPlace,
    onSetSubmitError: setSubmitError,
    onSetGpsStatus: setGpsStatus,
    onMarkInteracted: () => setHasInteracted(true),
    onFocusNearInput: () => nearInputRef.current?.focus(),
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const p = parseNearUrlParams(window.location.search);
    setRadiusM(p.radiusM);
    if (p.region) {
      setContextRegion(p.region);
    }
    if (p.city) {
      setContextCity(p.city);
    }
    if (p.dest) {
      dest.setDestSlug(p.dest);
    }
    setIsGps(p.isGps);
    setUrlQueryText(p.q);
    setDisplayLabel(p.label);
    setNearInput(p.isGps ? '' : p.label || p.q);
    if (p.coords) {
      setQueryCoords(p.coords);
    }
    setUrlHydrated(true);
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        nearWrapRef.current &&
        !nearWrapRef.current.contains(target)
      ) {
        setNearOpen(false);
        setNearActiveIdx(-1);
      }
      if (
        target &&
        dest.destWrapRef.current &&
        !dest.destWrapRef.current.contains(target)
      ) {
        dest.setDestOpen(false);
        dest.setDestEditing(false);
        dest.setDestActiveIdx(-1);
        dest.setDestNavigated(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const uncoveredLabelCtxRef = useRef({isGps, displayLabel, urlQueryText});
  uncoveredLabelCtxRef.current = {isGps, displayLabel, urlQueryText};

  // Fetch /api/v1/near whenever coordinates or radius change
  useEffect(() => {
    if (typeof window === 'undefined' || !urlHydrated || !queryCoords) {
      return;
    }
    const controller = new AbortController();
    setApiLoading(true);
    setApiError(false);
    setUncoveredLabel(null);
    setUnresolvedKind(null);
    const params = new URLSearchParams({
      lat: String(queryCoords.lat),
      lon: String(queryCoords.lon),
      radius_m: String(radiusM),
    });
    fetch(`/api/v1/near?${params.toString()}`, {signal: controller.signal})
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as NearApiResponse | null;
        return data &&
          Array.isArray(data.stops) &&
          Array.isArray(data.outsideRadiusNearest)
          ? data
          : null;
      })
      .catch(() => null)
      .then((data) => {
        if (controller.signal.aborted) {
          return;
        }
        setApiLoading(false);
        if (!data) {
          setApiError(true);
          return;
        }
        setNearResponse(data);
        setApiError(false);
        if (!data.covered) {
          const ctx = uncoveredLabelCtxRef.current;
          setUncoveredLabel(
            ctx.isGps
              ? 'your location'
              : ctx.displayLabel ||
                  ctx.urlQueryText ||
                  `${queryCoords.lat}, ${queryCoords.lon}`,
          );
          setUnresolvedKind('uncovered-area');
        } else {
          setUncoveredLabel(null);
          setUnresolvedKind(null);
        }
      });
    return () => controller.abort();
  }, [urlHydrated, queryCoords, radiusM, fetchAttempt]);

  useEffect(() => {
    if (!urlHydrated || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    syncNearUrlParams(url, {
      coords: queryCoords,
      displayLabel,
      radiusM,
      urlQueryText,
      contextRegion,
      contextCity,
      destSlug: dest.destSlug,
      isGps,
    });
    window.history.replaceState(null, '', url.toString());
  }, [
    urlHydrated,
    queryCoords,
    displayLabel,
    radiusM,
    urlQueryText,
    contextRegion,
    contextCity,
    dest.destSlug,
    isGps,
  ]);

  useEffect(() => {
    if (nearOpen && nearActiveIdx >= 0) {
      document
        .getElementById(`near-query-opt-${nearActiveIdx}`)
        ?.scrollIntoView({block: 'nearest'});
    }
  }, [nearOpen, nearActiveIdx]);

  const handleUseMyLocation = () => {
    setHasInteracted(true);
    setSubmitError('');
    setGpsStatus('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus(
        'Location services are unavailable in this browser. Enter a neighborhood, ZIP code, or landmark instead.',
      );
      nearInputRef.current?.focus();
      return;
    }
    setGpsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocating(false);
        setIsGps(true);
        setNearInput('');
        setDisplayLabel('');
        setUrlQueryText('');
        setSelectedPlace(null);
        dest.setSelectedOriginStop(null);
        setUncoveredLabel(null);
        setUnresolvedKind(null);
        setModeFilter('ALL');
        setQueryCoords({
          lat: quantizeCoord(pos.coords.latitude),
          lon: quantizeCoord(pos.coords.longitude),
        });
      },
      (err) => {
        setGpsLocating(false);
        setGpsStatus(
          err.code === 1
            ? 'Location access was blocked. Enter a neighborhood, ZIP code, or landmark instead.'
            : 'Unable to determine your location right now. Enter a neighborhood, ZIP code, or landmark instead.',
        );
        nearInputRef.current?.focus();
      },
      {enableHighAccuracy: false, timeout: 10000, maximumAge: 60000},
    );
  };

  const baseStops = useMemo(
    () =>
      !nearResponse?.covered
        ? []
        : nearResponse.stops.length > 0
          ? nearResponse.stops
          : nearResponse.outsideRadiusNearest,
    [nearResponse],
  );
  const availableModes = useMemo(
    () => computeAvailableModes(baseStops),
    [baseStops],
  );

  useEffect(() => {
    if (
      modeFilter !== 'ALL' &&
      availableModes.length > 1 &&
      !availableModes.some((m) => m.id === modeFilter)
    ) {
      setModeFilter('ALL');
    }
  }, [availableModes, modeFilter]);

  const filteredInRadiusStops = useMemo(
    () =>
      !nearResponse?.covered || nearResponse.stops.length === 0
        ? []
        : sortNearStops(
            nearResponse.stops.filter((s) =>
              stationMatchesModeFilter(s.modes, modeFilter),
            ),
            sortBy,
          ),
    [nearResponse, modeFilter, sortBy],
  );
  const filteredOutsideStops = useMemo(
    () =>
      !nearResponse?.covered ||
      nearResponse.stops.length > 0 ||
      nearResponse.outsideRadiusNearest.length === 0
        ? []
        : sortNearStops(
            nearResponse.outsideRadiusNearest.filter((s) =>
              stationMatchesModeFilter(s.modes, modeFilter),
            ),
            sortBy,
          ),
    [nearResponse, modeFilter, sortBy],
  );
  const activeRadiusLabel = formatRadiusLabel(radiusM);
  const closestStop =
    filteredInRadiusStops.length > 0
      ? [...filteredInRadiusStops].sort((a, b) => a.distanceM - b.distanceM)[0]
      : null;

  const nearWatchlistItem = useMemo(
    () =>
      buildNearWatchlistItem({
        nearResponse,
        queryCoords,
        filteredInRadiusStops,
        displayLabel,
        radiusM,
        urlQueryText,
        contextRegion,
        contextCity,
        isGps,
        activeRadiusLabel,
        modeFilter,
      }),
    [
      nearResponse,
      queryCoords,
      filteredInRadiusStops,
      displayLabel,
      radiusM,
      urlQueryText,
      contextRegion,
      contextCity,
      isGps,
      activeRadiusLabel,
      modeFilter,
    ],
  );
  const headingTitle = computeNearHeadingTitle({
    isGps,
    queryCoords,
    hasActiveSearch: Boolean(queryCoords || unresolvedKind || urlQueryText),
    contextCity,
    unresolvedKind,
    urlQueryText,
    displayLabel,
  });
  const emptySubjectLabel = computeNearEmptySubjectLabel({
    isGps,
    queryCoords,
    urlQueryText,
    displayLabel,
  });
  const liveStatus = buildNearLiveStatus({
    hasInteracted,
    apiLoading,
    unresolvedKind,
    uncoveredLabel,
    nearResponse,
    activeRadiusLabel,
    filteredCount: filteredInRadiusStops.length,
  });

  const showCoveredControls = Boolean(
    queryCoords && unresolvedKind === null && nearResponse?.covered !== false,
  );

  return {
    ...dest,
    nearInput,
    setNearInput,
    contextRegion,
    contextCity,
    queryCoords,
    isGps,
    radiusM,
    setRadiusM,
    modeFilter,
    setModeFilter,
    sortBy,
    setSortBy,
    nearResponse,
    apiLoading,
    apiError,
    setFetchAttempt,
    uncoveredLabel,
    unresolvedKind,
    nearOpen,
    setNearOpen,
    nearActiveIdx,
    setNearActiveIdx,
    setSelectedPlace,
    gpsLocating,
    gpsStatus,
    setGpsStatus,
    submitError,
    setSubmitError,
    setHasInteracted,
    nearWrapRef,
    nearInputRef,
    resultsTopRef,
    nearSuggestions,
    availableModes,
    filteredInRadiusStops,
    filteredOutsideStops,
    cityQuickPlace,
    activeRadiusLabel,
    closestStop,
    nearWatchlistItem,
    headingTitle,
    emptySubjectLabel,
    liveStatus,
    showCoveredControls,
    applySelectedPlace,
    submitPlaceSearch,
    handleUseMyLocation,
  };
}
