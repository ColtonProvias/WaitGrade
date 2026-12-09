import {useEffect, useMemo, useRef, useState} from 'preact/hooks';

/** Station search entry passed to the trip lookup combobox. */
export interface LookupStationOption {
  readonly slug: string;
  readonly name: string;
  readonly location: string;
  readonly feeds?: readonly string[];
  readonly services?: readonly string[];
  readonly isFeatured?: boolean;
}

/** Pre-built origin/destination corridor link used to prioritize featured trip pairs. */
export interface LookupTripPair {
  readonly originSlug: string;
  readonly destSlug: string;
}

/** Props for the accessible origin/destination autocomplete lookup form. */
export interface TripLookupProps {
  readonly stations: readonly LookupStationOption[];
  readonly trips: readonly LookupTripPair[];
  readonly initialOrigin?: string;
  readonly initialDest?: string;
  readonly variant?: 'hero' | 'compact';
}

interface IndexPayload {
  readonly stations?: readonly LookupStationOption[];
  readonly featuredTrips?: readonly LookupTripPair[];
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
  const location = station.location.toLowerCase();
  const agencies = formatAgencyLabel(station).toLowerCase();

  if (name === q || slug === q) {
    return 1000;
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
  if (location.includes(q)) {
    return 150 + (station.isFeatured ? 10 : 0);
  }
  if (agencies.includes(q) || slug.includes(q)) {
    return 100;
  }
  return 0;
}

/**
 * Dual-combobox transit origin and destination search widget.
 */
export function TripLookup({
  stations,
  trips,
  initialOrigin = '',
  initialDest = '',
  variant = 'hero',
}: TripLookupProps) {
  const isCompact = variant === 'compact';

  const [allStations, setAllStations] =
    useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);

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

  // Sync display labels once full 668-station index finishes hydrating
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

  // Close popovers on outside click
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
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
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const originStation = stationBySlug.get(originSlug);

  // Determine reachable destinations from currently selected origin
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

    const originFeeds = new Set(originStation?.feeds ?? []);
    if (originFeeds.size === 0 && featuredDestSlugs.size === 0) {
      return candidates;
    }

    const reachable = candidates.filter((s) => {
      if (featuredDestSlugs.has(s.slug)) {
        return true;
      }
      return Boolean(s.feeds?.some((f) => originFeeds.has(f)));
    });

