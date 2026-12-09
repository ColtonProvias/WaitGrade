import {useEffect, useMemo, useState} from 'preact/hooks';
import type {SiteIndex} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {fmtDur} from '../design-system/tokens.js';

/** Props for the interactive station & corridor directory island. */
export interface ExploreDirectoryProps {
  index: SiteIndex;
  totalStationCount?: number;
}

const DEFAULT_BUSIEST_LIMIT = 10;
const SEARCH_PAGE_SIZE = 24;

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

  const q = query.trim().toLowerCase();

  const matchesRegion = (r?: string) => {
    if (regionFilter === 'ALL') {
      return true;
    }
    return r === regionFilter;
  };

  const filteredStations = useMemo(() => {
    return liveIndex.stations
      .filter((st) => {
        if (!matchesRegion(st.region)) {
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
        if (!q) {
          return true;
        }
        return (
          st.name.toLowerCase().includes(q) ||
          st.code.toLowerCase().includes(q) ||
          st.slug.toLowerCase().includes(q) ||
          st.city.toLowerCase().includes(q) ||
          st.location.toLowerCase().includes(q) ||
          st.services.some((s) => s.toLowerCase().includes(q)) ||
          Boolean(st.aliases?.some((a) => a.includes(q)))
        );
      })
      .sort(
        (a, b) =>
          (b.weekdayTrips ?? 0) - (a.weekdayTrips ?? 0) ||
          Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured)) ||
          a.name.localeCompare(b.name),
      );
  }, [liveIndex.stations, q, modeFilter, regionFilter]);

  const filteredTrips = useMemo(() => {
    const inRegion = liveIndex.featuredTrips.filter((t) =>
      matchesRegion(t.region),
    );
    if (!q) {
      const tiered = inRegion.filter((t) => t.hasTiers);
      return (tiered.length > 0 ? tiered : inRegion).slice(0, 6);
    }
    return inRegion
      .filter(
        (t) =>
          t.originName.toLowerCase().includes(q) ||
          t.destName.toLowerCase().includes(q) ||
          t.originCode.toLowerCase().includes(q) ||
          t.destCode.toLowerCase().includes(q) ||
          t.operators.some((o) => o.toLowerCase().includes(q)),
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

  const modeTabs = [
    {id: 'ALL', label: 'All modes'},
    {id: 'METRO', label: 'Subway / Metro'},
    {id: 'RAIL', label: 'Commuter & Rail'},
    {id: 'LRT', label: 'Light Rail'},
    {id: 'FERRY', label: 'Ferry'},
  ];

  const isSearching = q.length > 0;
  const shownStations = isSearching
    ? filteredStations.slice(0, visibleCount)
    : filteredStations.slice(0, DEFAULT_BUSIEST_LIMIT);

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
                data-region={reg.id}
                onClick={() => {
                  setRegionFilter(reg.id);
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
              setVisibleCount(SEARCH_PAGE_SIZE);
            }}
            class="explore-search-input"
          />
          <div class="explore-tab-row">
            {modeTabs.map((tab) => {
              const active = modeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setModeFilter(tab.id);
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

      {/* Stations Grid */}
      <section>
        <div class="explore-section-title">
          {isSearching
            ? `MATCHING STATIONS (${filteredStations.length.toLocaleString()})`
            : `BUSIEST STATIONS (TOP ${shownStations.length} OF ${poolTotal.toLocaleString()})`}
          {!isSearching && (
            <span class="explore-count-note">
              {' '}
              — search above to find any station
            </span>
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
                    </div>
                    <span class="explore-station-trips">
                      {st.weekdayTrips > 0
                        ? `${st.weekdayTrips.toLocaleString()} WD →`
                        : `${st.destinationCount} trips →`}
                    </span>
                  </div>
                </a>
              );
            })}
          </div>
        )}
        {isSearching && filteredStations.length > visibleCount && (
          <div class="explore-more-row">
            <button
              type="button"
              onClick={() => setVisibleCount((n) => n + SEARCH_PAGE_SIZE)}
              class="explore-more-btn"
            >
              Show +
              {Math.min(
                SEARCH_PAGE_SIZE,
                filteredStations.length - visibleCount,
              )}{' '}
              more ({filteredStations.length - visibleCount} remaining)
            </button>
          </div>
        )}
      </section>

      {/* Multi-Tier & Featured Trips */}
      {filteredTrips.length > 0 && (
        <section>
          <div class="explore-section-title">
            {q || regionFilter !== 'ALL'
              ? 'FEATURED CORRIDORS IN VIEW'
              : 'MULTI-TIER & INTER-CITY BENCHMARKS'}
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
