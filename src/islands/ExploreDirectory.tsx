import {useEffect, useMemo, useState} from 'preact/hooks';
import {scoreStationSearch} from '../core/search.js';
import type {SiteIndex} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {fmtDur} from '../design-system/tokens.js';

/** Props for the interactive station & corridor directory island. */
export interface ExploreDirectoryProps {
  index: SiteIndex;
  totalStationCount?: number;
}

type ExploreSortMode = 'trips' | 'destinations' | 'alpha';

const DEFAULT_BUSIEST_LIMIT = 10;
const SEARCH_PAGE_SIZE = 24;

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadDirectoryCsv(stations: SiteIndex['stations']) {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') {
    return;
  }
  const header = [
    'Name',
    'Code',
    'City',
    'Region',
    'Modes',
    'Services',
    'Weekday_Trips',
    'Destinations',
  ].join(',');
  const lines = stations.map((st) =>
    [
      st.name,
      st.code,
      st.city,
      st.region ?? '',
      st.modes.join('; '),
      st.services.join('; '),
      st.weekdayTrips,
      st.destinationCount,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  const csv = `${header}\n${lines.join('\n')}\n`;
  const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'waitgrade-stations.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Filterable directory showing the 10 busiest hubs by default and full search across indexed stations.
 */
export function ExploreDirectory({
  index,
  totalStationCount,
}: ExploreDirectoryProps) {
  const [liveIndex, setLiveIndex] = useState<SiteIndex>(index);
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [regionFilter, setRegionFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<ExploreSortMode>('trips');
  const [browseLimit, setBrowseLimit] = useState(DEFAULT_BUSIEST_LIMIT);
  const [visibleCount, setVisibleCount] = useState(SEARCH_PAGE_SIZE);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    let active = true;
    fetch('/data/v1/index.json')
      .then((res) => (res.ok ? (res.json() as Promise<SiteIndex>) : null))
      .then((payload) => {
        if (active && payload?.stations?.length) {
          setLiveIndex(payload);
        }
      })
      .catch(() => {
        // Keep SSR seed stations if offline
      });
    return () => {
      active = false;
    };
  }, []);

  const q = query.trim();

  const matchesRegion = (r?: string) => {
    if (regionFilter === 'ALL') {
      return true;
    }
    return r === regionFilter;
  };

  const modeTabs = useMemo(() => {
    const modeSet = new Set<string>();
    for (const st of liveIndex.stations) {
      if (regionFilter !== 'ALL' && st.region !== regionFilter) {
        continue;
      }
      for (const m of st.modes) {
        modeSet.add(m === 'HSR' ? 'RAIL' : m);
      }
    }
    const ordered: Array<{id: string; label: string}> = [
      {id: 'ALL', label: 'All modes'},
    ];
    const modeLabels: ReadonlyArray<readonly [string, string]> = [
      ['METRO', 'Subway / Metro'],
      ['RAIL', 'Commuter & Rail'],
      ['LRT', 'Light Rail'],
      ['BRT', 'BRT'],
      ['BUS', 'Bus'],
      ['FERRY', 'Ferry'],
    ];
    for (const [id, label] of modeLabels) {
      if (modeSet.has(id)) {
        ordered.push({id, label});
      }
    }
    return ordered;
  }, [liveIndex.stations, regionFilter]);

  useEffect(() => {
    if (
      modeFilter !== 'ALL' &&
      !modeTabs.some((tab) => tab.id === modeFilter)
    ) {
      setModeFilter('ALL');
    }
  }, [modeFilter, modeTabs]);

  const filteredStations = useMemo(() => {
    const scored = liveIndex.stations
      .filter((st) => {
        if (regionFilter !== 'ALL' && st.region !== regionFilter) {
          return false;
        }
        if (modeFilter !== 'ALL') {
          if (modeFilter === 'RAIL') {
            if (!st.modes.some((m) => m === 'RAIL' || m === 'HSR')) {
              return false;
            }
          } else if (!st.modes.some((m) => m === modeFilter)) {
            return false;
          }
        }
        return true;
      })
      .map((st) => ({
        st,
        score: q ? scoreStationSearch(st, q) : 1,
      }))
      .filter((entry) => entry.score > 0);

    scored.sort((a, b) => {
      if (q && sortBy === 'trips' && b.score !== a.score) {
        return b.score - a.score;
      }
      if (sortBy === 'alpha') {
        return a.st.name.localeCompare(b.st.name);
      }
      if (sortBy === 'destinations') {
        return (
          b.st.destinationCount - a.st.destinationCount ||
          (b.st.weekdayTrips ?? 0) - (a.st.weekdayTrips ?? 0) ||
          a.st.name.localeCompare(b.st.name)
        );
      }
      return (
        (b.st.weekdayTrips ?? 0) - (a.st.weekdayTrips ?? 0) ||
        Number(Boolean(b.st.isFeatured)) - Number(Boolean(a.st.isFeatured)) ||
        b.score - a.score ||
        a.st.name.localeCompare(b.st.name)
      );
    });

    return scored.map((entry) => entry.st);
  }, [liveIndex.stations, q, modeFilter, regionFilter, sortBy]);

  const topCities = useMemo(() => {
    const byCity = new Map<
      string,
      {city: string; citySlug: string; count: number; trips: number}
    >();
    for (const st of liveIndex.stations) {
      if (regionFilter !== 'ALL' && st.region !== regionFilter) {
        continue;
      }
      if (!st.citySlug || !st.city) {
        continue;
      }
      const existing = byCity.get(st.citySlug);
      if (existing) {
        existing.count += 1;
        existing.trips += st.weekdayTrips ?? 0;
      } else {
        byCity.set(st.citySlug, {
          city: st.city,
          citySlug: st.citySlug,
          count: 1,
          trips: st.weekdayTrips ?? 0,
        });
      }
    }
    return Array.from(byCity.values())
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.trips - a.trips ||
          a.city.localeCompare(b.city),
      )
      .slice(0, 10);
  }, [liveIndex.stations, regionFilter]);

  const filteredTrips = useMemo(() => {
    const inRegion = liveIndex.featuredTrips.filter((t) =>
      matchesRegion(t.region),
    );
    const qLow = q.toLowerCase();
    if (!qLow) {
      const tiered = inRegion.filter((t) => t.hasTiers);
      return (tiered.length > 0 ? tiered : inRegion).slice(0, 6);
    }
    return inRegion
      .filter(
        (t) =>
          t.originName.toLowerCase().includes(qLow) ||
          t.destName.toLowerCase().includes(qLow) ||
          t.originCode.toLowerCase().includes(qLow) ||
          t.destCode.toLowerCase().includes(qLow) ||
          t.operators.some((o) => o.toLowerCase().includes(qLow)),
      )
      .slice(0, 8);
  }, [liveIndex.featuredTrips, q, regionFilter]);

  const regionTabs = [
    {id: 'ALL', label: 'All Regions'},
    {id: 'nyc', label: 'NYC Metro'},
    {id: 'chicago', label: 'Chicago'},
    {id: 'bay-area', label: 'Bay Area'},
    {id: 'national', label: 'US National'},
    {id: 'japan', label: 'Japan'},
  ];

  const isSearching = q.length > 0;
  const activeLimit = isSearching ? visibleCount : browseLimit;
  const shownStations = filteredStations.slice(0, activeLimit);

  const poolTotal =
    regionFilter === 'ALL' && modeFilter === 'ALL' && !isSearching
      ? Math.max(totalStationCount ?? 0, liveIndex.stations.length)
      : filteredStations.length;

  return (
    <div class="island-stack">
      {/* Search, Region & Mode Filters */}
      <div class="web-card explore-filter-card">
        <div class="explore-tab-row" role="group" aria-label="Filter by region">
          {regionTabs.map((reg) => {
            const active = regionFilter === reg.id;
            return (
              <button
                key={reg.id}
                type="button"
                aria-pressed={active}
                data-region={reg.id}
                onClick={() => {
                  setRegionFilter(reg.id);
                  setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                  setVisibleCount(SEARCH_PAGE_SIZE);
                }}
                class={`explore-region-btn${active ? ' is-active' : ''}`}
              >
                {reg.label}
              </button>
            );
          })}
        </div>

        <div class="explore-search-row">
          <input
            type="search"
            aria-label="Search stations, codes, cities, or transit agencies"
            placeholder="Search station name, code (e.g. USSFO-MLBR, JPKYO-KYO), city, or agency..."
            value={query}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
              setVisibleCount(SEARCH_PAGE_SIZE);
            }}
            class="explore-search-input"
          />
          <select
            aria-label="Sort stations"
            value={sortBy}
            onChange={(e) => {
              setSortBy(
                (e.currentTarget as HTMLSelectElement).value as ExploreSortMode,
              );
              setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
              setVisibleCount(SEARCH_PAGE_SIZE);
            }}
            class="explore-sort-select"
          >
            <option value="trips">Sort: Busiest</option>
            <option value="destinations">Sort: Most destinations</option>
            <option value="alpha">Sort: A–Z</option>
          </select>
          <div class="explore-tab-row" role="group" aria-label="Filter by mode">
            {modeTabs.map((tab) => {
              const active = modeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setModeFilter(tab.id);
                    setBrowseLimit(DEFAULT_BUSIEST_LIMIT);
                    setVisibleCount(SEARCH_PAGE_SIZE);
                  }}
                  class={`explore-mode-btn${active ? ' is-active' : ''}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Browse by City Quick Links */}
      {topCities.length > 0 && (
        <div class="explore-city-strip" aria-label="Browse by city">
          <span class="explore-city-kicker">Browse by city:</span>
          {topCities.map((c) => (
            <a
              key={c.citySlug}
              href={`/location/${c.citySlug}`}
              class="explore-city-chip"
            >
              {c.city} ({c.count})
            </a>
          ))}
        </div>
      )}

      {/* Stations Grid */}
      <section>
        <div class="explore-section-head">
          <div class="explore-section-title">
            {isSearching
              ? `MATCHING STATIONS (${filteredStations.length.toLocaleString()})`
              : `BUSIEST STATIONS (TOP ${shownStations.length} OF ${poolTotal.toLocaleString()})`}
            {!isSearching && (
              <span class="explore-count-note">
                {' '}
                — search above or filter by region
              </span>
            )}
          </div>
          {filteredStations.length > 0 && (
            <button
              type="button"
              onClick={() => downloadDirectoryCsv(filteredStations)}
              class="sb-text-btn"
            >
              Export CSV
            </button>
          )}
        </div>
        {shownStations.length === 0 ? (
          <div class="empty-state">
            No stations match &ldquo;{query}&rdquo; in this filter.
          </div>
        ) : (
          <div class="grid-3col">
            {shownStations.map((st) => {
              const multiService = st.services.length >= 2;
              return (
                <a
                  key={st.slug}
                  href={`/station/${st.slug}`}
                  class={`web-card explore-station-card${multiService ? ' is-multi-service' : ''}`}
                >
                  <div>
                    <div class="explore-station-top">
                      <div class="explore-station-name">{st.name}</div>
                      <span class="explore-station-code">{st.code}</span>
                    </div>
                    <div class="explore-station-loc">
                      {st.city}
                      {multiService ? ` · ${st.services.join(' · ')}` : ''}
                    </div>
                  </div>
                  <div class="explore-station-foot">
                    <div class="explore-station-modes">
                      {st.modes.map((m) => (
                        <span
                          key={m}
                          dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                        />
                      ))}
                      {st.region === 'japan' && (
                        <span class="explore-curated-tag">Curated</span>
                      )}
                    </div>
                    <span class="explore-station-trips">
                      {st.weekdayTrips > 0
                        ? `${st.weekdayTrips.toLocaleString()} weekday trips →`
                        : `${st.destinationCount} trips →`}
                    </span>
                  </div>
                </a>
              );
            })}
          </div>
        )}
        {filteredStations.length > activeLimit && (
          <div class="explore-more-row">
            <button
              type="button"
              onClick={() => {
                if (isSearching) {
                  setVisibleCount((n) => n + SEARCH_PAGE_SIZE);
                } else {
                  setBrowseLimit((n) => n + SEARCH_PAGE_SIZE);
                }
              }}
              class="explore-more-btn"
            >
              Load +
              {Math.min(
                SEARCH_PAGE_SIZE,
                filteredStations.length - activeLimit,
              )}{' '}
              more ({filteredStations.length - activeLimit} remaining)
            </button>
          </div>
        )}
      </section>

      {/* Featured Corridors */}
      {filteredTrips.length > 0 && (
        <section>
          <div class="explore-section-title">
            {q || regionFilter !== 'ALL'
              ? 'FEATURED CORRIDORS IN VIEW'
              : 'FEATURED CORRIDORS'}
          </div>
          <div class="grid-2col explore-trips-grid">
            {filteredTrips.map((t) => (
              <a
                key={t.tripSlug}
                href={`/trip/${t.tripSlug}`}
                class="web-card explore-trip-card"
              >
                <div class="island-min0">
                  <div class="explore-trip-name">
                    {t.originName} → {t.destName}
                  </div>
                  <div class="explore-trip-meta">
                    {t.operators.join(' · ')} · {t.tier} (
                    {Math.round(t.distanceKm)} km)
                    {t.fastestDurMin ? ` · ~${fmtDur(t.fastestDurMin)}` : ''}
                    {t.hasTiers ? ' · Options available' : ''}
                  </div>
                </div>
                <div
                  dangerouslySetInnerHTML={{
                    __html: renderBadgeHtml({
                      wd: t.wdGrade,
                      we: t.weGrade,
                      size: 'compact',
                      lockup: 'right',
                      condense: true,
                    }),
                  }}
                />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
