import {useEffect, useMemo, useRef, useState} from 'preact/hooks';
import {slugifyCity} from '../core/config-types.js';
import {buildStationDirectoryCsv, triggerFileDownload} from '../core/export.js';
import {normalizeSearchText, scoreStationSearch} from '../core/search.js';
import {shouldCondenseDaily} from '../core/tiers.js';
import type {SiteIndex} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {modePillHtml} from '../design-system/icons.js';
import {modeNounsForModes} from '../design-system/tokens.js';
import {
  modeFilterShortLabel,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from './mode-filter.js';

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
            placeholder={`Filter ${stations.length} ${city} stations...`}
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
        <div class="dir-filter-bar">
          {availableModes.length > 2 && (
            <div
              class="dir-filter-row"
              role="group"
              aria-label="Filter by mode"
            >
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
          <div class="dir-secondary-actions">
            {availableAgencies.length > 1 && (
              <select
                aria-label="Filter by agency"
                value={agencyFilter}
                onChange={(e) => {
                  setHasInteracted(true);
                  setAgencyFilter((e.currentTarget as HTMLSelectElement).value);
                  setVisibleCount(24);
                }}
                class="explore-sort-select"
              >
                <option value="ALL">All agencies</option>
                {availableAgencies.map((ag) => (
                  <option key={ag.slug} value={ag.slug}>
                    {ag.label}
                  </option>
                ))}
              </select>
            )}
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const csv = buildStationDirectoryCsv(filtered);
                  triggerFileDownload(
                    csv,
                    `waitgrade-${slugifyCity(city)}-stations.csv`,
                    'text/csv;charset=utf-8',
                  );
                }}
                class="sb-text-btn"
              >
                Export CSV
              </button>
            )}
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <div class="empty-state">
          <p>
            No stations in {city} match {query ? `"${query}"` : 'this filter'}.
          </p>
          <p class="empty-state-note">
            WaitGrade covers fixed-route rail, metro, light rail, BRT, and ferry
            stations (local city buses are excluded).{' '}
            <a href="/agencies" class="link">
              Supported agencies
            </a>
          </p>
        </div>
      ) : (
        <div ref={gridRef} class="station-dir-grid">
          {visible.map((st) => {
            const nouns = modeNounsForModes(st.modes);
            const hasGrades = Boolean(st.wdGrade && st.weGrade);
            const weekendTrips = st.weekendTrips ?? 0;
            return (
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
                  {hasGrades && st.wdGrade && st.weGrade ? (
                    <span
                      class="island-shrink-0"
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: st.wdGrade,
                          we: st.weGrade,
                          size: 'micro',
                          lockup: 'none',
                          condense: shouldCondenseDaily(st.wdGrade, st.weGrade),
                          width: 'slim',
                        }),
                      }}
                    />
                  ) : (
                    <span
                      class="station-dir-modes"
                      dangerouslySetInnerHTML={{
                        __html: st.modes.map((m) => modePillHtml(m)).join(''),
                      }}
                    />
                  )}
                </div>
                <div class="station-dir-loc">{st.services.join(' · ')}</div>
                <div class="station-dir-foot">
                  <div class="explore-station-modes">
                    {st.modes.map((m) => (
                      <span
                        key={m}
                        dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                      />
                    ))}
                    <span>
                      {st.weekdayTrips > 0
                        ? `${st.weekdayTrips.toLocaleString()} WD ${nouns.plural}`
                        : weekendTrips > 0
                          ? `Weekends only · ${weekendTrips.toLocaleString()} WE ${weekendTrips === 1 ? nouns.singular : nouns.plural}`
                          : `${st.destinationCount} ${st.destinationCount === 1 ? 'destination' : 'destinations'}`}
                    </span>
                  </div>
                  <span class="station-dir-cta">
                    View board <span aria-hidden="true">→</span>
                  </span>
                </div>
              </a>
            );
          })}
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
            {(() => {
              const remaining = filtered.length - visibleCount;
              return remaining <= 24
                ? `Show ${remaining} remaining`
                : `+24 more (${remaining} remaining)`;
            })()}
          </button>
        </div>
      )}
    </div>
  );
}
