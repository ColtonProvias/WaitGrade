import {useEffect, useMemo, useRef, useState} from 'preact/hooks';

/** Station search entry passed to the trip/station lookup combobox. */
export interface LookupStationOption {
  readonly code?: string;
  readonly slug: string;
  readonly name: string;
  readonly city?: string;
  readonly location: string;
  readonly feeds?: readonly string[];
  readonly services?: readonly string[];
  readonly aliases?: readonly string[];
  readonly isFeatured?: boolean;
}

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
  readonly initialOrigin?: string;
  readonly initialDest?: string;
  readonly variant?: 'hero' | 'compact';
}

interface IndexPayload {
  readonly stations?: readonly LookupStationOption[];
  readonly featuredTrips?: readonly LookupTripPair[];
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
}

const FEED_LABELS: Readonly<Record<string, string>> = {
  'mta-subway': 'NYC Subway',
  lirr: 'LIRR',
  mnr: 'Metro-North',
  'njt-rail': 'NJ Transit',
  path: 'PATH',
  cta: "CTA 'L'",
  metra: 'Metra',
  bart: 'BART',
  caltrain: 'Caltrain',
  vta: 'VTA Rail',
  muni: 'Muni Metro',
  smart: 'SMART',
  amtrak: 'Amtrak',
  shinkansen: 'Shinkansen',
};

const MAX_SUGGESTIONS = 28;

let cachedIndexPromise: Promise<IndexPayload | null> | null = null;

function loadClientIndex(): Promise<IndexPayload | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedIndexPromise) {
    cachedIndexPromise = fetch('/data/v1/index.json')
      .then((res) => (res.ok ? (res.json() as Promise<IndexPayload>) : null))
      .catch(() => null);
  }
  return cachedIndexPromise;
}

function formatAgencyLabel(station: LookupStationOption): string {
  if (station.services && station.services.length > 0) {
    return station.services.slice(0, 3).join(' · ');
  }
  if (station.feeds && station.feeds.length > 0) {
    return station.feeds
      .map((f) => FEED_LABELS[f] ?? f.toUpperCase())
      .join(' · ');
  }
  return '';
}

function scoreMatch(station: LookupStationOption, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) {
    return station.isFeatured ? 10 : 1;
  }

  const name = station.name.toLowerCase();
  const slug = station.slug.toLowerCase();
  const code = (station.code ?? station.slug).toLowerCase();
  const codeSuffix = code.includes('-') ? code.split('-')[1] : code;
  const location = station.location.toLowerCase();
  const city = (station.city ?? '').toLowerCase();
  const agencies = formatAgencyLabel(station).toLowerCase();
  const aliases = station.aliases ?? [];

  if (name === q || slug === q || code === q || aliases.includes(q)) {
    return 1000;
  }
  if (code.startsWith(q) || codeSuffix.startsWith(q)) {
    return 800 + (station.isFeatured ? 20 : 0);
  }
  if (name.startsWith(q)) {
    return 600 + (station.isFeatured ? 20 : 0);
  }
  const words = name.split(/[\s\-–/()]+/);
  if (words.some((w) => w.startsWith(q))) {
    return 400 + (station.isFeatured ? 20 : 0);
  }
  if (name.includes(q)) {
    return 250 + (station.isFeatured ? 15 : 0);
  }
  if (city.includes(q) || location.includes(q)) {
    return 150 + (station.isFeatured ? 10 : 0);
  }
  if (
    agencies.includes(q) ||
    code.includes(q) ||
    slug.includes(q) ||
    aliases.some((a) => a.includes(q))
  ) {
    return 100;
  }
  return 0;
}

