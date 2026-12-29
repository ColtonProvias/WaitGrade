import {useEffect, useMemo, useState} from 'preact/hooks';
import {normalizeSearchText} from '../core/search.js';
import type {GeoIndex, GeoPlaceEntry, RegionId} from '../core/types.js';
import {
  inferGeoRegionsForQuery,
  isPostalCodeQuery,
  loadGeoIndex,
  loadGeoPlaces,
  looksLikeStreetAddress,
  quantizeCoord,
  resolveBestGeoPlace,
} from './client-index.js';
import {
  type NearCoords,
  type UnresolvedKind,
  classifyUnresolvedNearQuery,
  rankNearPlaceSuggestions,
} from './near-format.js';
import {mergeGeoPlaces} from './trip-lookup-state.js';

async function loadMissingRegions(
  regions: readonly string[],
  loadedRegions: readonly string[],
  failOnPartialNull: boolean,
): Promise<{loaded: string[]; places: GeoPlaceEntry[]} | null> {
  const missing = regions.filter((r) => !loadedRegions.includes(r));
  if (missing.length === 0) {
    return {loaded: [], places: []};
  }
  const lists = await Promise.all(missing.map((r) => loadGeoPlaces(r)));
  if (failOnPartialNull && lists.some((list) => list === null)) {
    return null;
  }
  const loaded: string[] = [];
  const places: GeoPlaceEntry[] = [];
  lists.forEach((list, i) => {
    if (list) {
      loaded.push(missing[i]);
      places.push(...list);
    }
  });
  return {loaded, places};
}

/** Inputs required by `useNearGeo` to preload regions and resolve place queries. */
export interface UseNearGeoOptions {
  readonly urlHydrated: boolean;
  readonly fetchAttempt: number;
  readonly nearInput: string;
  readonly displayLabel: string;
  readonly urlQueryText: string;
  readonly contextRegion: RegionId | undefined;
  readonly contextCity: string;
  readonly queryCoords: NearCoords | null;
  readonly isGps: boolean;
  readonly selectedPlace: GeoPlaceEntry | null;
  readonly onSetQueryCoords: (coords: NearCoords) => void;
  readonly onSetContextRegion: (region: RegionId) => void;
  readonly onSetDisplayLabel: (label: string) => void;
  readonly onSetApiLoading: (loading: boolean) => void;
  readonly onSetApiError: (error: boolean) => void;
  readonly onSetUncovered: (
    label: string | null,
    kind: UnresolvedKind | null,
  ) => void;
  readonly onSubmitUnresolved: (trimmed: string, kind: UnresolvedKind) => void;
  readonly onApplySelectedPlace: (place: GeoPlaceEntry) => void;
  readonly onSetSubmitError: (msg: string) => void;
  readonly onSetGpsStatus: (msg: string) => void;
  readonly onMarkInteracted: () => void;
  readonly onFocusNearInput: () => void;
}

