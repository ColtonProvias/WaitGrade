import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {REGION_META} from '../core/constants.js';
import {
  computeReachableFeeds,
  findUnambiguousStationMatch,
  normalizeSearchText,
  scoreStationSearch,
} from '../core/search.js';
import {
  displayGradeRank,
  pickBestGradeRow,
  shouldCondenseDaily,
} from '../core/tiers.js';
import type {
  GeoIndex,
  GeoPlaceEntry,
  NearApiResponse,
  NearStopResult,
  RegionId,
} from '../core/types.js';
import type {WatchlistItemInput} from '../core/watchlist.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {
  type LookupStationOption,
  formatPlaceOptionKind,
  inferGeoRegionsForQuery,
  isPostalCodeQuery,
  loadAllRegionSearchStations,
  loadClientSiteIndex,
  loadGeoIndex,
  loadGeoPlaces,
  loadRegionSearchStations,
  looksLikeStreetAddress,
  mergeLookupStations,
  quantizeCoord,
  resolveBestGeoPlace,
  scoreGeoPlaceMatch,
  snapNearRadiusM,
} from './client-index.js';
import {PinPlaceButton} from './PinPlaceButton.tsx';
import {StationCombobox} from './StationCombobox.js';
import type {LookupTripPair} from './TripLookup.tsx';
import {
  MODE_FILTER_OPTIONS,
  modeFilterShortLabel,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from './mode-filter.js';

/** Props for the interactive `/near` straight-line transit proximity explorer. */
export interface NearExplorerProps {
  /** Seeded featured station options for optional destination hub autocomplete. */
  readonly stations?: readonly LookupStationOption[];
  /** Seeded featured trip pairs for prioritizing connected hubs. */
  readonly trips?: readonly LookupTripPair[];
  /** Feed transfer adjacency graph for filtering reachable destinations. */
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  /** Feed metadata map used to resolve agency display labels. */
  readonly feedMeta?: Readonly<
    Record<string, {readonly name: string; readonly region?: RegionId}>
  >;
}

type NearSortMode = 'distance' | 'wd-grade' | 'we-grade';
type UnresolvedKind = 'street-address' | 'unmatched-place' | 'uncovered-area';

const RADIUS_OPTIONS: ReadonlyArray<{
  readonly meters: number;
  readonly label: string;
}> = [
  {meters: 800, label: '0.5 mi'},
  {meters: 1600, label: '1 mi'},
  {meters: 3200, label: '2 mi'},
];

const NEAR_EXAMPLES: ReadonlyArray<{
  readonly label: string;
  readonly q: string;
  readonly region: RegionId;
  readonly display: string;
}> = [
  {
    label: 'SF Mission (94110)',
    q: '94110',
    region: 'bay-area',
    display: '94110 (Mission)',
  },
  {
    label: 'Chicago Logan Sq (60647)',
    q: '60647',
    region: 'chicago',
    display: '60647 (Logan Sq)',
  },
  {
    label: 'NYC Midtown (10001)',
    q: '10001',
    region: 'nyc',
    display: '10001 (Midtown)',
  },
];

const MAX_PLACE_SUGGESTIONS = 12;
const MAX_DEST_SUGGESTIONS = 28;

function classifyUnresolvedNearQuery(query: string): UnresolvedKind {
  if (looksLikeStreetAddress(query)) {
    return 'street-address';
  }
  if (isPostalCodeQuery(query)) {
    return 'uncovered-area';
  }
  return 'unmatched-place';
}

function formatRadiusLabel(meters: number): string {
  if (meters === 800) {
    return '0.5 mi';
  }
  if (meters === 1600) {
    return '1 mi';
  }
  if (meters === 3200) {
    return '2 mi';
  }
  const mi = meters / 1609.344;
  return `${mi.toFixed(1)} mi`;
}

function formatMilesValue(meters: number, radiusM?: number): string {
  if (meters <= 0) {
    return '0 mi';
  }
  const miles = meters / 1609.344;
  if (miles < 0.1) {
    return `${Math.max(0.01, miles).toFixed(2)} mi`;
  }
  if (
    radiusM !== undefined &&
    meters > radiusM &&
    miles.toFixed(1) === (radiusM / 1609.344).toFixed(1)
  ) {
    return `${miles.toFixed(2)} mi`;
  }
  if (miles < 10) {
    return `${miles.toFixed(1)} mi`;
  }
  return `${Math.round(miles)} mi`;
}

function formatStraightLineDistance(meters: number, radiusM?: number): string {
  const roundedM =
    meters < 50 ? Math.round(meters) : Math.round(meters / 10) * 10;
  return `${formatMilesValue(meters, radiusM)} (${roundedM.toLocaleString()} m)`;
}

function formatAvgHalfWait(hEff: number | null | undefined): string | null {
  if (
    hEff === null ||
    hEff === undefined ||
    !Number.isFinite(hEff) ||
    hEff <= 0
  ) {
    return null;
  }
  const half = hEff / 2;
  const rounded = half >= 10 ? Math.round(half).toString() : half.toFixed(1);
  return `~${rounded} min`;
}

function formatStopWaitCue(
  wdHEff: number | null | undefined,
  weHEff: number | null | undefined,
): string | null {
  const wd = formatAvgHalfWait(wdHEff);
  const we = formatAvgHalfWait(weHEff);
  if (wd && we) {
    return `${wd} avg WD · ${we} WE`;
  }
  if (wd) {
    return `${wd} avg WD · No WE`;
  }
  if (we) {
    return `No WD · ${we} avg WE`;
  }
  return null;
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

function rankDestStation(station: LookupStationOption, query: string): number {
  const q = query.trim();
  if (!q) {
    return (
      (station.isFeatured ? 20 : 1) +
      Math.min(Math.max(station.weekdayTrips ?? 0, 0), 5000) / 1000
    );
  }
  return scoreStationSearch(station, q);
}

/**
 * Interactive nearby transit explorer querying `/api/v1/near` with quantized coordinates,
 * straight-line radius switches, mode filters, and canonical `/trip/<o>/<d>` links.
 */
export function NearExplorer({
  stations = [],
  trips = [],
  feedGraph,
  feedMeta,
}: NearExplorerProps) {
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [nearInput, setNearInput] = useState('');
  const [displayLabel, setDisplayLabel] = useState('');
  const [urlQueryText, setUrlQueryText] = useState('');
  const [contextRegion, setContextRegion] = useState<RegionId | undefined>(
    undefined,
  );
  const [contextCity, setContextCity] = useState('');
  const [queryCoords, setQueryCoords] = useState<{
    readonly lat: number;
    readonly lon: number;
  } | null>(null);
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

  const [geoIndex, setGeoIndex] = useState<GeoIndex | null>(null);
  const [geoPlaces, setGeoPlaces] = useState<readonly GeoPlaceEntry[]>([]);
  const [loadedPlaceRegions, setLoadedPlaceRegions] = useState<string[]>([]);
  const [nearOpen, setNearOpen] = useState(false);
  const [nearActiveIdx, setNearActiveIdx] = useState(-1);
  const [selectedPlace, setSelectedPlace] = useState<GeoPlaceEntry | null>(
    null,
  );

  const [gpsLocating, setGpsLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [hasInteracted, setHasInteracted] = useState(false);

  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);
  const [activeFeedGraph, setActiveFeedGraph] = useState<
    Readonly<Record<string, readonly string[]>> | undefined
  >(feedGraph);
  const [activeFeedMeta, setActiveFeedMeta] = useState<
    Readonly<Record<string, {readonly name: string}>> | undefined
  >(feedMeta);
  const [shardsLoaded, setShardsLoaded] = useState(false);

  const [selectedOriginStop, setSelectedOriginStop] =
    useState<NearStopResult | null>(null);
  const [destSlug, setDestSlug] = useState('');
  const [destInput, setDestInput] = useState('');
  const [destEditing, setDestEditing] = useState(false);
  const [destOpen, setDestOpen] = useState(false);
  const [destActiveIdx, setDestActiveIdx] = useState(-1);
  const [destNavigated, setDestNavigated] = useState(false);

  const nearWrapRef = useRef<HTMLDivElement>(null);
  const nearInputRef = useRef<HTMLInputElement>(null);
  const destSectionRef = useRef<HTMLDivElement>(null);
  const destWrapRef = useRef<HTMLDivElement>(null);
  const destInputRef = useRef<HTMLInputElement>(null);
  const resultsTopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const sp = new URLSearchParams(window.location.search);
    const latRaw = sp.get('lat');
    const lonRaw = sp.get('lon');
    const latNum = latRaw !== null ? Number(latRaw) : Number.NaN;
    const lonNum = lonRaw !== null ? Number(lonRaw) : Number.NaN;
    const validCoords =
      Number.isFinite(latNum) &&
      Number.isFinite(lonNum) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lonNum >= -180 &&
      lonNum <= 180;

    const rParam = sp.get('radius_m');
    const rNum = rParam !== null ? Number(rParam) : Number.NaN;
    const snappedRadius = snapNearRadiusM(rNum);
    setRadiusM(snappedRadius);

    const gpsParam = sp.get('gps') === '1';
    const labelParam = sp.get('label')?.trim() ?? '';
    const qParam = sp.get('q')?.trim() ?? '';
    const regionParam = sp.get('region')?.trim().toLowerCase() ?? '';
    const cityParam = sp.get('city')?.trim() ?? '';
    const destParam = sp.get('dest')?.trim().toLowerCase() ?? '';

    if (regionParam && regionParam in REGION_META) {
      setContextRegion(regionParam as RegionId);
    }
    if (cityParam) {
      setContextCity(cityParam);
    }
    if (destParam) {
      setDestSlug(destParam);
    }

    setIsGps(gpsParam);
    setUrlQueryText(qParam);
    setDisplayLabel(labelParam);
    setNearInput(gpsParam ? '' : labelParam || qParam);

    if (validCoords) {
      setQueryCoords({
        lat: quantizeCoord(latNum),
        lon: quantizeCoord(lonNum),
      });
    }

    setUrlHydrated(true);
  }, []);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        nearWrapRef.current &&
        target &&
        !nearWrapRef.current.contains(target)
      ) {
        setNearOpen(false);
        setNearActiveIdx(-1);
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
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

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
    void loadGeoPlaces(contextRegion).then((list) => {
      if (active && list) {
        setLoadedPlaceRegions((prev) =>
          prev.includes(contextRegion) ? prev : [...prev, contextRegion],
        );
        setGeoPlaces((prev) => mergeGeoPlaces(prev, list));
      }
    });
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
    setApiLoading(true);
    setApiError(false);

    void (async () => {
      if (looksLikeStreetAddress(urlQueryText)) {
        setUncoveredLabel(displayLabel || urlQueryText);
        setUnresolvedKind('street-address');
        setApiLoading(false);
        return;
      }

      const idx = geoIndex ?? (await loadGeoIndex());
      if (!active) {
        return;
      }
      if (!idx) {
        setApiError(true);
        setApiLoading(false);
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

      const missing = targets.filter((r) => !loadedPlaceRegions.includes(r));
      let combined = [...geoPlaces];
      if (missing.length > 0) {
        const lists = await Promise.all(missing.map((r) => loadGeoPlaces(r)));
        if (!active) {
          return;
        }
        if (lists.some((list) => list === null)) {
          setApiError(true);
          setApiLoading(false);
          return;
        }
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
          combined = mergeGeoPlaces(combined, fetched);
          setGeoPlaces(combined);
        }
      }

      const best = resolveBestGeoPlace(combined, urlQueryText, contextRegion);
      if (best) {
        setQueryCoords({
          lat: quantizeCoord(best.lat),
          lon: quantizeCoord(best.lon),
        });
        setContextRegion(best.region);
        if (!displayLabel) {
          setDisplayLabel(best.label);
        }
        setUncoveredLabel(null);
        setUnresolvedKind(null);
      } else {
        setUncoveredLabel(displayLabel || urlQueryText);
        setUnresolvedKind(classifyUnresolvedNearQuery(urlQueryText));
        setApiLoading(false);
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

  // Fetch /api/v1/near whenever coordinates or radius change
  useEffect(() => {
    if (typeof window === 'undefined' || !urlHydrated || !queryCoords) {
      return;
    }
    let active = true;
    setApiLoading(true);
    setApiError(false);
    setUncoveredLabel(null);
    setUnresolvedKind(null);

    const params = new URLSearchParams({
      lat: String(queryCoords.lat),
      lon: String(queryCoords.lon),
      radius_m: String(radiusM),
    });

    fetch(`/api/v1/near?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) {
          return null;
        }
        const data = (await res.json()) as NearApiResponse | null;
        if (
          !data ||
          !Array.isArray(data.stops) ||
          !Array.isArray(data.outsideRadiusNearest)
        ) {
          return null;
        }
        return data;
      })
      .catch(() => null)
      .then((data) => {
        if (!active) {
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
          setUncoveredLabel(
            isGps
              ? 'your location'
              : displayLabel ||
                  urlQueryText ||
                  `${queryCoords.lat}, ${queryCoords.lon}`,
          );
          setUnresolvedKind('uncovered-area');
        } else {
          setUncoveredLabel(null);
          setUnresolvedKind(null);
        }
      });

    return () => {
      active = false;
    };
  }, [
    urlHydrated,
    queryCoords,
    radiusM,
    fetchAttempt,
    isGps,
    displayLabel,
    urlQueryText,
  ]);

  // Lazy-load client-index & destination stations when destination hub picker is opened/used
  useEffect(() => {
    if (typeof window === 'undefined' || !urlHydrated) {
      return;
    }
    const needsDest =
      Boolean(destSlug) ||
      destOpen ||
      destInput.trim().length >= 2 ||
      selectedOriginStop !== null;
    if (!needsDest) {
      return;
    }
    let active = true;
    void loadClientSiteIndex().then(async (payload) => {
      if (!active || !payload) {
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
      if (destInput.trim().length >= 2 && !shardsLoaded) {
        const all = await loadAllRegionSearchStations();
        if (active && all && all.length > 0) {
          setAllStations((prev) => mergeLookupStations(prev, all));
          setShardsLoaded(true);
        }
      } else if (targetReg && !shardsLoaded) {
        const regStations = await loadRegionSearchStations(targetReg);
        if (active && regStations && regStations.length > 0) {
          setAllStations((prev) => mergeLookupStations(prev, regStations));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [
    urlHydrated,
    destSlug,
    destOpen,
    destInput,
    selectedOriginStop,
    contextRegion,
    shardsLoaded,
  ]);

  // Sync URL query params cleanly
  useEffect(() => {
    if (!urlHydrated || typeof window === 'undefined') {
      return;
    }
    const url = new URL(window.location.href);
    const sp = url.searchParams;
    if (queryCoords) {
      sp.set('lat', String(queryCoords.lat));
      sp.set('lon', String(queryCoords.lon));
    } else {
      sp.delete('lat');
      sp.delete('lon');
    }
    if (displayLabel) {
      sp.set('label', displayLabel);
    } else {
      sp.delete('label');
    }
    if (radiusM !== 800) {
      sp.set('radius_m', String(radiusM));
    } else {
      sp.delete('radius_m');
    }
    if (urlQueryText) {
      sp.set('q', urlQueryText);
    } else {
      sp.delete('q');
    }
    if (contextRegion) {
      sp.set('region', contextRegion);
    } else {
      sp.delete('region');
    }
    if (contextCity) {
      sp.set('city', contextCity);
    } else {
      sp.delete('city');
    }
    if (destSlug) {
      sp.set('dest', destSlug);
    } else {
      sp.delete('dest');
    }
    if (isGps) {
      sp.set('gps', '1');
    } else {
      sp.delete('gps');
    }
    window.history.replaceState(null, '', url.toString());
  }, [
    urlHydrated,
    queryCoords,
    displayLabel,
    radiusM,
    urlQueryText,
    contextRegion,
    contextCity,
    destSlug,
    isGps,
  ]);

  const stationBySlug = useMemo(() => {
    const map = new Map<string, LookupStationOption>();
    for (const s of allStations) {
      map.set(s.slug, s);
    }
    return map;
  }, [allStations]);

  useEffect(() => {
    if (!destEditing && destSlug) {
      const found = stationBySlug.get(destSlug);
      if (found && destInput !== found.name) {
        setDestInput(found.name);
      }
    }
  }, [stationBySlug, destSlug, destEditing, destInput]);

  useEffect(() => {
    if (!nearOpen || nearActiveIdx < 0) {
      return;
    }
    const el = document.getElementById(`near-query-opt-${nearActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [nearOpen, nearActiveIdx]);

  useEffect(() => {
    if (!destOpen || destActiveIdx < 0) {
      return;
    }
    const el = document.getElementById(`near-dest-opt-${destActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [destOpen, destActiveIdx]);

  const nearSuggestions = useMemo(() => {
    const q = nearInput.trim();
    if (q.length < 2) {
      return [];
    }
    return geoPlaces
      .map((place) => ({
        place,
        score: scoreGeoPlaceMatch(place, q, contextRegion),
      }))
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.place.region !== 'national') -
            Number(a.place.region !== 'national') ||
          a.place.label.localeCompare(b.place.label),
      )
      .slice(0, MAX_PLACE_SUGGESTIONS)
      .map((item) => item.place);
  }, [geoPlaces, nearInput, contextRegion]);

  const reachableFeedsFromOrigin = useMemo(
    () => computeReachableFeeds(selectedOriginStop?.feeds, activeFeedGraph, 4),
    [selectedOriginStop, activeFeedGraph],
  );

  const destSuggestions = useMemo(() => {
    const originSlug = selectedOriginStop?.slug ?? '';
    const candidates = allStations.filter((s) => s.slug !== originSlug);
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
            (s) =>
              featuredForOrigin.has(s.slug) ||
              Boolean(
                s.feeds?.some((f) =>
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
      .map((s) => {
        let score = rankDestStation(s, q);
        if (score > 0) {
          if (activeRegion && s.region === activeRegion) {
            score += 140;
          }
          if (s.isFeatured) {
            score += 80;
          }
          if (featuredForOrigin.has(s.slug)) {
            score += 100;
          } else if (s.feeds?.some((f) => originDirectFeeds.has(f))) {
            score += 50;
          }
          score += Math.min(60, Math.round((s.weekdayTrips ?? 0) / 25));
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

  const formatAgencyLabel = (station: LookupStationOption): string => {
    const names =
      station.services && station.services.length > 0
        ? station.services
        : (station.feeds ?? []).map((f) => activeFeedMeta?.[f]?.name ?? f);
    if (names.length === 0) {
      return '';
    }
    return names.length > 2
      ? `${names.slice(0, 2).join(' · ')} +${names.length - 2}`
      : names.join(' · ');
  };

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
    setSelectedOriginStop(null);
    setModeFilter('ALL');
    setQueryCoords({
      lat: quantizeCoord(place.lat),
      lon: quantizeCoord(place.lon),
    });
  };

  const submitPlaceSearch = async () => {
    setHasInteracted(true);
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
      selectedPlace &&
      normalizeSearchText(trimmed) === normalizeSearchText(selectedPlace.label)
    ) {
      applySelectedPlace(selectedPlace);
      return;
    }

    if (looksLikeStreetAddress(trimmed)) {
      setQueryCoords(null);
      setNearResponse(null);
      setIsGps(false);
      setDisplayLabel(trimmed);
      setUrlQueryText(trimmed);
      setUncoveredLabel(trimmed);
      setUnresolvedKind('street-address');
      setNearOpen(false);
      setNearActiveIdx(-1);
      return;
    }

    const activeIdx = geoIndex ?? (await loadGeoIndex());
    if (activeIdx && !geoIndex) {
      setGeoIndex(activeIdx);
    }
    if (!activeIdx) {
      setApiError(true);
      return;
    }

    const candidates = inferGeoRegionsForQuery(trimmed, activeIdx);
    const missing = candidates.filter((r) => !loadedPlaceRegions.includes(r));
    let combined = [...geoPlaces];
    if (missing.length > 0) {
      const lists = await Promise.all(missing.map((r) => loadGeoPlaces(r)));
      if (lists.some((list) => list === null)) {
        setApiError(true);
        return;
      }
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
        combined = mergeGeoPlaces(combined, fetched);
        setGeoPlaces(combined);
      }
    }

    const best = resolveBestGeoPlace(combined, trimmed, contextRegion);
    if (best) {
      applySelectedPlace(best);
      return;
    }

    setQueryCoords(null);
    setNearResponse(null);
    setIsGps(false);
    setDisplayLabel(trimmed);
    setUrlQueryText(trimmed);
    setUncoveredLabel(trimmed);
    setUnresolvedKind(classifyUnresolvedNearQuery(trimmed));
    setNearOpen(false);
    setNearActiveIdx(-1);
  };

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
        const lat = quantizeCoord(pos.coords.latitude);
        const lon = quantizeCoord(pos.coords.longitude);
        setIsGps(true);
        setNearInput('');
        setDisplayLabel('');
        setUrlQueryText('');
        setSelectedPlace(null);
        setSelectedOriginStop(null);
        setUncoveredLabel(null);
        setUnresolvedKind(null);
        setModeFilter('ALL');
        setQueryCoords({lat, lon});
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
        applySelectedPlace(nearSuggestions[nearActiveIdx]);
      } else {
        e.preventDefault();
        setNearOpen(false);
        void submitPlaceSearch();
      }
    } else if (e.key === 'Escape') {
      setNearOpen(false);
      setNearActiveIdx(-1);
    } else if (e.key === 'Tab') {
      setNearOpen(false);
      setNearActiveIdx(-1);
    }
  };

  const selectDest = (station: LookupStationOption) => {
    setHasInteracted(true);
    setDestSlug(station.slug);
    setDestInput(station.name);
    setDestEditing(false);
    setDestOpen(false);
    setDestActiveIdx(-1);
    setDestNavigated(false);
  };

  const handleDestKeyDown = (e: KeyboardEvent) => {
    const items = destSuggestions.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setDestOpen(true);
      if (items.length === 0) {
        setDestActiveIdx(-1);
        return;
      }
      setDestNavigated(true);
      setDestActiveIdx((i) => (i < 0 ? 0 : Math.min(items.length - 1, i + 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length === 0) {
        setDestActiveIdx(-1);
        return;
      }
      setDestNavigated(true);
      setDestActiveIdx((i) => (i <= 0 ? 0 : i - 1));
    } else if (e.key === 'Enter') {
      if (
        destOpen &&
        items.length > 0 &&
        destActiveIdx >= 0 &&
        destActiveIdx < items.length &&
        (destEditing || destNavigated)
      ) {
        e.preventDefault();
        selectDest(items[destActiveIdx]);
      } else {
        e.preventDefault();
        setDestOpen(false);
        setDestEditing(false);
        setDestNavigated(false);
      }
    } else if (e.key === 'Escape') {
      setDestOpen(false);
      setDestNavigated(false);
    } else if (e.key === 'Tab') {
      setDestOpen(false);
      setDestEditing(false);
      setDestNavigated(false);
    }
  };

  const handlePickOriginStop = (stop: NearStopResult) => {
    setHasInteracted(true);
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

  const baseStops = useMemo(() => {
    if (!nearResponse || !nearResponse.covered) {
      return [];
    }
    return nearResponse.stops.length > 0
      ? nearResponse.stops
      : nearResponse.outsideRadiusNearest;
  }, [nearResponse]);

  const availableModes = useMemo(() => {
    const modeSet = new Set<string>();
    for (const stop of baseStops) {
      for (const m of stop.modes) {
        modeSet.add(normalizeModeFilterKey(m));
      }
    }
    const ordered: Array<{id: string; label: string}> = [
      {id: 'ALL', label: modeFilterShortLabel('ALL')},
    ];
    for (const opt of MODE_FILTER_OPTIONS.slice(1)) {
      if (modeSet.has(opt.id)) {
        ordered.push({id: opt.id, label: opt.shortLabel});
      }
    }
    return ordered;
  }, [baseStops]);

  useEffect(() => {
    if (
      modeFilter !== 'ALL' &&
      availableModes.length > 1 &&
      !availableModes.some((m) => m.id === modeFilter)
    ) {
      setModeFilter('ALL');
    }
  }, [availableModes, modeFilter]);

  const sortStops = (stops: readonly NearStopResult[]): NearStopResult[] => {
    const copy = [...stops];
    if (sortBy === 'wd-grade') {
      copy.sort(
        (a, b) =>
          displayGradeRank(a.wdGrade ?? '—') -
            displayGradeRank(b.wdGrade ?? '—') ||
          (a.wdHEff ?? Number.POSITIVE_INFINITY) -
            (b.wdHEff ?? Number.POSITIVE_INFINITY) ||
          a.distanceM - b.distanceM,
      );
    } else if (sortBy === 'we-grade') {
      copy.sort(
        (a, b) =>
          displayGradeRank(a.weGrade ?? '—') -
            displayGradeRank(b.weGrade ?? '—') ||
          (a.weHEff ?? Number.POSITIVE_INFINITY) -
            (b.weHEff ?? Number.POSITIVE_INFINITY) ||
          a.distanceM - b.distanceM,
      );
    } else {
      copy.sort((a, b) => a.distanceM - b.distanceM);
    }
    return copy;
  };

  const filteredInRadiusStops = useMemo(() => {
    if (!nearResponse?.covered || nearResponse.stops.length === 0) {
      return [];
    }
    const matching = nearResponse.stops.filter((s) =>
      stationMatchesModeFilter(s.modes, modeFilter),
    );
    return sortStops(matching);
  }, [nearResponse, modeFilter, sortBy]);

  const filteredOutsideStops = useMemo(() => {
    if (
      !nearResponse?.covered ||
      nearResponse.stops.length > 0 ||
      nearResponse.outsideRadiusNearest.length === 0
    ) {
      return [];
    }
    const matching = nearResponse.outsideRadiusNearest.filter((s) =>
      stationMatchesModeFilter(s.modes, modeFilter),
    );
    return sortStops(matching);
  }, [nearResponse, modeFilter, sortBy]);

  const cityQuickPlace = useMemo(() => {
    if (!contextCity || geoPlaces.length === 0) {
      return null;
    }
    return resolveBestGeoPlace(geoPlaces, contextCity, contextRegion);
  }, [contextCity, contextRegion, geoPlaces]);

  const hasActiveSearch = Boolean(
    queryCoords || unresolvedKind || urlQueryText,
  );

  const headingTitle = useMemo(() => {
    if (isGps && queryCoords) {
      return 'Stations Near Your Location';
    }
    if (!hasActiveSearch) {
      return contextCity
        ? `Find Stations Near ${contextCity}`
        : 'Find Stations Near Me';
    }
    if (
      unresolvedKind === 'street-address' ||
      unresolvedKind === 'unmatched-place'
    ) {
      return 'Find Stations Near Me';
    }
    if (
      urlQueryText &&
      (/^\d{5}$/.test(urlQueryText) ||
        /^[A-Za-z]\d[A-Za-z]$/.test(urlQueryText))
    ) {
      return `Stations Near ${urlQueryText.toUpperCase()}`;
    }
    if (displayLabel) {
      return `Stations Near ${displayLabel}`;
    }
    if (urlQueryText) {
      return `Stations Near ${urlQueryText}`;
    }
    if (queryCoords) {
      return `Stations Near ${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`;
    }
    return 'Find Stations Near Me';
  }, [
    isGps,
    queryCoords,
    hasActiveSearch,
    contextCity,
    unresolvedKind,
    urlQueryText,
    displayLabel,
  ]);

  const emptySubjectLabel = useMemo(() => {
    if (isGps && queryCoords) {
      return 'your location';
    }
    if (
      urlQueryText &&
      (/^\d{5}$/.test(urlQueryText) ||
        /^[A-Za-z]\d[A-Za-z]$/.test(urlQueryText))
    ) {
      return urlQueryText.toUpperCase();
    }
    return displayLabel || urlQueryText || 'this location';
  }, [isGps, queryCoords, urlQueryText, displayLabel]);

  const activeRadiusLabel = formatRadiusLabel(radiusM);
  const closestStop =
    filteredInRadiusStops.length > 0
      ? [...filteredInRadiusStops].sort((a, b) => a.distanceM - b.distanceM)[0]
      : null;

  const nearWatchlistItem = useMemo<WatchlistItemInput | null>(() => {
    if (
      !nearResponse?.covered ||
      !queryCoords ||
      filteredInRadiusStops.length === 0
    ) {
      return null;
    }
    const bestStop = pickBestGradeRow(
      filteredInRadiusStops.map((stop) => ({
        wdGrade: stop.wdGrade ?? '—',
        weGrade: stop.weGrade ?? '—',
        wdHEff: stop.wdHEff,
        weHEff: stop.weHEff,
        wdCount: stop.weekdayTrips,
        destSlug: stop.slug,
      })),
    );
    const params = new URLSearchParams({
      lat: String(queryCoords.lat),
      lon: String(queryCoords.lon),
    });
    if (displayLabel) {
      params.set('label', displayLabel);
    }
    if (radiusM !== 800) {
      params.set('radius_m', String(radiusM));
    }
    if (urlQueryText) {
      params.set('q', urlQueryText);
    }
    if (contextRegion) {
      params.set('region', contextRegion);
    }
    if (contextCity) {
      params.set('city', contextCity);
    }
    if (isGps) {
      params.set('gps', '1');
    }
    const areaTitle = isGps
      ? `Near ${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`
      : displayLabel ||
        (urlQueryText
          ? urlQueryText.toUpperCase()
          : `${queryCoords.lat.toFixed(3)}, ${queryCoords.lon.toFixed(3)}`);
    const stopCount = filteredInRadiusStops.length;
    const stopWord = stopCount === 1 ? 'stop' : 'stops';
    const modeSuffix =
      modeFilter !== 'ALL' ? ` (${modeFilterShortLabel(modeFilter)})` : '';
    return {
      id: `near:${queryCoords.lat.toFixed(3)},${queryCoords.lon.toFixed(3)}:${radiusM}:${modeFilter}`,
      kind: 'near',
      title: areaTitle,
      subtitle: `Near Me · Best of ${stopCount} ${stopWord} ≤ ${activeRadiusLabel}${modeSuffix}`,
      href: `/near?${params.toString()}`,
      wdGrade: bestStop?.wdGrade ?? '—',
      weGrade: bestStop?.weGrade ?? '—',
      condenseDaily: false,
    };
  }, [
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
  ]);

  const showCoveredControls = Boolean(
    queryCoords && unresolvedKind === null && nearResponse?.covered !== false,
  );

  const nearSafeActiveIdx =
    nearActiveIdx >= 0 && nearActiveIdx < nearSuggestions.length
      ? nearActiveIdx
      : -1;
  const nearActiveDescendant =
    nearOpen && nearSafeActiveIdx >= 0
      ? `near-query-opt-${nearSafeActiveIdx}`
      : undefined;

  const destStation = destSlug ? stationBySlug.get(destSlug) : undefined;

  const liveStatus = useMemo(() => {
    if (!hasInteracted) {
      return '';
    }
    if (apiLoading) {
      return 'Loading nearby transit stations.';
    }
    if (unresolvedKind === 'street-address') {
      return 'Full street-address geocoding is not built in yet. Enter a ZIP code, neighborhood, city, or use your location.';
    }
    if (unresolvedKind === 'unmatched-place' && uncoveredLabel) {
      return `Could not match ${uncoveredLabel} to a neighborhood, ZIP, or landmark.`;
    }
    if (unresolvedKind === 'uncovered-area' && uncoveredLabel) {
      return `WaitGrade does not index transit in ${uncoveredLabel} yet.`;
    }
    if (nearResponse?.covered) {
      if (nearResponse.stops.length === 0) {
        return `No indexed stations within ${activeRadiusLabel} straight-line.`;
      }
      return `Showing ${filteredInRadiusStops.length} stations within ${activeRadiusLabel}.`;
    }
    return '';
  }, [
    hasInteracted,
    apiLoading,
    unresolvedKind,
    uncoveredLabel,
    nearResponse,
    activeRadiusLabel,
    filteredInRadiusStops.length,
  ]);

  const renderStopCard = (stop: NearStopResult) => {
    const wdGrade = stop.wdGrade ?? '—';
    const weGrade = stop.weGrade ?? '—';
    const waitCue = formatStopWaitCue(stop.wdHEff, stop.weHEff);
    const badgeHtml = renderBadgeHtml({
      wd: wdGrade,
      we: weGrade,
      size: 'compact',
      lockup: 'none',
      condense: shouldCondenseDaily(wdGrade, weGrade),
      width: 'slim',
    });
    const isSelfDest = Boolean(destSlug && destSlug === stop.slug);
    const tripHref =
      destSlug && !isSelfDest ? `/trip/${stop.slug}/${destSlug}` : null;
    const walkRouteHref =
      isGps && queryCoords
        ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=${queryCoords.lat},${queryCoords.lon};${stop.lat},${stop.lon}`
        : null;

    return (
      <article key={stop.slug} class="web-card near-stop-card">
        <div class="near-stop-top">
          <div class="near-stop-info">
            <div class="near-stop-title-row">
              <strong class="near-stop-name">{stop.name}</strong>
              <span class="station-code-pill">{stop.code}</span>
            </div>
            <div class="near-stop-services">
              <span class="near-stop-modes">
                {stop.modes.map((m) => (
                  <span
                    key={m}
                    dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                  />
                ))}
              </span>
              {stop.services.length > 0 && (
                <span class="near-stop-ops">{stop.services.join(' · ')}</span>
              )}
            </div>
            <div>
              <span class="near-dist-chip">
                {formatStraightLineDistance(stop.distanceM, radiusM)}{' '}
                straight-line
              </span>
            </div>
          </div>

          <div class="near-stop-grade">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: badgeHtml}}
            />
            {waitCue && <div class="mono near-stop-wait-cue">{waitCue}</div>}
          </div>
        </div>

        <div class="near-stop-actions">
          <a href={`/station/${stop.slug}`} class="link near-station-link">
            Station departures <span aria-hidden="true">→</span>
          </a>

          {walkRouteHref && (
            <a
              href={walkRouteHref}
              target="_blank"
              rel="noopener noreferrer"
              class="link near-walk-link"
            >
              Walking route <span aria-hidden="true">↗</span>
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}

          {tripHref ? (
            <a href={tripHref} class="near-plan-btn near-plan-link">
              Plan trip <span aria-hidden="true">→</span>
            </a>
          ) : isSelfDest ? (
            <span class="near-dest-self-tag">Selected destination</span>
          ) : (
            <button
              type="button"
              onClick={() => handlePickOriginStop(stop)}
              class="near-plan-btn"
            >
              Plan trip from here
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div class="near-shell">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      <header class="near-header">
        <h1>{headingTitle}</h1>
      </header>

      {/* Search, GPS, Radius, Mode & Optional Destination Controls */}
      <form
        class="web-card near-controls-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submitPlaceSearch();
        }}
      >
        <div class="near-input-row">
          <div
            ref={nearWrapRef}
            class="lookup-field near-field"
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
            <label for="near-query" class="lookup-label">
              Neighborhood, ZIP, or landmark
            </label>
            <div class="lookup-input-wrap">
              <input
                ref={nearInputRef}
                id="near-query"
                type="text"
                role="combobox"
                aria-label="Neighborhood, ZIP, or landmark"
                aria-expanded={nearOpen && nearSuggestions.length > 0}
                aria-autocomplete="list"
                aria-controls={
                  nearOpen && nearSuggestions.length > 0
                    ? 'near-query-list'
                    : undefined
                }
                aria-activedescendant={nearActiveDescendant}
                autocomplete="off"
                placeholder="ZIP or neighborhood..."
                value={nearInput}
                class="lookup-input near-input"
                onFocus={() => {
                  if (nearInput.trim().length >= 2) {
                    setNearOpen(true);
                    setNearActiveIdx(-1);
                  }
                }}
                onInput={(e) => {
                  const val = (e.currentTarget as HTMLInputElement).value;
                  setHasInteracted(true);
                  setNearInput(val);
                  setSelectedPlace(null);
                  setNearOpen(val.trim().length >= 2);
                  setNearActiveIdx(-1);
                  setSubmitError('');
                  setGpsStatus('');
                }}
                onKeyDown={handleNearKeyDown}
              />
              {nearInput && (
                <button
                  type="button"
                  aria-label="Clear location"
                  onClick={() => {
                    setHasInteracted(true);
                    setNearInput('');
                    setSelectedPlace(null);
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
                  id="near-query-list"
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
                        id={`near-query-opt-${idx}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isHighlighted}
                        onMouseDown={(e) => {
                          e.preventDefault();
                        }}
                        onClick={() => applySelectedPlace(place)}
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
                          <span class="lookup-option-agency">
                            {regionLabel}
                          </span>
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
            class="near-gps-btn"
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
          <div role="status" class="near-gps-status">
            {gpsStatus}
          </div>
        )}

        {submitError && (
          <div role="alert" class="lookup-error">
            {submitError}
          </div>
        )}

        {showCoveredControls && (
          <>
            <div class="near-filter-row">
              <div
                class="near-radius-group"
                role="group"
                aria-label="Search radius"
              >
                {RADIUS_OPTIONS.map((opt) => {
                  const active = radiusM === opt.meters;
                  return (
                    <button
                      key={opt.meters}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setHasInteracted(true);
                        setRadiusM(opt.meters);
                      }}
                      class={`near-radius-btn${active ? ' is-active' : ''}`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {availableModes.length >= 3 && (
                <div
                  class="near-mode-group"
                  role="group"
                  aria-label="Filter by transit mode"
                >
                  {availableModes.map((tab) => {
                    const active = modeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setHasInteracted(true);
                          setModeFilter(tab.id);
                        }}
                        class={`near-mode-btn${active ? ' is-active' : ''}`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div ref={destSectionRef} class="near-dest-section">
              {selectedOriginStop && (
                <div class="near-origin-context">
                  <span class="near-origin-chip">
                    Origin: <strong>{selectedOriginStop.name}</strong>
                    <button
                      type="button"
                      aria-label={`Clear origin ${selectedOriginStop.name}`}
                      onClick={() => setSelectedOriginStop(null)}
                      class="near-origin-clear"
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </span>
                  {!destStation && (
                    <span class="near-origin-hint">
                      Pick a destination hub below to check your trip grade
                    </span>
                  )}
                </div>
              )}

              <StationCombobox
                inputId="near-dest"
                listId="near-dest-list"
                optionIdPrefix="near-dest-opt"
                label="Going somewhere? (optional hub)"
                ariaLabel="Destination hub"
                placeholder="Destination hub..."
                clearAriaLabel="Clear destination hub"
                inputValue={destInput}
                selectedSlug={destSlug}
                open={destOpen}
                activeIdx={destActiveIdx}
                suggestions={destSuggestions.items}
                totalMatches={destSuggestions.total}
                compactCls=""
                moreHintSuffix="hubs — keep typing to narrow"
                formatAgencyLabel={formatAgencyLabel}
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
                  setHasInteracted(true);
                  setDestInput(val);
                  setDestEditing(true);
                  setDestOpen(true);
                  setDestActiveIdx(-1);
                  setDestNavigated(false);
                  const qNorm = normalizeSearchText(val);
                  if (!qNorm) {
                    setDestSlug('');
                    return;
                  }
                  const exact = findUnambiguousStationMatch(allStations, qNorm);
                  setDestSlug(exact ? exact.slug : '');
                }}
                onKeyDownInput={handleDestKeyDown}
                onClear={() => {
                  setHasInteracted(true);
                  setDestSlug('');
                  setDestInput('');
                  setDestEditing(true);
                  setDestOpen(false);
                  setDestActiveIdx(-1);
                  setDestNavigated(false);
                  destInputRef.current?.focus();
                }}
                onSelectStation={selectDest}
                onHighlightIdx={setDestActiveIdx}
              />

              {selectedOriginStop &&
                destStation &&
                destStation.slug !== selectedOriginStop.slug && (
                  <div class="near-trip-cta-row">
                    <a
                      href={`/trip/${selectedOriginStop.slug}/${destStation.slug}`}
                      class="near-go-trip-btn"
                    >
                      Open trip: {selectedOriginStop.name} → {destStation.name}{' '}
                      <span aria-hidden="true">→</span>
                    </a>
                  </div>
                )}
            </div>
          </>
        )}
      </form>

      {apiError && (
        <div role="alert" class="index-load-error">
          <span>
            Unable to load nearby transit stations right now. Check your
            connection and retry.
          </span>
          <button
            type="button"
            disabled={apiLoading}
            onClick={() => setFetchAttempt((n) => n + 1)}
            class="index-retry-btn"
          >
            {apiLoading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      <section aria-labelledby="near-results-heading" ref={resultsTopRef}>
        <h2 id="near-results-heading" class="sr-only">
          Nearby transit stations
        </h2>

        {!queryCoords && !unresolvedKind && !apiError && !apiLoading && (
          <div class="web-card near-empty-card">
            <p class="near-empty-title">
              {contextCity
                ? `Enter a 5-digit ZIP code or neighborhood in ${contextCity} above, or tap Use my location.`
                : 'Enter a 5-digit ZIP code, neighborhood, or landmark above, or tap Use my location.'}
            </p>
            <div class="near-context-chips">
              {cityQuickPlace && (
                <button
                  type="button"
                  onClick={() => applySelectedPlace(cityQuickPlace)}
                  class="near-context-chip"
                >
                  Search near {cityQuickPlace.label}
                </button>
              )}
              {NEAR_EXAMPLES.map((ex) => (
                <a
                  key={ex.q}
                  href={`/near?q=${encodeURIComponent(ex.q)}&region=${encodeURIComponent(ex.region)}&label=${encodeURIComponent(ex.display)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    setHasInteracted(true);
                    setNearInput(ex.display);
                    setDisplayLabel(ex.display);
                    setUrlQueryText(ex.q);
                    setContextRegion(ex.region);
                    setIsGps(false);
                    setQueryCoords(null);
                  }}
                  class="lookup-example-chip"
                >
                  {ex.label}
                </a>
              ))}
            </div>
          </div>
        )}

        {unresolvedKind === 'street-address' && !apiLoading && !apiError && (
          <div class="web-card near-empty-card">
            <p class="near-empty-title">
              Full street-address geocoding isn&apos;t built in yet.
            </p>
            <p class="empty-state-note">
              Enter a 5-digit ZIP code, neighborhood, city name, or tap Use my
              location to find nearby fixed-route stations.
            </p>
            <div class="near-empty-actions">
              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={gpsLocating}
                class="near-expand-btn"
              >
                {gpsLocating ? 'Locating...' : 'Use my location'}
              </button>
              <a href="/explore" class="soft-chip chip-action">
                Explore stations <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>
        )}

        {unresolvedKind === 'unmatched-place' &&
          uncoveredLabel &&
          !apiLoading &&
          !apiError && (
            <div class="web-card near-empty-card">
              <p class="near-empty-title">
                Couldn&apos;t match &ldquo;{uncoveredLabel}&rdquo; to a
                neighborhood, ZIP, or landmark.
              </p>
              <p class="empty-state-note">
                Try a 5-digit ZIP code, a neighborhood or city name, or tap Use
                my location for exact coordinates.
              </p>
              <div class="near-empty-actions">
                <a href="/explore" class="soft-chip chip-action">
                  Explore stations <span aria-hidden="true">→</span>
                </a>
                <a href="/agencies" class="link near-agencies-link">
                  Supported agencies &amp; feeds
                </a>
              </div>
            </div>
          )}

        {unresolvedKind === 'uncovered-area' &&
          uncoveredLabel &&
          !apiLoading &&
          !apiError && (
            <div class="web-card near-empty-card">
              <p class="near-empty-title">
                WaitGrade doesn&apos;t index transit in {uncoveredLabel} yet.
              </p>
              <p class="empty-state-note">
                WaitGrade currently covers fixed-route rail, metro, light rail,
                BRT, and ferry across 10 North American metros, Amtrak, and
                Shinkansen (excluding local city buses).
              </p>
              <div class="near-empty-actions">
                <a href="/explore" class="soft-chip chip-action">
                  Explore stations <span aria-hidden="true">→</span>
                </a>
                <a href="/agencies" class="link near-agencies-link">
                  Supported agencies &amp; feeds
                </a>
              </div>
            </div>
          )}

        {nearResponse?.covered && !apiError && unresolvedKind === null && (
          <>
            {nearResponse.stops.length > 0 ? (
              <>
                <div class="near-summary-bar">
                  <div class="near-summary-text">
                    {filteredInRadiusStops.length}{' '}
                    {filteredInRadiusStops.length === 1 ? 'stop' : 'stops'} ≤{' '}
                    {activeRadiusLabel}
                    {closestStop && (
                      <>
                        {' · Closest: '}
                        <strong>{closestStop.name}</strong> (WD{' '}
                        {closestStop.wdGrade ?? '—'} / WE{' '}
                        {closestStop.weGrade ?? '—'},{' '}
                        {formatMilesValue(closestStop.distanceM, radiusM)})
                      </>
                    )}
                  </div>

                  <div class="near-summary-actions">
                    {nearWatchlistItem && (
                      <PinPlaceButton
                        item={nearWatchlistItem}
                        label="Pin area"
                        pinnedLabel="Pinned ✓"
                      />
                    )}
                    <select
                      aria-label="Sort nearby stations"
                      value={sortBy}
                      onChange={(e) => {
                        setHasInteracted(true);
                        setSortBy(
                          (e.currentTarget as HTMLSelectElement)
                            .value as NearSortMode,
                        );
                      }}
                      class="explore-sort-select near-sort-select"
                    >
                      <option value="distance">Sort: Closest distance</option>
                      <option value="wd-grade">Sort: Best weekday grade</option>
                      <option value="we-grade">Sort: Best weekend grade</option>
                    </select>
                  </div>
                </div>

                <p class="near-top-caveat">
                  Straight-line distance only — highways, tracks, or water may
                  make walks longer.
                </p>

                {filteredInRadiusStops.length === 0 ? (
                  <div class="web-card near-empty-card">
                    <p class="near-empty-title">
                      No {modeFilterShortLabel(modeFilter)} stations within{' '}
                      {activeRadiusLabel}.
                    </p>
                    <div class="near-empty-actions">
                      <button
                        type="button"
                        onClick={() => setModeFilter('ALL')}
                        class="near-expand-btn"
                      >
                        Show all {nearResponse.stops.length} nearby{' '}
                        {nearResponse.stops.length === 1
                          ? 'station'
                          : 'stations'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div class="near-stops-list">
                    {filteredInRadiusStops.map(renderStopCard)}
                  </div>
                )}
              </>
            ) : (
              <>
                <div class="web-card near-empty-card">
                  <p class="near-empty-title">
                    No indexed fixed-route stations within {activeRadiusLabel}{' '}
                    straight-line of {emptySubjectLabel}.
                  </p>
                  <p class="empty-state-note">
                    {radiusM < 3200
                      ? 'Expand the straight-line radius to see nearby stations:'
                      : 'No fixed-route stops sit within 2 mi straight-line here.'}
                  </p>
                  {radiusM < 3200 && (
                    <div class="near-empty-actions">
                      {radiusM < 1600 && (
                        <button
                          type="button"
                          onClick={() => {
                            setHasInteracted(true);
                            setRadiusM(1600);
                          }}
                          class="near-expand-btn"
                        >
                          Expand to 1 mi
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setHasInteracted(true);
                          setRadiusM(3200);
                        }}
                        class="near-expand-btn"
                      >
                        Expand to 2 mi
                      </button>
                    </div>
                  )}
                </div>

                {filteredOutsideStops.length > 0 && (
                  <div class="near-outside-block">
                    <div class="near-summary-bar">
                      <div class="near-outside-title">
                        CLOSEST INDEXED STATIONS OUTSIDE{' '}
                        {activeRadiusLabel.toUpperCase()}
                      </div>
                      <select
                        aria-label="Sort closest outside-radius stations"
                        value={sortBy}
                        onChange={(e) => {
                          setHasInteracted(true);
                          setSortBy(
                            (e.currentTarget as HTMLSelectElement)
                              .value as NearSortMode,
                          );
                        }}
                        class="explore-sort-select near-sort-select"
                      >
                        <option value="distance">Sort: Closest distance</option>
                        <option value="wd-grade">
                          Sort: Best weekday grade
                        </option>
                        <option value="we-grade">
                          Sort: Best weekend grade
                        </option>
                      </select>
                    </div>
                    <p class="near-top-caveat">
                      Straight-line distance only — highways, tracks, or water
                      may make walks longer.
                    </p>
                    <div class="near-stops-list">
                      {filteredOutsideStops.map(renderStopCard)}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>

      <p class="near-scope-note">
        Distances are straight-line (as the crow flies) and shown separately
        from transit grades. Highways, rail tracks, rivers, or missing sidewalks
        can make the actual walk much longer — check a walking map before
        relying on a nearby stop. Local city buses are excluded.
      </p>
    </div>
  );
}
