import {useMemo, useState} from 'preact/hooks';
import {
  type SortState,
  SortableTable,
} from '../components/ui/SortableTable.tsx';
import {canonicalStationHref} from '../core/entity-links.js';
import {displayGradeRank, shouldCondenseDaily} from '../core/tiers.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import './AgencyStationsTab.css';

/** Minimal station entry passed from the agency Astro route to the Stations tab. */
export interface AgencyStationRow {
  readonly slug: string;
  readonly name: string;
  readonly city: string;
  readonly destinationCount: number;
  readonly wdGrade: string;
  readonly weGrade: string;
  readonly wd247?: boolean;
  readonly we247?: boolean;
}

/** Props for the agency Stations tab table and mobile card list. */
export interface AgencyStationsTabProps {
  readonly agencyName: string;
  readonly stations: readonly AgencyStationRow[];
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});
}

/**
 * Interactive sortable Stations directory for a single transit agency,
 * pairing an accessible desktop table with zero-divider mobile cards.
 */
export function AgencyStationsTab({
  agencyName,
  stations,
}: AgencyStationsTabProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>({col: 'name', dir: 'asc'});

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return stations;
    }
    return stations.filter(
      (st) =>
        st.name.toLowerCase().includes(q) || st.city.toLowerCase().includes(q),
    );
  }, [stations, query]);

  const sorted = useMemo(() => {
    const copy = [...filtered];
    const dir = sort.dir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      if (sort.col === 'grade') {
        return (
          (displayGradeRank(b.wdGrade, Boolean(b.wd247)) -
            displayGradeRank(a.wdGrade, Boolean(a.wd247))) *
            dir ||
          (displayGradeRank(b.weGrade, Boolean(b.we247)) -
            displayGradeRank(a.weGrade, Boolean(a.we247))) *
            dir ||
          compareText(a.name, b.name)
        );
      }
      if (sort.col === 'city') {
        return compareText(a.city, b.city) * dir || compareText(a.name, b.name);
      }
      if (sort.col === 'destinations') {
        return (
          (a.destinationCount - b.destinationCount) * dir ||
          compareText(a.name, b.name)
        );
      }
      return compareText(a.name, b.name) * dir;
    });
    return copy;
  }, [filtered, sort]);

  if (stations.length === 0) {
    return (
      <div class="ag-empty">
        <p class="ag-empty-title">No stations listed.</p>
        <p class="wg-muted">
          Station-level pages are not available for {agencyName} in this
          snapshot.
        </p>
      </div>
    );
  }

  return (
    <div class="ag-stations-tab wg-stack wg-stack--sm">
      {stations.length >= 20 && (
        <div class="ag-station-filter no-print">
          <input
            type="search"
            class="input input-bordered input-sm ag-station-search"
            aria-label={`Filter ${agencyName} stations`}
            placeholder={`Filter ${stations.length.toLocaleString()} stations by name or city...`}
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
        </div>
      )}

      <div class="ag-table-wrap">
        <SortableTable
          rows={sorted}
          sort={sort}
          onSortChange={setSort}
          getRowKey={(st) => st.slug}
          caption={`Stations served by ${agencyName}`}
          columns={[
            {
              key: 'name',
              label: 'Station',
              sortable: true,
              renderCell: (st) => (
                <a
                  href={canonicalStationHref(st.slug)}
                  class="agency-line-title"
                >
                  {st.name}
                </a>
              ),
            },
            {
              key: 'city',
              label: 'City',
              sortable: true,
              renderCell: (st) => (
                <span class="ag-station-city">{st.city || '—'}</span>
              ),
            },
            {
              key: 'grade',
              label: 'Grade',
              sortable: true,
              defaultDir: 'desc',
              renderCell: (st) => (
                <span
                  dangerouslySetInnerHTML={{
                    __html: renderGradePairHtml({
                      wd: st.wdGrade,
                      we: st.weGrade,
                      wd247: st.wd247,
                      we247: st.we247,
                      size: 20,
                      condense: shouldCondenseDaily(
                        st.wdGrade,
                        st.weGrade,
                        st.wd247,
                        st.we247,
                      ),
                      fixedWidth: true,
                    }),
                  }}
                />
              ),
            },
            {
              key: 'destinations',
              label: 'Destinations',
              align: 'right',
              sortable: true,
              defaultDir: 'desc',
              renderCell: (st) => (
                <span class="mono ag-num">
                  {st.destinationCount.toLocaleString()}
                </span>
              ),
            },
          ]}
          emptyState={
            <p class="ag-note">
              No stations matched &ldquo;{query.trim()}&rdquo;.
            </p>
          }
        />
      </div>

      <div class="ag-mobile-list wg-mcard-list">
        {sorted.length === 0 ? (
          <p class="ag-note">
            No stations matched &ldquo;{query.trim()}&rdquo;.
          </p>
        ) : (
          sorted.map((st) => (
            <article key={st.slug} class="wg-mcard">
              <div class="wg-mcard-head">
                <div class="wg-mcard-title">
                  <a href={canonicalStationHref(st.slug)}>{st.name}</a>
                  {st.city && <div class="wg-mcard-meta">{st.city}</div>}
                </div>
                <span
                  dangerouslySetInnerHTML={{
                    __html: renderGradePairHtml({
                      wd: st.wdGrade,
                      we: st.weGrade,
                      wd247: st.wd247,
                      we247: st.we247,
                      size: 20,
                      condense: shouldCondenseDaily(
                        st.wdGrade,
                        st.weGrade,
                        st.wd247,
                        st.we247,
                      ),
                      fixedWidth: true,
                    }),
                  }}
                />
              </div>
              <div class="wg-mcard-stats">
                <span class="wg-stat-vf">
                  <span class="wg-stat-vf-value">
                    {st.destinationCount.toLocaleString()}
                  </span>
                  <span class="wg-stat-vf-label">destinations</span>
                </span>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
