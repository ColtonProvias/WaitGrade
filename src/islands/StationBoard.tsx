import { useEffect, useMemo, useState } from "preact/hooks";
import { displayGradeRank } from "../core/tiers.js";
import type {
  SiteIndex,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
} from "../core/types.js";
import { renderBadgeHtml } from "../design-system/badge.js";
import { isBulletShortName } from "../design-system/service-lines.js";
import { fmtDur, fmtKm } from "../design-system/tokens.js";

const AUTO_SHOW_ALL_THRESHOLD = 30;
const INITIAL_COLLAPSED_COUNT = 20;

type SortMode = "default" | "grade" | "duration" | "alpha";
type ViewMode = "lines" | "list";

export interface StationBoardProps {
  station: StationHubSnapshot;
  indexedStationSlugs: readonly string[];
  stationFeeds?: readonly string[];
}

let cachedIndexStations: SiteIndex["stations"] | null = null;
let pendingIndexLoad: Promise<SiteIndex["stations"]> | null = null;

function loadNetworkStationsOnce(): Promise<SiteIndex["stations"]> {
  if (cachedIndexStations) return Promise.resolve(cachedIndexStations);
  if (!pendingIndexLoad) {
    pendingIndexLoad = fetch("/data/v1/index.json")
      .then((res) => (res.ok ? (res.json() as Promise<SiteIndex>) : null))
      .then((payload) => {
        const list = payload?.stations ?? [];
        if (list.length > 0) cachedIndexStations = list;
        return list;
      })
      .catch(() => []);
  }
  return pendingIndexLoad;
}

