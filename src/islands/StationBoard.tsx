import {useEffect, useMemo, useState} from 'preact/hooks';
import {scoreStationSearch} from '../core/search.js';
import {displayGradeRank} from '../core/tiers.js';
import type {
  SiteIndex,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {isBulletShortName} from '../design-system/service-lines.js';
import {fmtDur, fmtKm} from '../design-system/tokens.js';

const AUTO_SHOW_ALL_THRESHOLD = 30;
const INITIAL_COLLAPSED_COUNT = 20;

type SortMode = 'default' | 'grade' | 'duration' | 'alpha';
type ViewMode = 'lines' | 'list';

/** Props for the interactive station departure and destination board. */
export interface StationBoardProps {
  station: StationHubSnapshot;
  indexedStationSlugs: readonly string[];
  stationFeeds?: readonly string[];
  feedGraph?: Readonly<Record<string, readonly string[]>>;
}

let cachedIndexStations: SiteIndex['stations'] | null = null;
let pendingIndexLoad: Promise<SiteIndex['stations']> | null = null;

function loadNetworkStationsOnce(): Promise<SiteIndex['stations']> {
  if (cachedIndexStations) {
    return Promise.resolve(cachedIndexStations);
  }
  if (!pendingIndexLoad) {
    pendingIndexLoad = fetch('/data/v1/index.json')
      .then((res) => (res.ok ? (res.json() as Promise<SiteIndex>) : null))
      .then((payload) => {
        const list = payload?.stations ?? [];
        if (list.length > 0) {
          cachedIndexStations = list;
        }
        return list;
      })
      .catch(() => []);
  }
  return pendingIndexLoad;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadStationCsv(
  stationSlug: string,
  rows: readonly StationDestinationRow[],
) {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const header = [
    'Destination',
    'Code',
    'Operator',
    'Tier',
    'Distance_km',
    'Ride_min',
    'WD_Grade',
    'WD_HEff_min',
    'WE_Grade',
    'WE_HEff_min',
  ].join(',');
  const lines = rows.map((row) =>
    [
      row.destName,
      row.destSlug.toUpperCase(),
      row.operator,
      row.tier,
      row.distanceKm.toFixed(1),
      row.durMin !== null ? Math.round(row.durMin) : '',
      row.wdGrade,
      row.wdHEff !== null ? row.wdHEff.toFixed(1) : '',
      row.weGrade,
      row.weHEff !== null ? row.weHEff.toFixed(1) : '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  const csv = `${header}\n${lines.join('\n')}\n`;
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `waitgrade-${stationSlug}-destinations.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Interactive filterable board displaying departures by service line or flat destination list.
 */
export function StationBoard({
  station,
  indexedStationSlugs,
  stationFeeds,
  feedGraph,
}: StationBoardProps) {
  const allServiceLines = station.serviceLines ?? [];
  const hasServiceLines = allServiceLines.length > 0;

  const [search, setSearch] = useState('');
  const [activeService, setActiveService] = useState('ALL');
  const [viewMode, setViewMode] = useState<ViewMode>(
    hasServiceLines ? 'lines' : 'list',
  );
  const [activeLineId, setActiveLineId] = useState<string>('ALL');
  const [openLines, setOpenLines] = useState<Record<string, boolean>>(() =>
    allServiceLines.length === 1 ? {[allServiceLines[0].id]: true} : {},
  );
  const [sortBy, setSortBy] = useState<SortMode>('default');
  const [expanded, setExpanded] = useState(false);
  const [allStations, setAllStations] = useState<SiteIndex['stations']>(
    cachedIndexStations ?? [],
  );
  const [loadingNetwork, setLoadingNetwork] = useState(false);

  const indexedSet = useMemo(
    () => new Set(indexedStationSlugs),
    [indexedStationSlugs],
  );
  const q = search.trim().toLowerCase();

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      q.length < 2 ||
      allStations.length > 0
    ) {
      return;
    }
    let active = true;
    setLoadingNetwork(true);
    loadNetworkStationsOnce().then((list) => {
      if (active) {
        if (list.length > 0) {
          setAllStations(list);
        }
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
      if (activeService !== 'ALL') {
        if (row.operatorSlug.toLowerCase() !== activeService.toLowerCase()) {
          return false;
        }
      }
      if (!q) {
        return true;
      }
      return (
        row.destName.toLowerCase().includes(q) ||
        row.operator.toLowerCase().includes(q) ||
        (row.routeLabel ?? '').toLowerCase().includes(q)
      );
    });
  }, [station.destinations, activeService, q]);

  const sorted = useMemo(() => {
    if (sortBy === 'default') {
      return filtered;
    }
    const copy = [...filtered];
    if (sortBy === 'grade') {
      copy.sort(
        (a, b) =>
          displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
          displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
          (a.wdHEff ?? Number.POSITIVE_INFINITY) -
            (b.wdHEff ?? Number.POSITIVE_INFINITY) ||
          (a.durMin ?? 9999) - (b.durMin ?? 9999),
      );
    } else if (sortBy === 'duration') {
      copy.sort(
        (a, b) =>
          (a.durMin ?? 9999) - (b.durMin ?? 9999) ||
          a.distanceKm - b.distanceKm ||
          a.destName.localeCompare(b.destName),
      );
    } else if (sortBy === 'alpha') {
      copy.sort((a, b) => a.destName.localeCompare(b.destName));
    }
    return copy;
  }, [filtered, sortBy]);

  const showAll =
    expanded || q.length > 0 || sorted.length <= AUTO_SHOW_ALL_THRESHOLD;
  const visibleRows = showAll
    ? sorted
    : sorted.slice(0, INITIAL_COLLAPSED_COUNT);
  const hiddenCount = sorted.length - visibleRows.length;

  interface ResolvedBranch {
    directionLabel: string;
    position?: 'before' | 'after';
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
      (l) =>
        activeService === 'ALL' ||
        l.operatorSlug.toLowerCase() === activeService.toLowerCase(),
    );
  }, [allServiceLines, activeService]);

  const searchedLines: ResolvedServiceLine[] = useMemo(() => {
    const out: ResolvedServiceLine[] = [];
    for (const line of operatorFilteredLines) {
      const opKey = line.operatorSlug.toLowerCase();
      const lineMetaMatch =
        !!q &&
        (line.shortName.toLowerCase().includes(q) ||
          (line.longName ?? '').toLowerCase().includes(q) ||
          line.operator.toLowerCase().includes(q));

      const branches: ResolvedBranch[] = [];
      const uniqueSlugs = new Set<string>();
      const allRowsInLine: StationDestinationRow[] = [];

      for (const br of line.branches) {
        const allBrRows: StationDestinationRow[] = [];
        const matchedBrRows: StationDestinationRow[] = [];
        const branchMetaMatch =
          !!q && br.directionLabel.toLowerCase().includes(q);

        for (const slug of br.destSlugs) {
          const row = destByKey.get(`${opKey}::${slug}`);
          if (!row) {
            continue;
          }
          allBrRows.push(row);
          if (
            !q ||
            lineMetaMatch ||
            branchMetaMatch ||
            row.destName.toLowerCase().includes(q) ||
            row.operator.toLowerCase().includes(q) ||
            (row.routeLabel ?? '').toLowerCase().includes(q)
          ) {
            matchedBrRows.push(row);
          }
        }

        const chosen = matchedBrRows.length > 0 ? matchedBrRows : [];
        if (chosen.length > 0) {
          branches.push({
            directionLabel: br.directionLabel,
            ...(br.position ? {position: br.position} : {}),
            rows: chosen,
          });
          for (const r of chosen) {
            uniqueSlugs.add(r.destSlug);
            allRowsInLine.push(r);
          }
        }
      }

      if (branches.length === 0) {
        continue;
      }

      const operating = allRowsInLine.filter((r) => r.wdGrade !== '—');
      const bestPool = operating.length > 0 ? operating : allRowsInLine;
      const bestRow =
        [...bestPool].sort(
          (a, b) =>
            displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade) ||
            displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade) ||
            (a.wdHEff ?? Number.POSITIVE_INFINITY) -
              (b.wdHEff ?? Number.POSITIVE_INFINITY),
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
    if (activeLineId === 'ALL') {
      return searchedLines;
    }
    const picked = searchedLines.filter(
      (item) => item.line.id === activeLineId,
    );
    return picked.length > 0 ? picked : searchedLines;
  }, [searchedLines, activeLineId]);

  const totalUniqueStopsInLines = useMemo(() => {
    const s = new Set<string>();
    for (const item of visibleLines) {
      for (const b of item.branches) {
        for (const r of b.rows) {
          s.add(`${r.operatorSlug}:${r.destSlug}`);
        }
      }
    }
    return s.size;
  }, [visibleLines]);

  const feedSet = useMemo(() => {
    const base =
      stationFeeds && stationFeeds.length > 0
        ? stationFeeds
        : station.services.map((s) => s.slug);
    const visited = new Set(base.map((f) => f.toLowerCase()));
    if (!feedGraph || visited.size === 0 || activeService !== 'ALL') {
      return visited;
    }
    let frontier = Array.from(visited);
    for (let hop = 0; hop < 4 && frontier.length > 0; hop++) {
      const next: string[] = [];
      for (const feedId of frontier) {
        for (const neighbor of feedGraph[feedId] ?? []) {
          const key = neighbor.toLowerCase();
          if (!visited.has(key)) {
            visited.add(key);
            next.push(key);
          }
        }
      }
      frontier = next;
    }
    return visited;
  }, [stationFeeds, station.services, feedGraph, activeService]);

  const otherMatches = useMemo(() => {
    if (q.length < 2 || allStations.length === 0) {
      return [];
    }
    const shownSlugs = new Set(filtered.map((f) => f.destSlug));
    return allStations
      .filter((st) => {
        if (st.slug === station.slug || shownSlugs.has(st.slug)) {
          return false;
        }
        const stFeeds = st.feeds ?? [];
        if (
          stFeeds.length > 0 &&
          !stFeeds.some((f) => feedSet.has(f.toLowerCase()))
        ) {
          return false;
        }
        if (
          activeService !== 'ALL' &&
          !stFeeds.some((f) => f.toLowerCase() === activeService.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .map((st) => ({st, score: scoreStationSearch(st, search)}))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.st.name.localeCompare(b.st.name))
      .slice(0, 8)
      .map((item) => item.st);
  }, [q, search, allStations, filtered, station.slug, feedSet, activeService]);

  const waitWord = (g: string) => {
    if (g === '—') {
      return '0 trains';
    }
    const clean = g.replace('★', '');
    if (clean === 'A') {
      return 'Just show up';
    }
    if (clean === 'B') {
      return 'Short wait';
    }
    if (clean === 'C') {
      return 'Dependable';
    }
    if (clean === 'D') {
      return 'Check times';
    }
    return 'Plan ahead';
  };

  const formatWaitShort = (row: StationDestinationRow) => {
    if (row.wdGrade === '—') {
      return row.weHEff !== null
        ? `Wknd every ~${Math.round(row.weHEff)}m`
        : 'Wknd only';
    }
    if (row.weGrade === '—') {
      return row.wdHEff !== null
        ? `WD every ~${Math.round(row.wdHEff)}m`
        : 'WD only';
    }
    return row.wdHEff !== null ? `every ~${Math.round(row.wdHEff)}m` : '—';
  };

  const renderLineBadge = (line: StationServiceLine, small = false) => {
    const bullet = isBulletShortName(line.shortName);
    const badgeClass = bullet
      ? `line-bullet${small ? ' line-bullet--sm' : ''}`
      : `line-pill${small ? ' line-pill--sm' : ''}`;
    return (
      <span
        class={badgeClass}
        style={
          {
            '--line-color': line.color,
            '--line-text-color': line.textColor ?? '#FFFFFF',
          } as Record<string, string>
        }
      >
        {line.shortName}
      </span>
    );
  };

  const allVisibleExpanded =
    visibleLines.length > 0 &&
    visibleLines.every((item) => Boolean(openLines[item.line.id]));

  const toggleAllVisibleLines = () => {
    const nextOpen = !allVisibleExpanded;
    const nextState: Record<string, boolean> = {...openLines};
    for (const item of visibleLines) {
      nextState[item.line.id] = nextOpen;
    }
    setOpenLines(nextState);
  };

  return (
    <div class="island-stack island-stack--sm">
      {/* Filter, View Mode & Sort Controls */}
      <div class="sb-controls">
        <div class="sb-search-row">
          <input
            type="search"
            aria-label={`Filter destinations from ${station.name}`}
            placeholder="Filter destinations, lines, or search any reachable station..."
            value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
            class="sb-search-input"
          />

          {hasServiceLines && (
            <div
              role="group"
              aria-label="Destination view mode"
              class="sb-view-toggle"
            >
              {(
                [
                  {id: 'lines' as const, label: 'By line'},
                  {id: 'list' as const, label: 'All stops'},
                ] as const
              ).map((tab) => {
                const active = viewMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setViewMode(tab.id)}
                    class={`sb-view-btn${active ? ' is-active' : ''}`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'list' && (
            <select
              aria-label="Sort destinations"
              value={sortBy}
              onChange={(e) =>
                setSortBy((e.target as HTMLSelectElement).value as SortMode)
              }
              class="sb-sort-select"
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
          <div
            role="group"
            aria-label="Filter by transit operator"
            class="sb-pill-row"
          >
            <button
              type="button"
              aria-pressed={activeService === 'ALL'}
              onClick={() => {
                setActiveService('ALL');
                setActiveLineId('ALL');
              }}
              class={`sb-filter-pill${activeService === 'ALL' ? ' is-active' : ''}`}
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
                  aria-pressed={active}
                  onClick={() => {
                    setActiveService(svc.slug);
                    setActiveLineId('ALL');
                  }}
                  class={`sb-filter-pill${active ? ' is-active' : ''}`}
                >
                  {svc.name} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Quick Line Switcher Strip */}
        {viewMode === 'lines' && operatorFilteredLines.length >= 2 && (
          <div
            role="group"
            aria-label="Filter by transit line"
            class="sb-pill-row sb-pill-row--lines"
          >
            <button
              type="button"
              aria-pressed={activeLineId === 'ALL'}
              onClick={() => setActiveLineId('ALL')}
              class={`sb-line-filter-pill${activeLineId === 'ALL' ? ' is-active' : ''}`}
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
                  aria-label={`${line.shortName}${line.longName ? ` ${line.longName}` : ''}`}
                  onClick={() => {
                    if (selected) {
                      setActiveLineId('ALL');
                    } else {
                      setActiveLineId(line.id);
                      setOpenLines((prev) => ({...prev, [line.id]: true}));
                    }
                  }}
                  class={`sb-line-badge-btn${isBulletShortName(line.shortName) ? ' sb-line-badge-btn--bullet' : ''}${selected ? ' is-selected' : ''}`}
                >
                  {renderLineBadge(line, true)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ==================== VIEW 1: BY SERVICE / LINE ==================== */}
      {viewMode === 'lines' && (
        <>
          {visibleLines.length > 0 && (
            <div class="sb-summary-bar">
              <span>
                {visibleLines.length}{' '}
                {visibleLines.length === 1 ? 'service' : 'services'} ·{' '}
                {totalUniqueStopsInLines} reachable{' '}
                {totalUniqueStopsInLines === 1 ? 'destination' : 'destinations'}
              </span>
              <div class="sb-summary-actions">
                {visibleLines.length > 1 &&
                  activeLineId === 'ALL' &&
                  q.length === 0 && (
                    <button
                      type="button"
                      onClick={toggleAllVisibleLines}
                      class="sb-text-btn"
                    >
                      {allVisibleExpanded ? 'Collapse all' : 'Expand all'}
                    </button>
                  )}
                {sorted.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadStationCsv(station.slug, sorted)}
                    class="sb-text-btn"
                  >
                    Export CSV
                  </button>
                )}
              </div>
            </div>
          )}

          {visibleLines.length === 0 ? (
            <div class="web-card sb-empty-box">
              {loadingNetwork
                ? 'Searching network stations...'
                : otherMatches.length > 0
                  ? `No direct line destination matches "${search.trim()}" — select a reachable station below.`
                  : 'No matching destinations found.'}
            </div>
          ) : (
            <div class="island-stack island-stack--sm">
              {visibleLines.map(
                ({line, branches, uniqueStopCount, bestRow}) => {
                  const isOpen =
                    Boolean(openLines[line.id]) ||
                    allServiceLines.length === 1 ||
                    activeLineId === line.id ||
                    q.length > 0;
                  const canCollapse =
                    allServiceLines.length > 1 &&
                    activeLineId === 'ALL' &&
                    q.length === 0;
                  const bullet = isBulletShortName(line.shortName);
                  const heading = bullet
                    ? line.longName || `${line.operator} ${line.shortName}`
                    : line.longName && line.longName !== line.shortName
                      ? `${line.shortName} · ${line.longName}`
                      : line.shortName;
                  const dirSummary = branches
                    .map((b) => b.directionLabel)
                    .slice(0, 2)
                    .join(' ↔ ');

                  const hasPos = branches.some((b) => b.position !== undefined);
                  const beforeBranches = hasPos
                    ? branches.filter((b) => b.position === 'before')
                    : branches.length >= 2
                      ? [branches[0]]
                      : [];
                  const afterBranches = hasPos
                    ? branches.filter((b) => b.position !== 'before')
                    : branches.length >= 2
                      ? branches.slice(1)
                      : branches;

                  const currentRailClass =
                    beforeBranches.length === 0 && afterBranches.length === 0
                      ? 'line-rail is-only'
                      : beforeBranches.length === 0
                        ? 'line-rail is-first'
                        : afterBranches.length === 0
                          ? 'line-rail is-last'
                          : 'line-rail';

                  const renderBranchBlock = (
                    branch: ResolvedBranch,
                    isBefore: boolean,
                    showHeaderCols: boolean,
                    isFirstBefore: boolean,
                    isLastAfter: boolean,
                  ) => {
                    const displayRows = isBefore
                      ? [...branch.rows].reverse()
                      : branch.rows;
                    return (
                      <div
                        key={`${line.id}__${isBefore ? 'b' : 'a'}__${branch.directionLabel}`}
                      >
                        <div
                          class={`sb-branch-bar${isBefore ? ' sb-branch-bar--before' : ''}`}
                        >
                          <span class="sb-branch-label">
                            {isBefore
                              ? `From ${branch.directionLabel}`
                              : `→ Toward ${branch.directionLabel}`}{' '}
                            · {displayRows.length}{' '}
                            {displayRows.length === 1 ? 'stop' : 'stops'}
                          </span>
                          {showHeaderCols && (
                            <div class="line-col-desktop sb-branch-cols">
                              <span class="mono sb-col-ride">RIDE</span>
                              <span class="mono sb-col-wait">EFF. SPACING</span>
                              <span class="mono sb-col-grade">WAITGRADE</span>
                            </div>
                          )}
                        </div>

                        {displayRows.map((row, rIdx) => {
                          const tripKey = `${station.slug}/${row.destSlug}`;
                          const hasTripPage =
                            indexedSet.has(row.destSlug) &&
                            row.destSlug !== station.slug;
                          const condenses =
                            row.wdGrade === row.weGrade && row.wdGrade !== '—';
                          const rideShort =
                            row.durMin !== null
                              ? `~${fmtDur(row.durMin)}`
                              : '—';
                          const waitShort = formatWaitShort(row);
                          const railClass = isBefore
                            ? isFirstBefore && rIdx === 0
                              ? 'line-rail is-first'
                              : 'line-rail'
                            : isLastAfter && rIdx === displayRows.length - 1
                              ? 'line-rail is-last'
                              : 'line-rail';

                          const inner = (
                            <div
                              class={`line-table-row${hasTripPage ? '' : ' is-static'}`}
                            >
                              <div class="sb-row-left">
                                <span
                                  class={railClass}
                                  style={
                                    {
                                      '--line-color': line.color,
                                    } as Record<string, string>
                                  }
                                >
                                  <span class="line-rail-dot" />
                                </span>
                                <div class="island-flex-min0 sb-row-content">
                                  <div class="sb-row-title-line">
                                    <span class="sb-row-dest">
                                      {row.destName}
                                    </span>
                                    {hasTripPage && (
                                      <span
                                        class="sb-row-arrow"
                                        aria-hidden="true"
                                      >
                                        →
                                      </span>
                                    )}
                                    {!hasTripPage && (
                                      <span class="sb-summary-tag">
                                        Summary only
                                      </span>
                                    )}
                                    {row.directWdGrade &&
                                      row.directWdGrade !== row.wdGrade && (
                                        <span class="mono sb-xfer-pill">
                                          Transfer (Direct {row.directWdGrade})
                                        </span>
                                      )}
                                  </div>
                                  <div class="sb-row-sub">
                                    {row.tier} · {fmtKm(row.distanceKm)}
                                    <span class="line-meta-mobile">
                                      {' '}
                                      · {rideShort} · {waitShort}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div class="sb-row-right">
                                <div class="line-col-desktop">
                                  <span class="mono sb-cell-ride">
                                    {rideShort}
                                  </span>
                                  <span class="mono sb-cell-wait">
                                    {waitShort}
                                  </span>
                                </div>
                                <div
                                  class="island-shrink-0"
                                  dangerouslySetInnerHTML={{
                                    __html: renderBadgeHtml({
                                      wd: row.wdGrade,
                                      we: row.weGrade,
                                      size: 'compact',
                                      lockup: 'none',
                                      condense: condenses,
                                      width: 'fixed',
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
                              class="island-row-link"
                            >
                              {inner}
                            </a>
                          ) : (
                            <div
                              key={`${line.id}__${branch.directionLabel}__${row.destSlug}`}
                            >
                              {inner}
                            </div>
                          );
                        })}
                      </div>
                    );
                  };

                  return (
                    <section key={line.id} class="web-card sb-card">
                      <button
                        type="button"
                        aria-expanded={canCollapse ? isOpen : undefined}
                        onClick={() => {
                          if (!canCollapse) {
                            return;
                          }
                          setOpenLines((prev) => ({
                            ...prev,
                            [line.id]: !prev[line.id],
                          }));
                        }}
                        class={`sb-line-head-btn${canCollapse ? ' is-collapsible' : ''}`}
                      >
                        <span class="sb-line-head-left">
                          {renderLineBadge(line)}
                          <span class="island-flex-min0 sb-line-head-meta">
                            <span class="sb-line-title">{heading}</span>
                            <span class="sb-line-sub">
                              {uniqueStopCount}{' '}
                              {uniqueStopCount === 1 ? 'stop' : 'stops'}
                              {dirSummary ? ` · ${dirSummary}` : ''}
                            </span>
                          </span>
                        </span>

                        <span class="sb-line-head-right">
                          {bestRow && (
                            <span
                              dangerouslySetInnerHTML={{
                                __html: renderBadgeHtml({
                                  wd: bestRow.wdGrade,
                                  we: bestRow.weGrade,
                                  size: 'compact',
                                  lockup: 'none',
                                  condense:
                                    bestRow.wdGrade === bestRow.weGrade &&
                                    bestRow.wdGrade !== '—',
                                  width: 'fixed',
                                }),
                              }}
                            />
                          )}
                          {canCollapse && (
                            <span class="mono sb-line-caret" aria-hidden="true">
                              {isOpen ? '▾' : '▸'}
                            </span>
                          )}
                        </span>
                      </button>

                      {isOpen && (
                        <div class="sb-branches-wrap">
                          {beforeBranches.map((br, bIdx) =>
                            renderBranchBlock(
                              br,
                              true,
                              bIdx === 0,
                              bIdx === 0,
                              false,
                            ),
                          )}

                          <div class="sb-current-row">
                            <div class="sb-row-left">
                              <span
                                class={currentRailClass}
                                style={
                                  {
                                    '--line-color': line.color,
                                  } as Record<string, string>
                                }
                              >
                                <span class="sb-current-dot" />
                              </span>
                              <div class="island-flex-min0 sb-row-content">
                                <div class="sb-row-title-line">
                                  <span class="sb-current-name">
                                    {station.name}
                                  </span>
                                  <span class="sb-current-badge">
                                    THIS STATION
                                  </span>
                                </div>
                              </div>
                            </div>
                            {station.code && (
                              <span class="station-code-pill sb-current-code">
                                {station.code}
                              </span>
                            )}
                          </div>

                          {afterBranches.map((br, bIdx) =>
                            renderBranchBlock(
                              br,
                              false,
                              beforeBranches.length === 0 && bIdx === 0,
                              false,
                              bIdx === afterBranches.length - 1,
                            ),
                          )}
                        </div>
                      )}
                    </section>
                  );
                },
              )}
            </div>
          )}
        </>
      )}

      {/* ==================== VIEW 2: ALL STOPS FLAT LIST ==================== */}
      {viewMode === 'list' && (
        <>
          {sorted.length > 0 && (
            <div class="sb-summary-bar">
              <span>
                {showAll
                  ? `Showing all ${sorted.length} reachable destinations`
                  : `Showing top ${visibleRows.length} of ${sorted.length} reachable destinations`}
              </span>
              <div class="sb-summary-actions">
                {expanded &&
                  sorted.length > AUTO_SHOW_ALL_THRESHOLD &&
                  q.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setExpanded(false)}
                      class="sb-text-btn"
                    >
                      Show top {INITIAL_COLLAPSED_COUNT}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => downloadStationCsv(station.slug, sorted)}
                  class="sb-text-btn"
                >
                  Export CSV
                </button>
              </div>
            </div>
          )}

          <div class="web-card sb-card">
            {visibleRows.length === 0 ? (
              <div class="sb-empty-box">
                {loadingNetwork
                  ? 'Searching network stations...'
                  : otherMatches.length > 0
                    ? `No direct destination matches "${search.trim()}" — select a reachable station below.`
                    : 'No matching destinations found.'}
              </div>
            ) : (
              visibleRows.map((row, idx) => {
                const tripKey = `${station.slug}/${row.destSlug}`;
                const hasTripPage =
                  indexedSet.has(row.destSlug) && row.destSlug !== station.slug;
                const condenses =
                  row.wdGrade === row.weGrade && row.wdGrade !== '—';
                const wdStr =
                  row.wdHEff === null
                    ? '0 weekday trains'
                    : `every ~${Math.round(row.wdHEff)}m eff. weekday`;
                const metaLine = `${row.operator} · ${row.tier} · ${fmtKm(row.distanceKm)} · ${row.durMin ? `~${fmtDur(row.durMin)} ride · ` : ''}${row.wdGrade === '—' ? `Weekends only (every ~${Math.round(row.weHEff ?? 0)}m eff.)` : row.weGrade === '—' ? 'Weekdays only (0 weekend trains)' : `${wdStr} · ${waitWord(row.wdGrade)}`}`;

                const content = (
                  <div
                    class={`sb-flat-row${idx === 0 ? ' is-first' : ''}${hasTripPage ? '' : ' is-static'}`}
                  >
                    <div class="island-min0">
                      <div class="sb-flat-title-line">
                        <span class="sb-flat-dest">{row.destName}</span>
                        {hasTripPage && (
                          <span class="sb-flat-arrow" aria-hidden="true">
                            →
                          </span>
                        )}
                        {!hasTripPage && (
                          <span class="sb-summary-tag">Summary only</span>
                        )}
                        {row.directWdGrade &&
                          row.directWdGrade !== row.wdGrade && (
                            <span class="mono sb-xfer-pill sb-xfer-pill--list">
                              Timed transfer (Direct {row.directWdGrade})
                            </span>
                          )}
                      </div>
                      <div class="sb-flat-sub">{metaLine}</div>
                    </div>
                    <div
                      class="island-shrink-0"
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: row.wdGrade,
                          we: row.weGrade,
                          size: 'compact',
                          lockup: 'none',
                          condense: condenses,
                          width: 'fixed',
                        }),
                      }}
                    />
                  </div>
                );

                return hasTripPage ? (
                  <a
                    key={`${row.destSlug}-${row.operatorSlug}`}
                    href={`/trip/${tripKey}`}
                    class="island-row-link"
                  >
                    {content}
                  </a>
                ) : (
                  <div key={`${row.destSlug}-${row.operatorSlug}`}>
                    {content}
                  </div>
                );
              })
            )}

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(true)}
                class="sb-expand-btn"
              >
                Show all {sorted.length} reachable destinations (+{hiddenCount}{' '}
                more)
              </button>
            )}
          </div>
        </>
      )}

      {/* On-demand network destination lookup when searching */}
      {otherMatches.length > 0 && (
        <div class="web-card sb-card">
          <div class="sb-other-head">
            OTHER REACHABLE STATIONS FROM {station.name.toUpperCase()}
          </div>
          {otherMatches.map((other, idx) => (
            <a
              key={other.slug}
              href={`/trip/${station.slug}/${other.slug}`}
              class={`sb-other-row${idx === 0 ? ' is-first' : ''}`}
            >
              <div class="island-min0">
                <div class="sb-other-name">{other.name}</div>
                <div class="sb-other-meta">
                  {other.services.join(' · ')} · {other.location}
                </div>
              </div>
              <span class="sb-other-cta">Check grade →</span>
            </a>
          ))}
        </div>
      )}

      <div class="sb-legend-row">
        <span aria-hidden="true">★</span> 24/7 coverage ·{' '}
        <span class="mono">WD</span> Weekday · <span class="mono">WE</span>{' '}
        Weekend (lower of Sat/Sun) · <span class="mono">eff.</span> effective
        wait spacing · <span class="mono">—</span> No service
      </div>
    </div>
  );
}
