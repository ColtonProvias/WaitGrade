import {useMemo, useState} from 'preact/hooks';
import {scoreStationSearch} from '../core/search.js';
import type {SiteIndex} from '../core/types.js';
import {modePillHtml} from '../design-system/icons.js';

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

  const availableModes = useMemo(() => {
    const set = new Set<string>();
    for (const st of stations) {
      for (const m of st.modes) {
        set.add(m === 'HSR' ? 'RAIL' : m);
      }
    }
    return ['ALL', ...Array.from(set)];
  }, [stations]);

  const q = query.trim();

  const filtered = useMemo(() => {
    const scored = [...stations]
      .filter((st) => {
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
  const modeLabel = (m: string) => {
    if (m === 'ALL') {
      return 'All';
    }
    if (m === 'RAIL') {
      return 'Rail';
    }
    if (m === 'METRO') {
      return 'Subway';
    }
    if (m === 'LRT') {
      return 'Light Rail';
    }
    if (m === 'FERRY') {
      return 'Ferry';
    }
    return m;
  };

  return (
    <div class="loc-dir">
      <div class="dir-controls">
        <div class="dir-search-wrap">
          <input
            type="search"
            class="dir-search"
            value={query}
            onInput={(e) => {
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
                setQuery('');
                setVisibleCount(24);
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
                  setModeFilter(m);
                  setVisibleCount(24);
                }}
              >
                {modeLabel(m)}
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
        <div class="station-dir-grid">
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
                <span class="station-dir-cta">View board →</span>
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
            onClick={() => setVisibleCount((c) => c + 24)}
          >
            +24 more ({filtered.length - visibleCount} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