/** Manages geo-index loading, regional place caching, autocomplete suggestions, and `?q=` resolution. */
export function useNearGeo(opts: UseNearGeoOptions) {
  const {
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
  } = opts;
  const [geoIndex, setGeoIndex] = useState<GeoIndex | null>(null);
  const [geoPlaces, setGeoPlaces] = useState<readonly GeoPlaceEntry[]>([]);
  const [loadedPlaceRegions, setLoadedPlaceRegions] = useState<string[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined' || !urlHydrated) {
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
  }, [urlHydrated, fetchAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !urlHydrated ||
      !contextRegion ||
      loadedPlaceRegions.includes(contextRegion)
    ) {
      return;
    }
    let active = true;
    void loadMissingRegions([contextRegion], loadedPlaceRegions, false).then(
      (res) => {
        if (active && res && res.loaded.length > 0) {
          setLoadedPlaceRegions((prev) =>
            Array.from(new Set([...prev, ...res.loaded])),
          );
          setGeoPlaces((prev) => mergeGeoPlaces(prev, res.places));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [urlHydrated, contextRegion, loadedPlaceRegions, fetchAttempt]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !urlHydrated ||
      !geoIndex ||
      nearInput.trim().length < 2
    ) {
      return;
    }
    let active = true;
    void loadMissingRegions(
      inferGeoRegionsForQuery(nearInput, geoIndex),
      loadedPlaceRegions,
      false,
    ).then((res) => {
      if (active && res && res.loaded.length > 0) {
        setLoadedPlaceRegions((prev) =>
          Array.from(new Set([...prev, ...res.loaded])),
        );
        setGeoPlaces((prev) => mergeGeoPlaces(prev, res.places));
      }
    });
    return () => {
      active = false;
    };
  }, [urlHydrated, geoIndex, nearInput, loadedPlaceRegions]);

  // Resolve initial ?q= without lat/lon once hydrated
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !urlHydrated ||
      queryCoords !== null ||
      isGps ||
      !urlQueryText
    ) {
      return;
    }
    let active = true;
    opts.onSetApiLoading(true);
    opts.onSetApiError(false);
    void (async () => {
      if (looksLikeStreetAddress(urlQueryText)) {
        opts.onSetUncovered(displayLabel || urlQueryText, 'street-address');
        opts.onSetApiLoading(false);
        return;
      }
      const idx = geoIndex ?? (await loadGeoIndex());
      if (!active) {
        return;
      }
      if (!idx) {
        opts.onSetApiError(true);
        opts.onSetApiLoading(false);
        return;
      }
      if (!geoIndex) {
        setGeoIndex(idx);
      }
      const inferred = inferGeoRegionsForQuery(urlQueryText, idx);
      const targets =
        contextRegion &&
        idx.regions[contextRegion] &&
        !inferred.includes(contextRegion) &&
        !isPostalCodeQuery(urlQueryText)
          ? [contextRegion, ...inferred]
          : inferred;
      const loaded = await loadMissingRegions(
        targets,
        loadedPlaceRegions,
        true,
      );
      if (!active) {
        return;
      }
      if (!loaded) {
        opts.onSetApiError(true);
        opts.onSetApiLoading(false);
        return;
      }
      let combined = [...geoPlaces];
      if (loaded.loaded.length > 0) {
        setLoadedPlaceRegions((prev) =>
          Array.from(new Set([...prev, ...loaded.loaded])),
        );
        combined = mergeGeoPlaces(combined, loaded.places);
        setGeoPlaces(combined);
      }
      const best = resolveBestGeoPlace(combined, urlQueryText, contextRegion);
      if (best) {
        opts.onSetQueryCoords({
          lat: quantizeCoord(best.lat),
          lon: quantizeCoord(best.lon),
        });
        opts.onSetContextRegion(best.region);
        if (!displayLabel) {
          opts.onSetDisplayLabel(best.label);
        }
        opts.onSetUncovered(null, null);
      } else {
        opts.onSetUncovered(
          displayLabel || urlQueryText,
          classifyUnresolvedNearQuery(urlQueryText),
        );
        opts.onSetApiLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    urlHydrated,
    queryCoords,
    isGps,
    urlQueryText,
    contextRegion,
    displayLabel,
    geoIndex,
    geoPlaces,
    loadedPlaceRegions,
    fetchAttempt,
  ]);

  const nearSuggestions = useMemo(
    () => rankNearPlaceSuggestions(geoPlaces, nearInput, contextRegion),
    [geoPlaces, nearInput, contextRegion],
  );

  const cityQuickPlace = useMemo(
    () =>
      contextCity && geoPlaces.length > 0
        ? resolveBestGeoPlace(geoPlaces, contextCity, contextRegion)
        : null,
    [contextCity, contextRegion, geoPlaces],
  );

  const submitPlaceSearch = async () => {
    opts.onMarkInteracted();
    opts.onSetSubmitError('');
    opts.onSetGpsStatus('');
    const trimmed = nearInput.trim();
    if (!trimmed) {
      opts.onSetSubmitError(
        'Enter a neighborhood, ZIP code, or landmark, or use your location.',
      );
      opts.onFocusNearInput();
      return;
    }
    if (
      selectedPlace &&
      normalizeSearchText(trimmed) === normalizeSearchText(selectedPlace.label)
    ) {
      opts.onApplySelectedPlace(selectedPlace);
      return;
    }
    if (looksLikeStreetAddress(trimmed)) {
      opts.onSubmitUnresolved(trimmed, 'street-address');
      return;
    }
    const activeIdx = geoIndex ?? (await loadGeoIndex());
    if (activeIdx && !geoIndex) {
      setGeoIndex(activeIdx);
    }
    if (!activeIdx) {
      opts.onSetApiError(true);
      return;
    }
    const loaded = await loadMissingRegions(
      inferGeoRegionsForQuery(trimmed, activeIdx),
      loadedPlaceRegions,
      true,
    );
    if (!loaded) {
      opts.onSetApiError(true);
      return;
    }
    let combined = [...geoPlaces];
    if (loaded.loaded.length > 0) {
      setLoadedPlaceRegions((prev) =>
        Array.from(new Set([...prev, ...loaded.loaded])),
      );
      combined = mergeGeoPlaces(combined, loaded.places);
      setGeoPlaces(combined);
    }
    const best = resolveBestGeoPlace(combined, trimmed, contextRegion);
    if (best) {
      opts.onApplySelectedPlace(best);
      return;
    }
    opts.onSubmitUnresolved(trimmed, classifyUnresolvedNearQuery(trimmed));
  };

  return {nearSuggestions, cityQuickPlace, submitPlaceSearch};
}
