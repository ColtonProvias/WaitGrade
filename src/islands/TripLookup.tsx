import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {
  computeReachableFeeds,
  findUnambiguousStationMatch,
  normalizeSearchText,
  scoreStationSearch,
} from '../core/search.js';
import {type LookupStationOption, loadClientSiteIndex} from './client-index.js';
import {StationCombobox} from './StationCombobox.js';

export type {LookupStationOption};

/** Pre-built origin/destination corridor link used to prioritize featured trip pairs. */
export interface LookupTripPair {
  readonly originSlug: string;
  readonly destSlug: string;
}

/** Props for the accessible origin/destination and station lookup widget. */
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

const MAX_SUGGESTIONS = 28;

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

/**
 * Dual-mode tabbed transit lookup widget supporting Trip O-D and Station Board modes.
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

  const [lookupTab, setLookupTab] = useState<'trip' | 'station'>('trip');
  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);
  const [activeFeedGraph, setActiveFeedGraph] = useState<
    Readonly<Record<string, readonly string[]>> | undefined
  >(feedGraph);
  const [activeFeedMeta, setActiveFeedMeta] = useState<
    Readonly<Record<string, {readonly name: string}>> | undefined
  >(feedMeta);

  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [indexAttempt, setIndexAttempt] = useState(0);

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
      setAllStations(payload.stations);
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
    if (station.services && station.services.length > 0) {
      return station.services.slice(0, 3).join(' · ');
    }
    if (station.feeds && station.feeds.length > 0) {
      return station.feeds
        .map((f) => activeFeedMeta?.[f]?.name ?? formatFallbackFeedName(f))
        .join(' · ');
    }
    return '';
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
  const originInputRef = useRef<HTMLInputElement>(null);
  const destInputRef = useRef<HTMLInputElement>(null);
  const tripTabRef = useRef<HTMLButtonElement>(null);
  const stationTabRef = useRef<HTMLButtonElement>(null);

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
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

  const originStation = stationBySlug.get(originSlug);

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

  const submitLookup = () => {
    setSubmitError('');
    const originRes = resolveSlugFromInput(
      originSlug,
      originInput,
      allStations,
    );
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

    const destRes = resolveSlugFromInput(
      destSlug,
      trimmedDest,
      reachableDestStations,
    );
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

    const resolvedOriginStation = stationBySlug.get(resolvedOrigin);
    setSubmitError(
      resolvedOriginStation
        ? `No connected route from ${resolvedOriginStation.name} matches "${trimmedDest}". Clear the origin or pick from suggestions.`
        : 'Select a matching destination station from the list.',
    );
    destInputRef.current?.focus();
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    submitLookup();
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
          submitLookup();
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

  const switchLookupTab = (next: 'trip' | 'station') => {
    setLookupTab(next);
    setSubmitError('');
    if (next === 'station') {
      setDestOpen(false);
      setDestEditing(false);
      setDestActiveIdx(-1);
      setDestNavigated(false);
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
      let next: 'trip' | 'station';
      if (e.key === 'Home') {
        next = 'trip';
      } else if (e.key === 'End') {
        next = 'station';
      } else {
        next = lookupTab === 'trip' ? 'station' : 'trip';
      }
      switchLookupTab(next);
      if (next === 'trip') {
        tripTabRef.current?.focus();
      } else {
        stationTabRef.current?.focus();
      }
    }
  };

  const compactCls = isCompact ? ' is-compact' : '';
  const hasOrigin = Boolean(originSlug || originInput.trim());
  const hasDest = Boolean(destSlug || destInput.trim());
  const canSubmit = isStationMode
    ? hasOrigin
    : isCompact
      ? hasOrigin
      : hasOrigin && hasDest;

  const originNoun = isStationMode ? 'station' : 'origin station';
  const liveStatus = originOpen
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
            : 'Type a destination name, city, or code.'}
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

  const lookupPanelBody = (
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
              ? 'Chicago Union, NY Penn, SFO, Toronto Union...'
              : 'Chicago Union, NY Penn, SFO...'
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
            setOriginActiveIdx(originEditing ? 0 : -1);
            setOriginNavigated(false);
          }}
          onClickInput={() => setOriginOpen(true)}
          onInputText={(val) => {
            setOriginInput(val);
            setOriginEditing(true);
            setOriginOpen(true);
            setOriginActiveIdx(0);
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
            setOriginActiveIdx(0);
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
              placeholder="Baltimore Penn, Daly City, Union Sq..."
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
                setDestActiveIdx(destEditing ? 0 : -1);
                setDestNavigated(false);
              }}
              onClickInput={() => setDestOpen(true)}
              onInputText={(val) => {
                setDestInput(val);
                setDestEditing(true);
                setDestOpen(true);
                setDestActiveIdx(0);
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
                setDestActiveIdx(0);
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
              Search{' '}
              {(totalStationCount ?? allStations.length).toLocaleString()}{' '}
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
                {HERO_EXAMPLES.map((ex) => (
                  <a
                    key={`${ex.originSlug}-${ex.destSlug}`}
                    href={`/trip/${ex.originSlug}/${ex.destSlug}`}
                    class="lookup-example-chip"
                  >
                    {ex.label}
                  </a>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );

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
        </div>
      )}

      {!isCompact ? (
        <div
          id="tl-panel-lookup"
          role="tabpanel"
          aria-labelledby={isStationMode ? 'tl-tab-station' : 'tl-tab-trip'}
        >
          {lookupPanelBody}
        </div>
      ) : (
        lookupPanelBody
      )}
    </form>
  );
}
