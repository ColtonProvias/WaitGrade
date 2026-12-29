import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {slugifyCity} from '../core/config-types.js';
import {buildStationDirectoryCsv} from '../core/export.js';
import {triggerFileDownload} from './file-download.js';
import {normalizeSearchText, scoreStationSearch} from '../core/search.js';
import type {SiteIndex} from '../core/types.js';
import {DataExportBar} from '../components/ui/DataExportBar.tsx';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import {StationCard} from '../components/ui/StationCard.tsx';
import {
  modeFilterShortLabel,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from './mode-filter.js';
import './LocationScorecard.css';

/** Props for the interactive station list on a city location page. */
export interface LocationStationListProps {
  city: string;
  stations: SiteIndex['stations'];
}

function agencySlug(name: string): string {
  return normalizeSearchText(name).replace(/\s+/g, '-');
}

/**
 * Filterable station directory scoped to a single city or municipality.
 */
export function LocationStationList({
  city,
  stations,
}: LocationStationListProps) {
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [agencyFilter, setAgencyFilter] = useState('ALL');
  const [visibleCount, setVisibleCount] = useState(24);
  const [hasInteracted, setHasInteracted] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingRevealStartRef = useRef<number | null>(null);

  const availableModes = useMemo(() => {
    const set = new Set<string>();
    for (const st of stations) {
      for (const m of st.modes) {
        set.add(normalizeModeFilterKey(m));
      }
    }
    return ['ALL', ...Array.from(set)];
  }, [stations]);

  const availableAgencies = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const st of stations) {
      if (!stationMatchesModeFilter(st.modes, modeFilter)) {
        continue;
      }
      for (const svc of st.services) {
        const key = agencySlug(svc);
        if (key && !bySlug.has(key)) {
          bySlug.set(key, svc);
        }
      }
    }
    return Array.from(bySlug.entries())
      .map(([slug, label]) => ({slug, label}))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [stations, modeFilter]);

  const q = query.trim();

  const filtered = useMemo(() => {
    const scored = [...stations]
      .filter((st) => {
        if (!stationMatchesModeFilter(st.modes, modeFilter)) {
          return false;
        }
        if (
          agencyFilter !== 'ALL' &&
          !st.services.some((svc) => agencySlug(svc) === agencyFilter)
        ) {
          return false;
        }
        return true;
      })
      .map((st) => ({
        st,
        score: q ? scoreStationSearch(st, q) : 1,
      }))
      .filter((entry) => entry.score > 0);

    scored.sort((a, b) => {
      if (q && b.score !== a.score) {
        return b.score - a.score;
      }
      return (
        (b.st.weekdayTrips ?? 0) - (a.st.weekdayTrips ?? 0) ||
        (b.st.weekendTrips ?? 0) - (a.st.weekendTrips ?? 0) ||
        a.st.name.localeCompare(b.st.name)
      );
    });

    return scored.map((entry) => entry.st);
  }, [stations, q, modeFilter, agencyFilter]);

  const visible = filtered.slice(0, visibleCount);

  useEffect(() => {
    const revealStart = pendingRevealStartRef.current;
    if (revealStart === null) {
      return;
    }
    pendingRevealStartRef.current = null;
    const cards = gridRef.current?.querySelectorAll('a.wg-station-card');
    const target = cards?.[revealStart] as HTMLElement | undefined;
    target?.focus();
  }, [visible.length]);

  const liveStatus = hasInteracted
    ? `Showing ${visible.length} of ${filtered.length} stations in ${city}.`
    : '';

  return (
    <div class="wg-stack">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      <div class="wg-panel wg-panel--compact wg-stack wg-stack--sm">
        <div class="loc-search-row">
          <input
            ref={searchInputRef}
            type="search"
            class="input input-bordered input-sm loc-search-input"
            value={query}
            onInput={(e) => {
              setHasInteracted(true);
              setQuery((e.target as HTMLInputElement).value);
              setVisibleCount(24);
            }}
            placeholder={`Filter ${stations.length} ${city} stations...`}
            aria-label={`Search stations in ${city}`}
          />
          {query && (
            <button
              type="button"
              class="btn btn-ghost btn-sm loc-shrink"
              onClick={() => {
                setHasInteracted(true);
                setQuery('');
                setVisibleCount(24);
                searchInputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
        </div>
        <div class="loc-filter-bar">
          {availableModes.length > 2 && (
            <SegmentedControl
              ariaLabel="Filter by mode"
              className="loc-seg-wrap"
              value={modeFilter}
              options={availableModes.map((m) => ({
                value: m,
                label: modeFilterShortLabel(m),
              }))}
              onChange={(next) => {
                setHasInteracted(true);
                setModeFilter(next);
                setVisibleCount(24);
              }}
            />
          )}
          {availableAgencies.length > 1 && (
            <select
              aria-label="Filter by agency"
              value={agencyFilter}
              onChange={(e) => {
                setHasInteracted(true);
                setAgencyFilter((e.currentTarget as HTMLSelectElement).value);
                setVisibleCount(24);
              }}
              class="select select-bordered select-sm loc-select"
            >
              <option value="ALL">All agencies</option>
              {availableAgencies.map((ag) => (
                <option key={ag.slug} value={ag.slug}>
                  {ag.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <div class="wg-panel loc-empty">
          <p class="loc-empty-title">
            No stations in {city} match {query ? `"${query}"` : 'this filter'}.
          </p>
          <p class="wg-muted">
            WaitGrade covers fixed-route rail, metro, light rail, BRT, and ferry
            stations (local city buses are excluded).{' '}
            <a href="/agencies" class="link">
              Supported agencies
            </a>
          </p>
        </div>
      ) : (
        <div ref={gridRef} class="loc-grid">
          {visible.map((st) => (
            <StationCard
              key={st.slug}
              station={st}
              showCity={false}
              showCuratedPill={false}
              footerAction="View board"
            />
          ))}
        </div>
      )}

      {filtered.length > visibleCount && (
        <div class="loc-more-row">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            onClick={() => {
              setHasInteracted(true);
              const prevCount = visibleCount;
              if (prevCount + 24 >= filtered.length) {
                pendingRevealStartRef.current = prevCount;
              }
              setVisibleCount((c) => c + 24);
            }}
          >
            {(() => {
              const remaining = filtered.length - visibleCount;
              return remaining <= 24
                ? `Show ${remaining} remaining`
                : `+24 more (${remaining} remaining)`;
            })()}
          </button>
        </div>
      )}

      {filtered.length > 0 && (
        <DataExportBar
          items={[
            {
              format: 'csv',
              label: 'CSV',
              onClick: () => {
                const csv = buildStationDirectoryCsv(filtered);
                triggerFileDownload(
                  csv,
                  `waitgrade-${slugifyCity(city)}-stations.csv`,
                  'text/csv;charset=utf-8',
                );
              },
            },
          ]}
        />
      )}
    </div>
  );
}