export default function StationBoard({
  station,
  indexedStationSlugs,
  stationFeeds,
}: StationBoardProps) {
  const allServiceLines = station.serviceLines ?? [];
  const hasServiceLines = allServiceLines.length > 0;

  const [search, setSearch] = useState("");
  const [activeService, setActiveService] = useState("ALL");
  const [viewMode, setViewMode] = useState<ViewMode>(hasServiceLines ? "lines" : "list");
  const [activeLineId, setActiveLineId] = useState<string>("ALL");
  const [openLines, setOpenLines] = useState<Record<string, boolean>>(() => {
    if (allServiceLines.length === 0) return {};
    if (allServiceLines.length <= 2) {
      return Object.fromEntries(allServiceLines.map((l) => [l.id, true]));
    }
    return { [allServiceLines[0].id]: true };
  });
  const [sortBy, setSortBy] = useState<SortMode>("default");
  const [expanded, setExpanded] = useState(false);
  const [allStations, setAllStations] = useState<SiteIndex["stations"]>(cachedIndexStations ?? []);
  const [loadingNetwork, setLoadingNetwork] = useState(false);

  const indexedSet = useMemo(() => new Set(indexedStationSlugs), [indexedStationSlugs]);
  const q = search.trim().toLowerCase();

  useEffect(() => {
    if (typeof window === "undefined" || q.length < 2 || allStations.length > 0) return;
    let active = true;
    setLoadingNetwork(true);
    loadNetworkStationsOnce().then((list) => {
      if (active) {
        if (list.length > 0) setAllStations(list);
        setLoadingNetwork(false);
      }
    });
    return () => {
      active = false;
    };
  }, [q, allStations.length]);

  const destByKey = useMemo(() => {
    const map = new Map<string, StationDestinationRow>();
    for (const row of station.destinations) {
      map.set(`${row.operatorSlug.toLowerCase()}::${row.destSlug}`, row);
    }
    return map;
  }, [station.destinations]);

  const countsByService = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of station.destinations) {
      const key = row.operatorSlug.toLowerCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [station.destinations]);

  const filtered = useMemo(() => {
    return station.destinations.filter((row) => {
      if (activeService !== "ALL") {
        if (row.operatorSlug.toLowerCase() !== activeService.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        row.destName.toLowerCase().includes(q) ||
        row.operator.toLowerCase().includes(q) ||
        (row.routeLabel ?? "").toLowerCase().includes(q)
      );
    });
  }, [station.destinations, activeService, q]);

  const sorted = useMemo(() => {
    if (sortBy === "default") return filtered;
    const copy = [...filtered];
    if (sortBy === "grade") {
      copy.sort(
        (a, b) =>
          displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
          displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
          (a.wdHEff ?? Number.POSITIVE_INFINITY) - (b.wdHEff ?? Number.POSITIVE_INFINITY) ||
          (a.durMin ?? 9999) - (b.durMin ?? 9999),
      );
    } else if (sortBy === "duration") {
      copy.sort(
        (a, b) =>
          (a.durMin ?? 9999) - (b.durMin ?? 9999) ||
          a.distanceKm - b.distanceKm ||
          a.destName.localeCompare(b.destName),
      );
    } else if (sortBy === "alpha") {
      copy.sort((a, b) => a.destName.localeCompare(b.destName));
    }
    return copy;
  }, [filtered, sortBy]);

  const showAll = expanded || q.length > 0 || sorted.length <= AUTO_SHOW_ALL_THRESHOLD;
  const visibleRows = showAll ? sorted : sorted.slice(0, INITIAL_COLLAPSED_COUNT);
  const hiddenCount = sorted.length - visibleRows.length;

  interface ResolvedBranch {
    directionLabel: string;
    rows: StationDestinationRow[];
  }

  interface ResolvedServiceLine {
    line: StationServiceLine;
    branches: ResolvedBranch[];
    uniqueStopCount: number;
    bestRow: StationDestinationRow | null;
  }

  const operatorFilteredLines = useMemo(() => {
    return allServiceLines.filter(
      (l) => activeService === "ALL" || l.operatorSlug.toLowerCase() === activeService.toLowerCase(),
    );
  }, [allServiceLines, activeService]);

  const searchedLines: ResolvedServiceLine[] = useMemo(() => {
    const out: ResolvedServiceLine[] = [];
    for (const line of operatorFilteredLines) {
      const opKey = line.operatorSlug.toLowerCase();
      const lineMetaMatch =
        !!q &&
        (line.shortName.toLowerCase().includes(q) ||
          (line.longName ?? "").toLowerCase().includes(q) ||
          line.operator.toLowerCase().includes(q));

      const branches: ResolvedBranch[] = [];
      const uniqueSlugs = new Set<string>();
      const allRowsInLine: StationDestinationRow[] = [];

      for (const br of line.branches) {
        const allBrRows: StationDestinationRow[] = [];
        const matchedBrRows: StationDestinationRow[] = [];
        const branchMetaMatch = !!q && br.directionLabel.toLowerCase().includes(q);

        for (const slug of br.destSlugs) {
          const row = destByKey.get(`${opKey}::${slug}`);
          if (!row) continue;
          allBrRows.push(row);
          if (
            !q ||
            lineMetaMatch ||
            branchMetaMatch ||
            row.destName.toLowerCase().includes(q) ||
            row.operator.toLowerCase().includes(q) ||
            (row.routeLabel ?? "").toLowerCase().includes(q)
          ) {
            matchedBrRows.push(row);
          }
        }

        const chosen = matchedBrRows.length > 0 ? matchedBrRows : [];
        if (chosen.length > 0) {
          branches.push({ directionLabel: br.directionLabel, rows: chosen });
          for (const r of chosen) {
            uniqueSlugs.add(r.destSlug);
            allRowsInLine.push(r);
          }
        }
      }

      if (branches.length === 0) continue;

      const operating = allRowsInLine.filter((r) => r.wdGrade !== "—");
      const bestPool = operating.length > 0 ? operating : allRowsInLine;
      const bestRow =
        [...bestPool].sort(
          (a, b) =>
            displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
            displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
            (a.wdHEff ?? Number.POSITIVE_INFINITY) - (b.wdHEff ?? Number.POSITIVE_INFINITY),
        )[0] ?? null;

      out.push({
        line,
        branches,
        uniqueStopCount: uniqueSlugs.size,
        bestRow,
      });
    }
    return out;
  }, [operatorFilteredLines, destByKey, q]);

  const visibleLines = useMemo(() => {
    if (activeLineId === "ALL") return searchedLines;
    const picked = searchedLines.filter((item) => item.line.id === activeLineId);
    return picked.length > 0 ? picked : searchedLines;
  }, [searchedLines, activeLineId]);

  const totalUniqueStopsInLines = useMemo(() => {
    const s = new Set<string>();
    for (const item of visibleLines) {
      for (const b of item.branches) {
        for (const r of b.rows) s.add(`${r.operatorSlug}:${r.destSlug}`);
      }
    }
    return s.size;
  }, [visibleLines]);

  const feedSet = useMemo(() => {
    const raw =
      stationFeeds && stationFeeds.length > 0
        ? stationFeeds
        : station.services.map((s) => s.slug);
    return new Set(raw.map((f) => f.toLowerCase()));
  }, [stationFeeds, station.services]);

  const otherMatches = useMemo(() => {
    if (q.length < 2 || allStations.length === 0) return [];
    const shownSlugs = new Set(filtered.map((f) => f.destSlug));
    return allStations
      .filter((st) => {
        if (st.slug === station.slug || shownSlugs.has(st.slug)) return false;
        const stFeeds = st.feeds ?? [];
        if (stFeeds.length > 0 && !stFeeds.some((f) => feedSet.has(f.toLowerCase()))) {
          return false;
        }
        if (activeService !== "ALL" && !stFeeds.some((f) => f.toLowerCase() === activeService.toLowerCase())) {
          return false;
        }
        return (
          st.name.toLowerCase().includes(q) ||
          st.location.toLowerCase().includes(q) ||
          st.services.some((sv) => sv.toLowerCase().includes(q))
        );
      })
      .slice(0, 8);
  }, [q, allStations, filtered, station.slug, feedSet, activeService]);

  const waitWord = (g: string) => {
    if (g === "—") return "0 trains";
    const clean = g.replace("★", "");
    if (clean === "A") return "Just show up";
    if (clean === "B") return "Short wait";
    if (clean === "C") return "Dependable";
    if (clean === "D") return "Check times";
    return "Plan ahead";
  };

  const formatWaitShort = (row: StationDestinationRow) => {
    if (row.wdGrade === "—") {
      return row.weHEff !== null ? `Wknd ~${Math.round(row.weHEff)}m` : "Wknd only";
    }
    if (row.weGrade === "—") {
      return row.wdHEff !== null ? `WD ~${Math.round(row.wdHEff)}m` : "WD only";
    }
    return row.wdHEff !== null ? `~${Math.round(row.wdHEff)}m` : "—";
  };

  const renderLineBadge = (line: StationServiceLine, small = false) => {
    const bullet = isBulletShortName(line.shortName);
    const style: Record<string, string> = {
      background: line.color,
      color: line.textColor ?? "#FFFFFF",
    };
    if (small && bullet) {
      style.width = "22px";
      style.height = "22px";
      style.fontSize = "11.5px";
    } else if (small && !bullet) {
      style.padding = "2px 7px";
      style.fontSize = "11px";
    }
    return (
      <span class={bullet ? "line-bullet" : "line-pill"} style={style}>
        {line.shortName}
      </span>
    );
  };

  const allVisibleExpanded =
    visibleLines.length > 0 && visibleLines.every((item) => Boolean(openLines[item.line.id]));

  const toggleAllVisibleLines = () => {
    const nextOpen = !allVisibleExpanded;
    const nextState: Record<string, boolean> = { ...openLines };
    for (const item of visibleLines) {
      nextState[item.line.id] = nextOpen;
    }
    setOpenLines(nextState);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {/* Filter, View Mode & Sort Controls */}
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" }}>
          <input
            type="search"
            aria-label={`Filter destinations from ${station.name}`}
            placeholder="Filter destinations, lines, or search any reachable station..."
            value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
            style={{
              flex: "1 1 200px",
              minWidth: 0,
              background: "#FFFFFF",
              border: "1px solid #CBD5E1",
              borderRadius: "8px",
              padding: "8px 12px",
              fontSize: "13px",
              outline: "none",
            }}
          />

          {hasServiceLines && (
            <div
              role="group"
              aria-label="Destination view mode"
              style={{
                display: "inline-flex",
                background: "#FFFFFF",
                border: "1px solid #CBD5E1",
                borderRadius: "8px",
                padding: "2px",
                flexShrink: 0,
              }}
            >
              {(
                [
                  { id: "lines" as const, label: "By line" },
                  { id: "list" as const, label: "All stops" },
                ] as const
              ).map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setViewMode(tab.id)}
                    style={{
                      padding: "6px 11px",
                      borderRadius: "6px",
                      border: "none",
                      fontSize: "12.5px",
                      fontWeight: active ? 700 : 500,
                      background: active ? "#0B0D10" : "transparent",
                      color: active ? "#FFFFFF" : "#475569",
                      cursor: "pointer",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === "list" && (
            <select
              aria-label="Sort destinations"
              value={sortBy}
              onChange={(e) => setSortBy((e.target as HTMLSelectElement).value as SortMode)}
              style={{
                background: "#FFFFFF",
                border: "1px solid #CBD5E1",
                borderRadius: "8px",
                padding: "8px 10px",
                fontSize: "12.5px",
                fontWeight: 600,
                color: "#334155",
                cursor: "pointer",
              }}
            >
              <option value="default">Sort: Key hubs</option>
              <option value="grade">Sort: Best grade</option>
              <option value="duration">Sort: Shortest ride</option>
              <option value="alpha">Sort: A–Z</option>
            </select>
          )}
        </div>

        {/* Multi-operator filter pills */}
        {station.services.length > 1 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
            <button
              type="button"
              onClick={() => {
                setActiveService("ALL");
                setActiveLineId("ALL");
              }}
              style={{
                padding: "6px 12px",
                borderRadius: "999px",
                fontSize: "12px",
                fontWeight: activeService === "ALL" ? 700 : 500,
                background: activeService === "ALL" ? "#0B0D10" : "#FFFFFF",
                color: activeService === "ALL" ? "#FFFFFF" : "#334155",
                border: activeService === "ALL" ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                cursor: "pointer",
              }}
            >
              All services ({station.destinations.length})
            </button>
            {station.services.map((svc) => {
              const active = activeService === svc.slug;
              const count = countsByService.get(svc.slug.toLowerCase()) ?? 0;
              return (
                <button
                  key={svc.slug}
                  type="button"
                  onClick={() => {
                    setActiveService(svc.slug);
                    setActiveLineId("ALL");
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: active ? 700 : 500,
                    background: active ? "#0B0D10" : "#FFFFFF",
                    color: active ? "#FFFFFF" : "#334155",
                    border: active ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                    cursor: "pointer",
                  }}
                >
                  {svc.name} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Quick Line Switcher Strip */}
        {viewMode === "lines" && operatorFilteredLines.length >= 2 && (
          <div
            role="group"
            aria-label="Filter by transit line"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <button
              type="button"
              aria-pressed={activeLineId === "ALL"}
              onClick={() => setActiveLineId("ALL")}
              style={{
                padding: "4px 10px",
                borderRadius: "999px",
                fontSize: "11.5px",
                fontWeight: activeLineId === "ALL" ? 700 : 600,
                background: activeLineId === "ALL" ? "#0B0D10" : "#FFFFFF",
                color: activeLineId === "ALL" ? "#FFFFFF" : "#334155",
                border: activeLineId === "ALL" ? "1.5px solid #0B0D10" : "1px solid #CBD5E1",
                cursor: "pointer",
              }}
            >
              All lines ({operatorFilteredLines.length})
            </button>
            {operatorFilteredLines.map((line) => {
              const selected = activeLineId === line.id;
              return (
                <button
                  key={line.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${line.shortName}${line.longName ? ` ${line.longName}` : ""}`}
                  onClick={() => {
                    if (selected) {
                      setActiveLineId("ALL");
                    } else {
                      setActiveLineId(line.id);
                      setOpenLines((prev) => ({ ...prev, [line.id]: true }));
                    }
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "2px",
                    borderRadius: isBulletShortName(line.shortName) ? "999px" : "8px",
                    background: "transparent",
                    border: selected ? "2px solid #0B0D10" : "2px solid transparent",
                    boxShadow: selected ? "0 0 0 1px rgba(11,13,16,0.12)" : "none",
                    cursor: "pointer",
                  }}
                >
                  {renderLineBadge(line, true)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ==================== VIEW 1: BY SERVICE / LINE ==================== */}
      {viewMode === "lines" && (
        <>
          {visibleLines.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "8px",
                fontSize: "12px",
                color: "#64748B",
                padding: "0 2px",
              }}
            >
              <span>
                {visibleLines.length} {visibleLines.length === 1 ? "service" : "services"} ·{" "}
                {totalUniqueStopsInLines} reachable{" "}
                {totalUniqueStopsInLines === 1 ? "destination" : "destinations"}
              </span>
              {visibleLines.length > 1 && activeLineId === "ALL" && q.length === 0 && (
                <button
                  type="button"
                  onClick={toggleAllVisibleLines}
                  style={{
                    background: "transparent",
                    border: "none",
                    padding: 0,
                    fontSize: "12px",
                    fontWeight: 600,
                    color: "#005EA5",
                    cursor: "pointer",
                  }}
                >
                  {allVisibleExpanded ? "Collapse all" : "Expand all"}
                </button>
              )}
            </div>
          )}

          {visibleLines.length === 0 ? (
            <div class="web-card" style={{ padding: "20px 24px", textAlign: "center", fontSize: "13.5px", color: "#64748B" }}>
              {loadingNetwork
                ? "Searching network stations..."
                : otherMatches.length > 0
                  ? `No direct line destination matches "${search.trim()}" — select a reachable station below.`
                  : "No matching destinations found."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {visibleLines.map(({ line, branches, uniqueStopCount, bestRow }) => {
                const isOpen =
                  Boolean(openLines[line.id]) ||
                  activeLineId === line.id ||
                  q.length > 0 ||
                  visibleLines.length <= 2;
                const canCollapse = activeLineId === "ALL" && q.length === 0 && visibleLines.length > 2;
                const bullet = isBulletShortName(line.shortName);
                const heading = bullet
                  ? line.longName || `${line.operator} ${line.shortName}`
                  : line.longName && line.longName !== line.shortName
                    ? `${line.shortName} · ${line.longName}`
                    : line.shortName;
                const dirSummary = branches
                  .map((b) => b.directionLabel)
                  .slice(0, 2)
                  .join(" ↔ ");

                return (
                  <section key={line.id} class="web-card" style={{ overflow: "hidden" }}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => {
                        if (!canCollapse) return;
                        setOpenLines((prev) => ({ ...prev, [line.id]: !prev[line.id] }));
                      }}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                        padding: "13px 16px",
                        background: "#FFFFFF",
                        border: "none",
                        textAlign: "left",
                        cursor: canCollapse ? "pointer" : "default",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "11px", minWidth: 0, flex: "1 1 auto" }}>
                        {renderLineBadge(line)}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: "14.5px",
                              fontWeight: 800,
                              color: "#0B0D10",
                              lineHeight: 1.25,
                            }}
                          >
                            {heading}
                          </div>
                          <div
                            style={{
                              fontSize: "12px",
                              color: "#64748B",
                              marginTop: "2px",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {uniqueStopCount} {uniqueStopCount === 1 ? "stop" : "stops"}
                            {dirSummary ? ` · ${dirSummary}` : ""}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
                        {bestRow && (
                          <div
                            dangerouslySetInnerHTML={{
                              __html: renderBadgeHtml({
                                wd: bestRow.wdGrade,
                                we: bestRow.weGrade,
                                size: "compact",
                                lockup: "none",
                                condense:
                                  bestRow.wdGrade === bestRow.weGrade && bestRow.wdGrade !== "—",
                                width: "fixed",
                              }),
                            }}
                          />
                        )}
                        {canCollapse && (
                          <span
                            class="mono"
                            aria-hidden="true"
                            style={{
                              fontSize: "12px",
                              fontWeight: 700,
                              color: "#64748B",
                              width: "14px",
                              textAlign: "center",
                            }}
                          >
                            {isOpen ? "▾" : "▸"}
                          </span>
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div style={{ borderTop: "1px solid #E2E8F0" }}>
                        {branches.map((branch) => (
                          <div key={`${line.id}__${branch.directionLabel}`}>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "10px",
                                padding: "7px 16px",
                                background: "#F8FAFC",
                                borderTop: "1px solid #E2E8F0",
                                fontSize: "11px",
                                fontWeight: 700,
                                letterSpacing: "0.35px",
                                color: "#475569",
                              }}
                            >
                              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                → Toward {branch.directionLabel} · {branch.rows.length}{" "}
                                {branch.rows.length === 1 ? "stop" : "stops"}
                              </span>
                              <div class="line-col-desktop" style={{ fontSize: "10px", color: "#64748B" }}>
                                <span class="mono" style={{ minWidth: "52px", textAlign: "right" }}>
                                  RIDE
                                </span>
                                <span class="mono" style={{ minWidth: "68px", textAlign: "right" }}>
                                  TYP. WAIT
                                </span>
                                <span class="mono" style={{ width: "96px", textAlign: "right" }}>
                                  WAITGRADE
                                </span>
                              </div>
                            </div>

                            {branch.rows.map((row, rIdx) => {
                              const tripKey = `${station.slug}/${row.destSlug}`;
                              const hasTripPage =
                                indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
                              const condenses = row.wdGrade === row.weGrade && row.wdGrade !== "—";
                              const rideShort = row.durMin !== null ? `~${fmtDur(row.durMin)}` : "—";
                              const waitShort = formatWaitShort(row);
                              const railClass =
                                branch.rows.length === 1
                                  ? "line-rail is-only"
                                  : rIdx === 0
                                    ? "line-rail is-first"
                                    : rIdx === branch.rows.length - 1
                                      ? "line-rail is-last"
                                      : "line-rail";

                              const inner = (
                                <div class="line-table-row">
                                  <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1 }}>
                                    <span
                                      class={railClass}
                                      style={{ "--line-color": line.color } as Record<string, string>}
                                    >
                                      <span class="line-rail-dot" />
                                    </span>
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                        <span style={{ fontSize: "14px", fontWeight: 700, color: "#0B0D10" }}>
                                          {row.destName}
                                        </span>
                                        {hasTripPage && (
                                          <span style={{ fontSize: "11.5px", color: "#005EA5", fontWeight: 600 }}>
                                            →
                                          </span>
                                        )}
                                        {row.directWdGrade && row.directWdGrade !== row.wdGrade && (
                                          <span
                                            class="mono"
                                            style={{
                                              fontSize: "10px",
                                              fontWeight: 700,
                                              color: "#1E40AF",
                                              background: "#EFF6FF",
                                              padding: "1px 5px",
                                              borderRadius: "4px",
                                            }}
                                          >
                                            XFER (Direct {row.directWdGrade})
                                          </span>
                                        )}
                                      </div>
                                      <div style={{ fontSize: "11.5px", color: "#64748B", marginTop: "1px" }}>
                                        {row.tier} · {fmtKm(row.distanceKm)}
                                        <span class="line-meta-mobile">
                                          {" "}
                                          · {rideShort} · {waitShort}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  <div style={{ display: "flex", alignItems: "center", gap: "14px", flexShrink: 0 }}>
                                    <div class="line-col-desktop">
                                      <span
                                        class="mono"
                                        style={{ minWidth: "52px", textAlign: "right", fontSize: "12px", color: "#475569" }}
                                      >
                                        {rideShort}
                                      </span>
                                      <span
                                        class="mono"
                                        style={{
                                          minWidth: "68px",
                                          textAlign: "right",
                                          fontSize: "12px",
                                          fontWeight: 600,
                                          color: "#334155",
                                        }}
                                      >
                                        {waitShort}
                                      </span>
                                    </div>
                                    <div
                                      style={{ flexShrink: 0 }}
                                      dangerouslySetInnerHTML={{
                                        __html: renderBadgeHtml({
                                          wd: row.wdGrade,
                                          we: row.weGrade,
                                          size: "compact",
                                          lockup: "none",
                                          condense: condenses,
                                          width: "fixed",
                                        }),
                                      }}
                                    />
                                  </div>
                                </div>
                              );

                              return hasTripPage ? (
                                <a
                                  key={`${line.id}__${branch.directionLabel}__${row.destSlug}`}
                                  href={`/trip/${tripKey}`}
                                  style={{ display: "block" }}
                                >
                                  {inner}
                                </a>
                              ) : (
                                <div key={`${line.id}__${branch.directionLabel}__${row.destSlug}`}>
                                  {inner}
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ==================== VIEW 2: ALL STOPS FLAT LIST ==================== */}
      {viewMode === "list" && (
        <>
          {sorted.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "8px",
                fontSize: "12px",
                color: "#64748B",
                padding: "0 2px",
              }}
            >
              <span>
                {showAll
                  ? `Showing all ${sorted.length} reachable destinations`
                  : `Showing top ${visibleRows.length} of ${sorted.length} reachable destinations`}
              </span>
              {expanded && sorted.length > AUTO_SHOW_ALL_THRESHOLD && q.length === 0 && (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  style={{
                    background: "transparent",
                    border: "none",
                    padding: 0,
                    fontSize: "12px",
                    fontWeight: 600,
                    color: "#005EA5",
                    cursor: "pointer",
                  }}
                >
                  Show top {INITIAL_COLLAPSED_COUNT}
                </button>
              )}
            </div>
          )}

          <div class="web-card" style={{ overflow: "hidden" }}>
            {visibleRows.length === 0 ? (
              <div style={{ padding: "20px 24px", textAlign: "center", fontSize: "13.5px", color: "#64748B" }}>
                {loadingNetwork
                  ? "Searching network stations..."
                  : otherMatches.length > 0
                    ? `No direct destination matches "${search.trim()}" — select a reachable station below.`
                    : "No matching destinations found."}
              </div>
            ) : (
              visibleRows.map((row, idx) => {
                const tripKey = `${station.slug}/${row.destSlug}`;
                const hasTripPage = indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
                const condenses = row.wdGrade === row.weGrade && row.wdGrade !== "—";
                const wdStr = row.wdHEff === null ? "0 weekday trains" : `~${Math.round(row.wdHEff)}m typ. weekday wait`;
                const metaLine = `${row.operator} · ${row.tier} · ${fmtKm(row.distanceKm)} · ${row.durMin ? `~${fmtDur(row.durMin)} ride · ` : ""}${row.wdGrade === "—" ? `Weekends only (~${Math.round(row.weHEff ?? 0)}m wait)` : row.weGrade === "—" ? "Weekdays only (0 weekend trains)" : `${wdStr} · ${waitWord(row.wdGrade)}`}`;

                const content = (
                  <div
                    style={{
                      padding: "15px 20px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "16px",
                      borderTop: idx > 0 ? "1px solid #F1F5F9" : "none",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "15.5px", fontWeight: 700, color: "#0B0D10" }}>
                          {row.destName}
                        </span>
                        {hasTripPage && (
                          <span style={{ fontSize: "12px", color: "#005EA5", fontWeight: 600 }}>→</span>
                        )}
                        {row.directWdGrade && row.directWdGrade !== row.wdGrade && (
                          <span
                            class="mono"
                            style={{
                              fontSize: "10.5px",
                              fontWeight: 700,
                              color: "#1E40AF",
                              background: "#EFF6FF",
                              padding: "1px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            TIMED XFER (Direct {row.directWdGrade})
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "12.5px", color: "#64748B", marginTop: "3px" }}>
                        {metaLine}
                      </div>
                    </div>
                    <div
                      style={{ flexShrink: 0 }}
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: row.wdGrade,
                          we: row.weGrade,
                          size: "compact",
                          lockup: "none",
                          condense: condenses,
                          width: "fixed",
                        }),
                      }}
                    />
                  </div>
                );

                return hasTripPage ? (
                  <a key={`${row.destSlug}-${row.operatorSlug}`} href={`/trip/${tripKey}`} style={{ display: "block" }}>
                    {content}
                  </a>
                ) : (
                  <div key={`${row.destSlug}-${row.operatorSlug}`}>{content}</div>
                );
              })
            )}

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(true)}
                style={{
                  width: "100%",
                  padding: "13px 20px",
                  background: "#F8FAFC",
                  border: "none",
                  borderTop: "1px solid #E2E8F0",
                  fontSize: "13px",
                  fontWeight: 700,
                  color: "#005EA5",
                  cursor: "pointer",
                  textAlign: "center",
                }}
              >
                Show all {sorted.length} reachable destinations (+{hiddenCount} more)
              </button>
            )}
          </div>
        </>
      )}

      {/* On-demand network destination lookup when searching */}
      {otherMatches.length > 0 && (
        <div class="web-card" style={{ overflow: "hidden" }}>
          <div
            style={{
              padding: "10px 18px",
              fontSize: "11.5px",
              fontWeight: 700,
              letterSpacing: "0.4px",
              color: "#475569",
              background: "#F8FAFC",
              borderBottom: "1px solid #E2E8F0",
            }}
          >
            OTHER REACHABLE STATIONS FROM {station.name.toUpperCase()}
          </div>
          {otherMatches.map((other, idx) => (
            <a
              key={other.slug}
              href={`/trip/${station.slug}/${other.slug}`}
              style={{
                padding: "12px 18px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                borderTop: idx > 0 ? "1px solid #F1F5F9" : "none",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "14.5px", fontWeight: 700, color: "#0B0D10" }}>
                  {other.name}
                </div>
                <div style={{ fontSize: "12px", color: "#64748B", marginTop: "2px" }}>
                  {other.services.join(" · ")} · {other.location}
                </div>
              </div>
              <span style={{ fontSize: "12.5px", fontWeight: 700, color: "#005EA5", whiteSpace: "nowrap" }}>
                Check grade →
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
