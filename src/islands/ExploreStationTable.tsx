import {
  SortableTable,
  type SortState,
  type SortableColumn,
} from '../components/ui/SortableTable.tsx';
import {canonicalStationHref} from '../core/entity-links.js';
import type {FeedMetaEntry, SiteIndex} from '../core/types.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';

type ExploreStation = SiteIndex['stations'][number];

interface AgencyLinkItem {
  readonly label: string;
  readonly href: string | null;
}

/** Props for the responsive `/explore` station table and mobile card list. */
export interface ExploreStationTableProps {
  readonly stations: readonly ExploreStation[];
  readonly sort: SortState;
  readonly onSortChange: (next: SortState) => void;
  readonly feedMeta?: Record<string, FeedMetaEntry>;
  readonly agencyEntityIds?: Record<string, string>;
}

/** Maps a WaitGrade letter grade string to a numeric rank for sorting. */
export function gradeSortRank(grade: string | null | undefined): number {
  const ch = (grade ?? '').trim().charAt(0).toUpperCase();
  if (ch === 'A') {
    return 5;
  }
  if (ch === 'B') {
    return 4;
  }
  if (ch === 'C') {
    return 3;
  }
  if (ch === 'D') {
    return 2;
  }
  if (ch === 'F') {
    return 1;
  }
  return 0;
}

function slugKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveStationAgencyLinks(
  station: ExploreStation,
  feedMeta?: Record<string, FeedMetaEntry>,
  agencyEntityIds?: Record<string, string>,
): AgencyLinkItem[] {
  const links: AgencyLinkItem[] = [];
  const seen = new Set<string>();
  const feedIds = (station.feeds ?? []).filter((fid) => fid !== 'curated');

  if (feedIds.length > 0) {
    for (let i = 0; i < feedIds.length; i++) {
      const fid = feedIds[i];
      const fallbackSvc =
        station.services.find((s) => slugKey(s) === slugKey(fid)) ??
        (feedIds.length === 1 && station.services.length === 1
          ? station.services[0]
          : undefined);
      const label =
        feedMeta?.[fid]?.name ??
        fallbackSvc ??
        fid.replace(/[-_]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
      const entityId =
        agencyEntityIds?.[fid] ?? agencyEntityIds?.[slugKey(fid)];
      const href = entityId ? `/agency/${encodeURIComponent(entityId)}` : null;
      const dedupeKey = href ?? label.toLowerCase();
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        links.push({label, href});
      }
    }
    return links;
  }

  for (const svc of station.services) {
    const key = slugKey(svc);
    const entityId = agencyEntityIds?.[key];
    const href = entityId ? `/agency/${encodeURIComponent(entityId)}` : null;
    const dedupeKey = href ?? svc.toLowerCase();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      links.push({label: svc, href});
    }
  }
  return links;
}

function AgencyLinksInline({
  items,
}: {
  readonly items: readonly AgencyLinkItem[];
}) {
  if (items.length === 0) {
    return <span class="exp-muted">—</span>;
  }
  return (
    <span class="exp-agency-links">
      {items.map((item, idx) => (
        <span key={`${item.label}-${idx}`}>
          {idx > 0 && <span aria-hidden="true"> · </span>}
          {item.href ? (
            <a href={item.href} class="exp-agency-link">
              {item.label}
            </a>
          ) : (
            <span>{item.label}</span>
          )}
        </span>
      ))}
    </span>
  );
}

