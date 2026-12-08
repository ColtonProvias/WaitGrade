import { useEffect, useMemo, useRef, useState } from "preact/hooks";

export interface LookupStationOption {
  readonly slug: string;
  readonly name: string;
  readonly location: string;
  readonly feeds?: readonly string[];
  readonly services?: readonly string[];
  readonly isFeatured?: boolean;
}

export interface LookupTripPair {
  readonly originSlug: string;
  readonly destSlug: string;
}

export interface TripLookupProps {
  readonly stations: readonly LookupStationOption[];
  readonly trips: readonly LookupTripPair[];
  readonly initialOrigin?: string;
  readonly initialDest?: string;
  readonly variant?: "hero" | "compact";
}

interface IndexPayload {
  readonly stations?: readonly LookupStationOption[];
  readonly featuredTrips?: readonly LookupTripPair[];
}

const FEED_LABELS: Readonly<Record<string, string>> = {
  "mta-subway": "NYC Subway",
  lirr: "LIRR",
  mnr: "Metro-North",
  "njt-rail": "NJ Transit",
  path: "PATH",
  cta: "CTA 'L'",
  metra: "Metra",
  bart: "BART",
  caltrain: "Caltrain",
  vta: "VTA Rail",
  muni: "Muni Metro",
  smart: "SMART",
  amtrak: "Amtrak",
  shinkansen: "Shinkansen",
};

const MAX_SUGGESTIONS = 28;

let cachedIndexPromise: Promise<IndexPayload | null> | null = null;

function loadClientIndex(): Promise<IndexPayload | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!cachedIndexPromise) {
    cachedIndexPromise = fetch("/data/v1/index.json")
      .then((res) => (res.ok ? (res.json() as Promise<IndexPayload>) : null))
      .catch(() => null);
  }
  return cachedIndexPromise;
}

function formatAgencyLabel(station: LookupStationOption): string {
  if (station.services && station.services.length > 0) {
    return station.services.slice(0, 3).join(" · ");
  }
  if (station.feeds && station.feeds.length > 0) {
    return station.feeds.map((f) => FEED_LABELS[f] ?? f.toUpperCase()).join(" · ");
  }
  return "";
}

function scoreMatch(station: LookupStationOption, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return station.isFeatured ? 10 : 1;

  const name = station.name.toLowerCase();
  const slug = station.slug.toLowerCase();
  const location = station.location.toLowerCase();
  const agencies = formatAgencyLabel(station).toLowerCase();

  if (name === q || slug === q) return 1000;
  if (name.startsWith(q)) return 600 + (station.isFeatured ? 20 : 0);
  const words = name.split(/[\s\-–/()]+/);
  if (words.some((w) => w.startsWith(q))) return 400 + (station.isFeatured ? 20 : 0);
  if (name.includes(q)) return 250 + (station.isFeatured ? 15 : 0);
  if (location.includes(q)) return 150 + (station.isFeatured ? 10 : 0);
  if (agencies.includes(q) || slug.includes(q)) return 100;
  return 0;
}