    return reachable.length > 0 ? reachable : candidates;
  }, [allStations, allTrips, originSlug, originStation]);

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
    const q = destEditing ? destInput.trim() : '';
    const scored = reachableDestStations
      .map((s) => {
        let score = scoreMatch(s, q);
        if (score > 0 && featuredForOrigin.has(s.slug)) {
          score += 25;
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
  }, [reachableDestStations, allTrips, originSlug, destInput, destEditing]);

  const selectOrigin = (station: LookupStationOption) => {
    setOriginSlug(station.slug);
    setOriginInput(station.name);
    setOriginEditing(false);
    setOriginOpen(false);
    setOriginActiveIdx(0);

    // Clear incompatible destination if it neither shares a feed nor is a featured pair
    if (destSlug) {
      if (destSlug === station.slug) {
        setDestSlug('');
        setDestInput('');
      } else {
        const currentDest = stationBySlug.get(destSlug);
        const origFeeds = new Set(station.feeds ?? []);
        const sharesFeed = Boolean(
          currentDest?.feeds?.some((f) => origFeeds.has(f)),
        );
        const isFeaturedPair = allTrips.some(
          (t) => t.originSlug === station.slug && t.destSlug === destSlug,
        );
        if (origFeeds.size > 0 && !sharesFeed && !isFeaturedPair) {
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
      (s) => s.slug.toLowerCase() === q || s.name.toLowerCase() === q,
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

    const trimmedDest = destInput.trim();
    if (!trimmedDest) {
      window.location.href = `/station/${resolvedOrigin}`;
      return;
    }

    const resolvedDest = resolveSlugFromInput(
      destSlug,
      trimmedDest,
      reachableDestStations,
    );
    if (resolvedDest && resolvedDest !== resolvedOrigin) {
      window.location.href = `/trip/${resolvedOrigin}/${resolvedDest}`;
    } else {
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
    } else if (
      e.key === 'Enter' &&
      destOpen &&
      items.length > 0 &&
      destEditing
    ) {
      e.preventDefault();
      selectDest(items[Math.min(destActiveIdx, items.length - 1)]);
    } else if (e.key === 'Escape') {
      setDestOpen(false);
    }
  };

  const compactCls = isCompact ? ' is-compact' : '';

  return (
    <form
      onSubmit={handleSubmit}
      class={isCompact ? 'lookup-form--compact' : 'web-card lookup-form'}
    >
      <div class={`lookup-grid${compactCls}`}>
        {/* Origin Combobox */}
        <div ref={originWrapRef} class={`lookup-field${compactCls}`}>
          <label for="lookup-origin" class="lookup-label">
            From
          </label>
          <div class="lookup-input-wrap">
            <input
              id="lookup-origin"
              type="text"
              role="combobox"
              aria-label="From station"
              aria-expanded={originOpen}
              aria-autocomplete="list"
              aria-controls="lookup-origin-list"
              autocomplete="off"
              placeholder="Search origin station..."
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
                const exact = allStations.find(
                  (s) => s.name.toLowerCase() === val.trim().toLowerCase(),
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
                }}
                class="lookup-clear-btn"
              >
                ×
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
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectOrigin(st);
                        }}
                        onMouseEnter={() => setOriginActiveIdx(idx)}
                        class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                      >
                        <div class="island-min0">
                          <div class="lookup-option-name">{st.name}</div>
                          <div class="lookup-option-loc">{st.location}</div>
                        </div>
                        {agency && (
                          <span class="lookup-option-agency">{agency}</span>
                        )}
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

        {/* Swap Button */}
        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap origin and destination"
          title="Swap stations"
          class={`lookup-swap-btn${compactCls}`}
        >
          ⇄
        </button>

        {/* Destination Combobox */}
        <div ref={destWrapRef} class={`lookup-field${compactCls}`}>
          <label for="lookup-dest" class="lookup-label">
            To
          </label>
          <div class="lookup-input-wrap">
            <input
              id="lookup-dest"
              type="text"
              role="combobox"
              aria-label="To station"
              aria-expanded={destOpen}
              aria-autocomplete="list"
              aria-controls="lookup-dest-list"
              autocomplete="off"
              placeholder="Destination (blank for station hub)"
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
                const exact = reachableDestStations.find(
                  (s) => s.name.toLowerCase() === val.trim().toLowerCase(),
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
                }}
                class="lookup-clear-btn"
              >
                ×
              </button>
            )}
          </div>

          {destOpen && (
            <div id="lookup-dest-list" role="listbox" class="lookup-popover">
              {originSlug && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!destSlug}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setDestSlug('');
                    setDestInput('');
                    setDestEditing(false);
                    setDestOpen(false);
                  }}
                  class="lookup-option-all"
                >
                  <span>
                    View all departures from {originStation?.name ?? originSlug}{' '}
                    →
                  </span>
                </button>
              )}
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
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectDest(st);
                        }}
                        onMouseEnter={() => setDestActiveIdx(idx)}
                        class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                      >
                        <div class="island-min0">
                          <div class="lookup-option-name">{st.name}</div>
                          <div class="lookup-option-loc">{st.location}</div>
                        </div>
                        {agency && (
                          <span class="lookup-option-agency">{agency}</span>
                        )}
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

        {isCompact && (
          <button
            type="submit"
            disabled={!originSlug && !originInput.trim()}
            class="lookup-go-btn"
          >
            Go
          </button>
        )}
      </div>

      {!isCompact && (
        <div class="lookup-hero-foot">
          <div class="lookup-hero-meta">
            Search {allStations.length.toLocaleString()} stations across NYC,
            Chicago, the Bay Area &amp; Amtrak
            {originSlug && !destInput.trim()
              ? ' · Showing station hub departures'
              : ''}
          </div>
          <div class="lookup-hero-actions">
            {originSlug && (
              <a href={`/station/${originSlug}`} class="lookup-board-link">
                Station board
              </a>
            )}
            <button
              type="submit"
              disabled={!originSlug && !originInput.trim()}
              class="lookup-submit-btn"
            >
              {destInput.trim() ? 'Check Wait Grade' : 'Open Station Board'}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
