import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {scoreStationSearch} from '../core/search.js';
import type {SiteIndex} from '../core/types.js';
import {modePillHtml} from '../design-system/icons.js';
import {
  modeFilterShortLabel,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from './mode-filter.js';

/** Props for the interactive station list on a city location page. */
export interface LocationStationListProps {
  city: string;
  citySlug: string;
  stations: SiteIndex['stations'];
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

  const q = query.trim();

  const filtered = useMemo(() => {
    const scored = [...stations]
      .filter((st) => stationMatchesModeFilter(st.modes, modeFilter))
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
        a.st.name.localeCompare(b.st.name)
      );
    });

    return scored.map((entry) => entry.st);
  }, [stations, q, modeFilter]);

  const visible = filtered.slice(0, visibleCount);

  useEffect(() => {
    const revealStart = pendingRevealStartRef.current;
    if (revealStart === null) {
      return;
    }
    pendingRevealStartRef.current = null;
    const cards = gridRef.current?.querySelectorAll('a.station-dir-card');
    const target = cards?.[revealStart] as HTMLElement | undefined;
    target?.focus();
  }, [visible.length]);

  const liveStatus = hasInteracted
    ? `Showing ${visible.length} of ${filtered.length} stations in ${city}.`
    : '';

  return (
    <div class="loc-dir">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      <div class="dir-controls">
        <div class="dir-search-wrap">
          <input
            ref={searchInputRef}
            type="search"
            class="dir-search"
            value={query}
            onInput={(e) => {
              setHasInteracted(true);
              setQuery((e.target as HTMLInputElement).value);
              setVisibleCount(24);
            }}
            placeholder={`Filter ${stations.length} stations in ${city} by name, code, or line...`}
            aria-label={`Search stations in ${city}`}
          />
          {query && (
            <button
              type="button"
              class="dir-clear"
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
        {availableModes.length > 2 && (
          <div class="dir-filter-row" role="group" aria-label="Filter by mode">
            {availableModes.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={modeFilter === m}
                class={`dir-chip${modeFilter === m ? ' is-active' : ''}`}
                onClick={() => {
                  setHasInteracted(true);
                  setModeFilter(m);
                  setVisibleCount(24);
                }}
              >
                {modeFilterShortLabel(m)}
              </button>
            ))}
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <div class="empty-state">
          No stations in {city} match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div ref={gridRef} class="station-dir-grid">
          {visible.map((st) => (
            <a
              key={st.slug}
              href={`/station/${st.slug}`}
              class="station-dir-card"
            >
              <div class="station-dir-top">
                <div class="station-dir-title-wrap">
                  <strong class="station-dir-name">{st.name}</strong>
                  <span class="station-code-pill">{st.code}</span>
                </div>
                <span
                  class="station-dir-modes"
                  dangerouslySetInnerHTML={{
                    __html: st.modes.map((m) => modePillHtml(m)).join(''),
                  }}
                />
              </div>
              <div class="station-dir-loc">{st.services.join(' · ')}</div>
              <div class="station-dir-foot">
                <span>
                  {st.weekdayTrips > 0
                    ? `${st.weekdayTrips.toLocaleString()} WD trains`
                    : `${st.destinationCount} destinations`}
                </span>
                <span class="station-dir-cta">
                  View board <span aria-hidden="true">→</span>
                </span>
              </div>
            </a>
          ))}
        </div>
      )}

      {filtered.length > visibleCount && (
        <div class="dir-more-row">
          <button
            type="button"
            class="dir-more-btn"
            onClick={() => {
              setHasInteracted(true);
              const prevCount = visibleCount;
              if (prevCount + 24 >= filtered.length) {
                pendingRevealStartRef.current = prevCount;
              }
              setVisibleCount((c) => c + 24);
            }}
          >
            +24 more ({filtered.length - visibleCount} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