function computeReachableFeeds(
  startFeeds: readonly string[] | undefined,
  feedGraph: Readonly<Record<string, readonly string[]>> | undefined,
  maxHops = 4,
): Set<string> {
  const visited = new Set<string>(startFeeds ?? []);
  if (!feedGraph || visited.size === 0) {
    return visited;
  }
  let frontier = [...visited];
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop++) {
    const next: string[] = [];
    for (const feedId of frontier) {
      for (const neighbor of feedGraph[feedId] ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
  }
  return visited;
}

/**
 * Dual-mode tabbed transit lookup widget supporting Trip O-D and Station Board modes.
 */
export function TripLookup({
  stations,
  trips,
  feedGraph,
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

  useEffect(() => {
    if (feedGraph) {
      setActiveFeedGraph(feedGraph);
    }
  }, [feedGraph]);

  useEffect(() => {
    let active = true;
    loadClientIndex().then((payload) => {
      if (!active || !payload) {
        return;
      }
      if (payload.stations && payload.stations.length > 0) {
        setAllStations(payload.stations);
      }
      if (payload.featuredTrips && payload.featuredTrips.length > 0) {
        setAllTrips(payload.featuredTrips);
      }
      if (payload.feedGraph) {
        setActiveFeedGraph(payload.feedGraph);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const stationBySlug = useMemo(() => {
    const map = new Map<string, LookupStationOption>();
    for (const s of allStations) {
      map.set(s.slug, s);
    }
    return map;
  }, [allStations]);

  const initialOriginStation = stationBySlug.get(initialOrigin);
  const initialDestStation = stationBySlug.get(initialDest);

  const [originSlug, setOriginSlug] = useState<string>(initialOrigin);
  const [originInput, setOriginInput] = useState<string>(
    initialOriginStation?.name ?? '',
  );
  const [originEditing, setOriginEditing] = useState<boolean>(false);
  const [originOpen, setOriginOpen] = useState<boolean>(false);
  const [originActiveIdx, setOriginActiveIdx] = useState<number>(0);

  const [destSlug, setDestSlug] = useState<string>(initialDest);
  const [destInput, setDestInput] = useState<string>(
    initialDestStation?.name ?? '',
  );
  const [destEditing, setDestEditing] = useState<boolean>(false);
  const [destOpen, setDestOpen] = useState<boolean>(false);
  const [destActiveIdx, setDestActiveIdx] = useState<number>(0);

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
    if (!originOpen) {
      return;
    }
    const el = document.getElementById(`lookup-origin-opt-${originActiveIdx}`);
    el?.scrollIntoView({block: 'nearest'});
  }, [originOpen, originActiveIdx]);

  useEffect(() => {
    if (!destOpen) {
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
      }
      if (
        destWrapRef.current &&
        target &&
        !destWrapRef.current.contains(target)
      ) {
        setDestOpen(false);
        setDestEditing(false);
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
      return Boolean(s.feeds?.some((f) => reachableFeedsFromOrigin.has(f)));
    });

    return reachable.length > 0 ? reachable : candidates;
  }, [allStations, allTrips, originSlug, reachableFeedsFromOrigin]);

  const originSuggestions = useMemo(() => {
    const q = originEditing ? originInput.trim() : '';
    const scored = allStations
      .map((s) => ({station: s, score: scoreMatch(s, q)}))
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
        let score = scoreMatch(s, q);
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
    setOriginActiveIdx(0);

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
          currentDest?.feeds?.some((f) => origReachableFeeds.has(f)),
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
    setDestActiveIdx(0);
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

    setDestSlug(prevOrigSlug);
    setDestInput(prevOrigInput);
    setDestEditing(false);
    setDestOpen(false);
  };

  const resolveSlugFromInput = (
    slug: string,
    rawInput: string,
    pool: readonly LookupStationOption[],
  ): string => {
    const selected = slug ? stationBySlug.get(slug) : undefined;
    if (selected) {
      if (
        rawInput.trim() === '' ||
        rawInput.trim().toLowerCase() === selected.name.toLowerCase()
      ) {
        return slug;
      }
    }
    const q = rawInput.trim().toLowerCase();
    if (!q) {
      return '';
    }
    const exact = pool.find(
      (s) =>
        s.slug.toLowerCase() === q ||
        (s.code ?? '').toLowerCase() === q ||
        s.name.toLowerCase() === q,
    );
    if (exact) {
      return exact.slug;
    }
    const ranked = pool
      .map((s) => ({s, score: scoreMatch(s, q)}))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name));
    return ranked[0]?.s.slug ?? slug;
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    const resolvedOrigin = resolveSlugFromInput(
      originSlug,
      originInput,
      allStations,
    );
    if (!resolvedOrigin) {
      return;
    }

    if (!isCompact && lookupTab === 'station') {
      window.location.href = `/station/${resolvedOrigin}`;
      return;
    }

    const trimmedDest = destInput.trim();
    if (!trimmedDest) {
      if (isCompact) {
        window.location.href = `/station/${resolvedOrigin}`;
      }
      return;
    }

    const resolvedDest = resolveSlugFromInput(
      destSlug,
      trimmedDest,
      reachableDestStations,
    );
    if (resolvedDest && resolvedDest !== resolvedOrigin) {
      window.location.href = `/trip/${resolvedOrigin}/${resolvedDest}`;
    } else if (isCompact) {
      window.location.href = `/station/${resolvedOrigin}`;
    }
  };

  const handleOriginKeyDown = (e: KeyboardEvent) => {
    const items = originSuggestions.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOriginOpen(true);
      setOriginActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOriginActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && originOpen && items.length > 0) {
      e.preventDefault();
      selectOrigin(items[Math.min(originActiveIdx, items.length - 1)]);
    } else if (e.key === 'Escape') {
      setOriginOpen(false);
    } else if (e.key === 'Tab') {
      setOriginOpen(false);
    }
  };

  const handleDestKeyDown = (e: KeyboardEvent) => {
    const items = destSuggestions.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setDestOpen(true);
      setDestActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setDestActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && destOpen && items.length > 0) {
      e.preventDefault();
      selectDest(items[Math.min(destActiveIdx, items.length - 1)]);
    } else if (e.key === 'Escape') {
      setDestOpen(false);
    } else if (e.key === 'Tab') {
      setDestOpen(false);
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
      setLookupTab(next);
      if (next === 'trip') {
        tripTabRef.current?.focus();
      } else {
        stationTabRef.current?.focus();
      }
    }
  };

  const isStationMode = !isCompact && lookupTab === 'station';
  const compactCls = isCompact ? ' is-compact' : '';
  const hasOrigin = Boolean(originSlug || originInput.trim());
  const hasDest = Boolean(destSlug || destInput.trim());
  const canSubmit = isStationMode
    ? hasOrigin
    : isCompact
      ? hasOrigin
      : hasOrigin && hasDest;

  const originActiveId =
    originOpen && originSuggestions.items.length > 0
      ? `lookup-origin-opt-${Math.min(originActiveIdx, originSuggestions.items.length - 1)}`
      : undefined;
  const destActiveId =
    destOpen && destSuggestions.items.length > 0
      ? `lookup-dest-opt-${Math.min(destActiveIdx, destSuggestions.items.length - 1)}`
      : undefined;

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

  const lookupPanelBody = (
    <>
      <div class={isStationMode ? 'lookup-field' : `lookup-grid${compactCls}`}>
        {/* Origin / Station Combobox */}
        <div
          ref={originWrapRef}
          class={`lookup-field${compactCls}`}
          onBlur={(e) => {
            const related = e.relatedTarget as Node | null;
            if (
              originWrapRef.current &&
              related &&
              !originWrapRef.current.contains(related)
            ) {
              setOriginOpen(false);
              setOriginEditing(false);
            }
          }}
        >
          <label for="lookup-origin" class="lookup-label">
            {isStationMode ? 'Station' : 'From'}
          </label>
          <div class="lookup-input-wrap">
            <input
              ref={originInputRef}
              id="lookup-origin"
              type="text"
              role="combobox"
              aria-label={isStationMode ? 'Station search' : 'From station'}
              aria-expanded={originOpen}
              aria-autocomplete="list"
              aria-controls={originOpen ? 'lookup-origin-list' : undefined}
              aria-activedescendant={originActiveId}
              autocomplete="off"
              placeholder={
                isStationMode
                  ? 'Search station name or code...'
                  : 'Search origin station...'
              }
              value={originInput}
              class={`lookup-input${compactCls}`}
              onFocus={() => {
                setOriginOpen(true);
                setOriginActiveIdx(0);
              }}
              onClick={() => {
                setOriginOpen(true);
              }}
              onInput={(e) => {
                const val = (e.currentTarget as HTMLInputElement).value;
                setOriginInput(val);
                setOriginEditing(true);
                setOriginOpen(true);
                setOriginActiveIdx(0);
                const qLow = val.trim().toLowerCase();
                const exact = allStations.find(
                  (s) =>
                    s.name.toLowerCase() === qLow ||
                    (s.code ?? '').toLowerCase() === qLow,
                );
                if (exact) {
                  setOriginSlug(exact.slug);
                }
              }}
              onKeyDown={handleOriginKeyDown}
            />
            {originInput && (
              <button
                type="button"
                aria-label="Clear origin station"
                onClick={() => {
                  setOriginSlug('');
                  setOriginInput('');
                  setOriginEditing(true);
                  setOriginOpen(true);
                  setOriginActiveIdx(0);
                  originInputRef.current?.focus();
                }}
                class="lookup-clear-btn"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>

          {originOpen && (
            <div id="lookup-origin-list" role="listbox" class="lookup-popover">
              {originSuggestions.items.length === 0 ? (
                <div class="lookup-empty">No matching stations found.</div>
              ) : (
                <>
                  {originSuggestions.items.map((st, idx) => {
                    const isSelected = st.slug === originSlug;
                    const isHighlighted = idx === originActiveIdx;
                    const agency = formatAgencyLabel(st);
                    return (
                      <button
                        key={st.slug}
                        id={`lookup-origin-opt-${idx}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isSelected}
                        onMouseDown={(e) => {
                          e.preventDefault();
                        }}
                        onClick={() => selectOrigin(st)}
                        onMouseEnter={() => setOriginActiveIdx(idx)}
                        class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                      >
                        <span class="lookup-option-top">
                          <span class="lookup-option-name">{st.name}</span>
                          {agency && (
                            <span class="lookup-option-agency">{agency}</span>
                          )}
                        </span>
                        <span class="lookup-option-meta">
                          <span class="tl-code">
                            {st.code ?? st.slug.toUpperCase()}
                          </span>
                          <span class="lookup-option-loc">{st.location}</span>
                        </span>
                      </button>
                    );
                  })}
                  {originSuggestions.total > originSuggestions.items.length && (
                    <div class="lookup-more-hint">
                      Showing {originSuggestions.items.length} of{' '}
                      {originSuggestions.total} stations — keep typing to narrow
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Swap & To Combobox (Trip mode only) */}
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

            <div
              ref={destWrapRef}
              class={`lookup-field${compactCls}`}
              onBlur={(e) => {
                const related = e.relatedTarget as Node | null;
                if (
                  destWrapRef.current &&
                  related &&
                  !destWrapRef.current.contains(related)
                ) {
                  setDestOpen(false);
                  setDestEditing(false);
                }
              }}
            >
              <label for="lookup-dest" class="lookup-label">
                To
              </label>
              <div class="lookup-input-wrap">
                <input
                  ref={destInputRef}
                  id="lookup-dest"
                  type="text"
                  role="combobox"
                  aria-label="To station"
                  aria-expanded={destOpen}
                  aria-autocomplete="list"
                  aria-controls={destOpen ? 'lookup-dest-list' : undefined}
                  aria-activedescendant={destActiveId}
                  autocomplete="off"
                  placeholder="Destination station..."
                  value={destInput}
                  class={`lookup-input${compactCls}`}
                  onFocus={() => {
                    setDestOpen(true);
                    setDestActiveIdx(0);
                  }}
                  onClick={() => {
                    setDestOpen(true);
                  }}
                  onInput={(e) => {
                    const val = (e.currentTarget as HTMLInputElement).value;
                    setDestInput(val);
                    setDestEditing(true);
                    setDestOpen(true);
                    setDestActiveIdx(0);
                    if (!val.trim()) {
                      setDestSlug('');
                      return;
                    }
                    const qLow = val.trim().toLowerCase();
                    const exact = reachableDestStations.find(
                      (s) =>
                        s.name.toLowerCase() === qLow ||
                        (s.code ?? '').toLowerCase() === qLow,
                    );
                    if (exact) {
                      setDestSlug(exact.slug);
                    }
                  }}
                  onKeyDown={handleDestKeyDown}
                />
                {destInput && (
                  <button
                    type="button"
                    aria-label="Clear destination station"
                    onClick={() => {
                      setDestSlug('');
                      setDestInput('');
                      setDestEditing(true);
                      setDestOpen(true);
                      setDestActiveIdx(0);
                      destInputRef.current?.focus();
                    }}
                    class="lookup-clear-btn"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                )}
              </div>

              {destOpen && (
                <div
                  id="lookup-dest-list"
                  role="listbox"
                  class="lookup-popover"
                >
                  {destSuggestions.items.length === 0 ? (
                    <div class="lookup-empty">
                      No reachable destinations match &ldquo;{destInput}&rdquo;.
                    </div>
                  ) : (
                    <>
                      {destSuggestions.items.map((st, idx) => {
                        const isSelected = st.slug === destSlug;
                        const isHighlighted = idx === destActiveIdx;
                        const agency = formatAgencyLabel(st);
                        return (
                          <button
                            key={st.slug}
                            id={`lookup-dest-opt-${idx}`}
                            type="button"
                            role="option"
                            tabIndex={-1}
                            aria-selected={isSelected}
                            onMouseDown={(e) => {
                              e.preventDefault();
                            }}
                            onClick={() => selectDest(st)}
                            onMouseEnter={() => setDestActiveIdx(idx)}
                            class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                          >
                            <span class="lookup-option-top">
                              <span class="lookup-option-name">{st.name}</span>
                              {agency && (
                                <span class="lookup-option-agency">
                                  {agency}
                                </span>
                              )}
                            </span>
                            <span class="lookup-option-meta">
                              <span class="tl-code">
                                {st.code ?? st.slug.toUpperCase()}
                              </span>
                              <span class="lookup-option-loc">
                                {st.location}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                      {destSuggestions.total > destSuggestions.items.length && (
                        <div class="lookup-more-hint">
                          Showing {destSuggestions.items.length} of{' '}
                          {destSuggestions.total} reachable stops
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {isCompact && (
          <button type="submit" disabled={!canSubmit} class="lookup-go-btn">
            Go
          </button>
        )}
      </div>

      {!isCompact && (
        <div class="lookup-hero-foot">
          <div class="lookup-hero-meta">
            Search {allStations.length.toLocaleString()} stations across NYC,
            Chicago, the Bay Area, US National &amp; Shinkansen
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
            onClick={() => setLookupTab('trip')}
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
            onClick={() => setLookupTab('station')}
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