/** Responsive hairline sortable station table (desktop) + zero-divider value-first cards (mobile). */
export function ExploreStationTable({
  stations,
  sort,
  onSortChange,
  feedMeta,
  agencyEntityIds,
}: ExploreStationTableProps) {
  const columns: ReadonlyArray<SortableColumn<ExploreStation>> = [
    {
      key: 'alpha',
      label: 'Station',
      sortable: true,
      defaultDir: 'asc',
      renderCell: (st) => (
        <div class="exp-cell-station">
          <a
            href={canonicalStationHref(st.slug)}
            class="exp-station-link explore-station-card"
          >
            {st.name}
          </a>
          {st.city && <div class="exp-cell-sub">{st.city}</div>}
        </div>
      ),
    },
    {
      key: 'agencies',
      label: 'Agency',
      sortable: false,
      renderCell: (st) => (
        <AgencyLinksInline
          items={resolveStationAgencyLinks(st, feedMeta, agencyEntityIds)}
        />
      ),
    },
    {
      key: 'grade',
      label: 'Grade',
      sortable: true,
      defaultDir: 'desc',
      renderCell: (st) => (
        <div
          dangerouslySetInnerHTML={{
            __html: renderGradePairHtml({
              wd: st.wdGrade,
              we: st.weGrade,
              wd247: st.wd247,
              we247: st.we247,
              size: 24,
              condense: true,
              fixedWidth: true,
            }),
          }}
        />
      ),
    },
    {
      key: 'trips',
      label: 'Daily trips',
      align: 'right',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono',
      renderCell: (st) => {
        const wd = st.weekdayTrips ?? 0;
        const we = st.weekendTrips ?? 0;
        if (wd === 0 && we > 0) {
          return (
            <div>
              <div>{we.toLocaleString()} weekend</div>
              <div class="exp-cell-sub">Weekends only</div>
            </div>
          );
        }
        return st.weekdayTrips !== undefined
          ? st.weekdayTrips.toLocaleString()
          : '—';
      },
    },
    {
      key: 'destinations',
      label: 'Destinations',
      align: 'right',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono',
      renderCell: (st) => st.destinationCount.toLocaleString(),
    },
  ];

  return (
    <div class="exp-results">
      <div class="exp-desktop-only">
        <SortableTable
          rows={stations}
          columns={columns}
          getRowKey={(st) => st.slug}
          sort={sort}
          onSortChange={onSortChange}
          caption="Stations directory"
        />
      </div>

      <div class="wg-mcard-list exp-mobile-only">
        {stations.map((st) => {
          const agencyLinks = resolveStationAgencyLinks(
            st,
            feedMeta,
            agencyEntityIds,
          );
          const isWeekendOnly =
            (st.weekdayTrips ?? 0) === 0 && (st.weekendTrips ?? 0) > 0;
          return (
            <div key={st.slug} class="wg-mcard">
              <div class="wg-mcard-head">
                <div class="wg-mcard-title">
                  <a
                    href={canonicalStationHref(st.slug)}
                    class="explore-station-card"
                  >
                    {st.name}
                  </a>
                  <div class="wg-mcard-meta">
                    {st.city && <span>{st.city}</span>}
                    {st.city && agencyLinks.length > 0 && (
                      <span aria-hidden="true"> · </span>
                    )}
                    <AgencyLinksInline items={agencyLinks} />
                  </div>
                </div>
                <div
                  class="exp-mcard-grade"
                  dangerouslySetInnerHTML={{
                    __html: renderGradePairHtml({
                      wd: st.wdGrade,
                      we: st.weGrade,
                      wd247: st.wd247,
                      we247: st.we247,
                      size: 24,
                      condense: true,
                    }),
                  }}
                />
              </div>
              <div class="wg-mcard-stats">
                {isWeekendOnly ? (
                  <span class="wg-stat-vf">
                    <span class="wg-stat-vf-value">
                      {(st.weekendTrips ?? 0).toLocaleString()}
                    </span>
                    <span class="wg-stat-vf-label">Weekends only</span>
                  </span>
                ) : (
                  st.weekdayTrips !== undefined && (
                    <span class="wg-stat-vf">
                      <span class="wg-stat-vf-value">
                        {st.weekdayTrips.toLocaleString()}
                      </span>
                      <span class="wg-stat-vf-label">Daily trips</span>
                    </span>
                  )
                )}
                <span class="wg-stat-vf">
                  <span class="wg-stat-vf-value">
                    {st.destinationCount.toLocaleString()}
                  </span>
                  <span class="wg-stat-vf-label">Destinations</span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