export function TripLookup({
  stations,
  trips,
  initialOrigin = "",
  initialDest = "",
  variant = "hero",
}: TripLookupProps) {
  const isCompact = variant === "compact";

  const [allStations, setAllStations] = useState<readonly LookupStationOption[]>(stations);
  const [allTrips, setAllTrips] = useState<readonly LookupTripPair[]>(trips);

  useEffect(() => {
    let active = true;
    loadClientIndex().then((payload) => {
      if (!active || !payload) return;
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
    for (const s of allStations) map.set(s.slug, s);
    return map;
  }, [allStations]);

  const initialOriginStation = stationBySlug.get(initialOrigin);
  const initialDestStation = stationBySlug.get(initialDest);

  const [originSlug, setOriginSlug] = useState<string>(initialOrigin);
  const [originInput, setOriginInput] = useState<string>(initialOriginStation?.name ?? "");
  const [originEditing, setOriginEditing] = useState<boolean>(false);
  const [originOpen, setOriginOpen] = useState<boolean>(false);
  const [originActiveIdx, setOriginActiveIdx] = useState<number>(0);

  const [destSlug, setDestSlug] = useState<string>(initialDest);
  const [destInput, setDestInput] = useState<string>(initialDestStation?.name ?? "");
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
  }, [stationBySlug, originSlug, destSlug, originEditing, destEditing, originInput, destInput]);

  // Close popovers on outside click
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (originWrapRef.current && target && !originWrapRef.current.contains(target)) {
        setOriginOpen(false);
        setOriginEditing(false);
      }
      if (destWrapRef.current && target && !destWrapRef.current.contains(target)) {
        setDestOpen(false);
        setDestEditing(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  const originStation = stationBySlug.get(originSlug);

  // Determine reachable destinations from currently selected origin
  const reachableDestStations = useMemo(() => {
    const candidates = allStations.filter((s) => s.slug !== originSlug);
    if (!originSlug) return candidates;

    const featuredDestSlugs = new Set<string>();
    for (const pair of allTrips) {
      if (pair.originSlug === originSlug) featuredDestSlugs.add(pair.destSlug);
    }

    const originFeeds = new Set(originStation?.feeds ?? []);
    if (originFeeds.size === 0 && featuredDestSlugs.size === 0) {
      return candidates;
    }

    const reachable = candidates.filter((s) => {
      if (featuredDestSlugs.has(s.slug)) return true;
      return Boolean(s.feeds?.some((f) => originFeeds.has(f)));
    });

    return reachable.length > 0 ? reachable : candidates;
  }, [allStations, allTrips, originSlug, originStation]);

  const originSuggestions = useMemo(() => {
    const q = originEditing ? originInput.trim() : "";
    const scored = allStations
      .map((s) => ({ station: s, score: scoreMatch(s, q) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.station.name.localeCompare(b.station.name));
    return {
      total: scored.length,
      items: scored.slice(0, MAX_SUGGESTIONS).map((item) => item.station),
    };
  }, [allStations, originInput, originEditing]);

  const destSuggestions = useMemo(() => {
    const featuredForOrigin = new Set(
      allTrips.filter((t) => t.originSlug === originSlug).map((t) => t.destSlug),
    );
    const q = destEditing ? destInput.trim() : "";
    const scored = reachableDestStations
      .map((s) => {
        let score = scoreMatch(s, q);
        if (score > 0 && featuredForOrigin.has(s.slug)) score += 25;
        return { station: s, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.station.name.localeCompare(b.station.name));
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
        setDestSlug("");
        setDestInput("");
      } else {
        const currentDest = stationBySlug.get(destSlug);
        const origFeeds = new Set(station.feeds ?? []);
        const sharesFeed = Boolean(currentDest?.feeds?.some((f) => origFeeds.has(f)));
        const isFeaturedPair = allTrips.some(
          (t) => t.originSlug === station.slug && t.destSlug === destSlug,
        );
        if (origFeeds.size > 0 && !sharesFeed && !isFeaturedPair) {
          setDestSlug("");
          setDestInput("");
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
    if (!originSlug && !destSlug) return;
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
    if (slug && stationBySlug.has(slug)) {
      const selected = stationBySlug.get(slug)!;
      if (rawInput.trim() === "" || rawInput.trim().toLowerCase() === selected.name.toLowerCase()) {
        return slug;
      }
    }
    const q = rawInput.trim().toLowerCase();
    if (!q) return "";
    const exact = pool.find(
      (s) => s.slug.toLowerCase() === q || s.name.toLowerCase() === q,
    );
    if (exact) return exact.slug;
    const ranked = pool
      .map((s) => ({ s, score: scoreMatch(s, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name));
    return ranked[0]?.s.slug ?? slug;
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    const resolvedOrigin = resolveSlugFromInput(originSlug, originInput, allStations);
    if (!resolvedOrigin) return;

    const trimmedDest = destInput.trim();
    if (!trimmedDest) {
      window.location.href = `/station/${resolvedOrigin}`;
      return;
    }

    const resolvedDest = resolveSlugFromInput(destSlug, trimmedDest, reachableDestStations);
    if (resolvedDest && resolvedDest !== resolvedOrigin) {
      window.location.href = `/trip/${resolvedOrigin}/${resolvedDest}`;
    } else {
      window.location.href = `/station/${resolvedOrigin}`;
    }
  };

  const handleOriginKeyDown = (e: KeyboardEvent) => {
    const items = originSuggestions.items;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOriginOpen(true);
      setOriginActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOriginActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && originOpen && items.length > 0) {
      e.preventDefault();
      selectOrigin(items[Math.min(originActiveIdx, items.length - 1)]);
    } else if (e.key === "Escape") {
      setOriginOpen(false);
    }
  };

  const handleDestKeyDown = (e: KeyboardEvent) => {
    const items = destSuggestions.items;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setDestOpen(true);
      setDestActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setDestActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && destOpen && items.length > 0 && destEditing) {
      e.preventDefault();
      selectDest(items[Math.min(destActiveIdx, items.length - 1)]);
    } else if (e.key === "Escape") {
      setDestOpen(false);
    }
  };

  const inputStyle = {
    width: "100%",
    boxSizing: "border-box",
    padding: isCompact ? "8px 28px 8px 10px" : "10px 30px 10px 12px",
    fontSize: isCompact ? "13.5px" : "14.5px",
    fontWeight: 600,
    color: "#0B0D10",
    background: "#F8FAFC",
    border: "1px solid #CBD5E1",
    borderRadius: "8px",
    outline: "none",
    fontFamily: "inherit",
  } as const;

  const popoverStyle = {
    position: "absolute",
    top: "calc(100% + 4px)",
    left: 0,
    right: 0,
    zIndex: 50,
    maxHeight: "280px",
    overflowY: "auto",
    background: "#FFFFFF",
    border: "1px solid #CBD5E1",
    borderRadius: "10px",
    boxShadow: "0 12px 28px rgba(15, 23, 42, 0.12)",
    padding: "4px",
  } as const;

  return (
    <form
      onSubmit={handleSubmit}
      class={isCompact ? "" : "web-card"}
      style={
        isCompact
          ? {
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-end",
              gap: "8px",
              background: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "10px",
              padding: "10px 12px",
            }
          : {
              padding: "16px 18px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }
      }
    >
      <div
        style={
          isCompact
            ? {
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-end",
                gap: "8px",
                width: "100%",
              }
            : {
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
                gap: "10px",
                alignItems: "end",
                width: "100%",
              }
        }
      >
        {/* Origin Combobox */}
        <div
          ref={originWrapRef}
          style={{
            position: "relative",
            minWidth: 0,
            flex: isCompact ? "1 1 120px" : undefined,
          }}
        >
          <label
            for="lookup-origin"
            style={{
              display: "block",
              fontSize: "11px",
              fontWeight: 800,
              letterSpacing: "0.4px",
              textTransform: "uppercase",
              color: "#64748B",
              marginBottom: "4px",
            }}
          >
            From
          </label>
          <div style={{ position: "relative" }}>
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
              style={inputStyle}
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
                  setOriginSlug("");
                  setOriginInput("");
                  setOriginEditing(true);
                  setOriginOpen(true);
                }}
                style={{
                  position: "absolute",
                  right: "6px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  color: "#64748B",
                  cursor: "pointer",
                  fontSize: "15px",
                  lineHeight: 1,
                  padding: "4px",
                }}
              >
                ×
              </button>
            )}
          </div>

          {originOpen && (
            <div id="lookup-origin-list" role="listbox" style={popoverStyle}>
              {originSuggestions.items.length === 0 ? (
                <div style={{ padding: "10px 12px", fontSize: "13px", color: "#64748B" }}>
                  No matching stations found.
                </div>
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
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                          width: "100%",
                          textAlign: "left",
                          padding: "8px 10px",
                          border: "none",
                          borderRadius: "7px",
                          cursor: "pointer",
                          background: isHighlighted ? "#EFF6FF" : isSelected ? "#F8FAFC" : "transparent",
                          color: "#0B0D10",
                          fontFamily: "inherit",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: "13.5px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {st.name}
                          </div>
                          <div style={{ fontSize: "11.5px", color: "#64748B", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {st.location}
                          </div>
                        </div>
                        {agency && (
                          <span
                            style={{
                              fontSize: "10.5px",
                              fontWeight: 700,
                              color: "#1E40AF",
                              background: "#DBEAFE",
                              padding: "2px 7px",
                              borderRadius: "999px",
                              flexShrink: 0,
                            }}
                          >
                            {agency}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {originSuggestions.total > originSuggestions.items.length && (
                    <div
                      style={{
                        padding: "6px 10px",
                        fontSize: "11px",
                        color: "#64748B",
                        borderTop: "1px solid #F1F5F9",
                      }}
                    >
                      Showing {originSuggestions.items.length} of {originSuggestions.total} stations — keep typing to narrow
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
          style={{
            height: isCompact ? "35px" : "40px",
            width: isCompact ? "34px" : "38px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#F1F5F9",
            color: "#334155",
            border: "1px solid #CBD5E1",
            borderRadius: "8px",
            cursor: "pointer",
            fontSize: "15px",
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          ⇄
        </button>

        {/* Destination Combobox */}
        <div
          ref={destWrapRef}
          style={{
            position: "relative",
            minWidth: 0,
            flex: isCompact ? "1 1 120px" : undefined,
          }}
        >
          <label
            for="lookup-dest"
            style={{
              display: "block",
              fontSize: "11px",
              fontWeight: 800,
              letterSpacing: "0.4px",
              textTransform: "uppercase",
              color: "#64748B",
              marginBottom: "4px",
            }}
          >
            To
          </label>
          <div style={{ position: "relative" }}>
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
              style={inputStyle}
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
                  setDestSlug("");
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
                  setDestSlug("");
                  setDestInput("");
                  setDestEditing(true);
                  setDestOpen(true);
                }}
                style={{
                  position: "absolute",
                  right: "6px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  color: "#64748B",
                  cursor: "pointer",
                  fontSize: "15px",
                  lineHeight: 1,
                  padding: "4px",
                }}
              >
                ×
              </button>
            )}
          </div>

          {destOpen && (
            <div id="lookup-dest-list" role="listbox" style={popoverStyle}>
              {originSlug && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!destSlug}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setDestSlug("");
                    setDestInput("");
                    setDestEditing(false);
                    setDestOpen(false);
                  }}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    width: "100%",
                    textAlign: "left",
                    padding: "7px 10px",
                    border: "none",
                    borderRadius: "7px",
                    borderBottom: "1px solid #F1F5F9",
                    cursor: "pointer",
                    background: "transparent",
                    color: "#2563EB",
                    fontSize: "12.5px",
                    fontWeight: 700,
                    fontFamily: "inherit",
                  }}
                >
                  <span>View all departures from {originStation?.name ?? originSlug} →</span>
                </button>
              )}
              {destSuggestions.items.length === 0 ? (
                <div style={{ padding: "10px 12px", fontSize: "13px", color: "#64748B" }}>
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
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                          width: "100%",
                          textAlign: "left",
                          padding: "8px 10px",
                          border: "none",
                          borderRadius: "7px",
                          cursor: "pointer",
                          background: isHighlighted ? "#EFF6FF" : isSelected ? "#F8FAFC" : "transparent",
                          color: "#0B0D10",
                          fontFamily: "inherit",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: "13.5px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {st.name}
                          </div>
                          <div style={{ fontSize: "11.5px", color: "#64748B", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {st.location}
                          </div>
                        </div>
                        {agency && (
                          <span
                            style={{
                              fontSize: "10.5px",
                              fontWeight: 700,
                              color: "#1E40AF",
                              background: "#DBEAFE",
                              padding: "2px 7px",
                              borderRadius: "999px",
                              flexShrink: 0,
                            }}
                          >
                            {agency}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {destSuggestions.total > destSuggestions.items.length && (
                    <div
                      style={{
                        padding: "6px 10px",
                        fontSize: "11px",
                        color: "#64748B",
                        borderTop: "1px solid #F1F5F9",
                      }}
                    >
                      Showing {destSuggestions.items.length} of {destSuggestions.total} reachable stops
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
            style={{
              height: "35px",
              padding: "0 14px",
              background: "#0B0D10",
              color: "#FFFFFF",
              border: "none",
              borderRadius: "8px",
              fontSize: "13px",
              fontWeight: 700,
              cursor: "pointer",
              fontFamily: "inherit",
              whiteSpace: "nowrap",
            }}
          >
            Go
          </button>
        )}
      </div>

      {!isCompact && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <div style={{ fontSize: "12.5px", color: "#64748B", fontWeight: 500 }}>
            Search {allStations.length.toLocaleString()} stations across NYC, Chicago, the Bay Area &amp; Amtrak
            {originSlug && !destInput.trim() ? " · Showing station hub departures" : ""}
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            {originSlug && (
              <a
                href={`/station/${originSlug}`}
                style={{
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "#475569",
                  textDecoration: "none",
                  padding: "8px 10px",
                }}
              >
                Station board
              </a>
            )}
            <button
              type="submit"
              disabled={!originSlug && !originInput.trim()}
              style={{
                padding: "10px 18px",
                background: "#0B0D10",
                color: "#FFFFFF",
                border: "none",
                borderRadius: "8px",
                fontSize: "14px",
                fontWeight: 700,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              {destInput.trim() ? "Check Wait Grade" : "Open Station Board"}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

export default TripLookup;
