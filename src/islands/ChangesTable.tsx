import {
  SortableTable,
  type SortState,
  type SortableColumn,
} from '../components/ui/SortableTable.tsx';
import {renderGradeTileHtml} from '../design-system/grade-tile.js';

/** Normalized row rendered inside `ChangesTable`. */
export interface ChangeTableRow {
  readonly id: string;
  readonly date: string;
  readonly kindLabel: string;
  readonly kindTone: 'up' | 'down' | 'remove' | 'neutral';
  readonly entityLabel: string;
  readonly entityHref: string;
  readonly detail: string;
  readonly periodLabel: 'Weekday' | 'Weekend' | 'Daily' | '';
  readonly before?: string | null;
  readonly after?: string | null;
  readonly before247?: boolean;
  readonly after247?: boolean;
  readonly agencies: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly href: string;
  }>;
  readonly citation: string;
}

/** Appends a plain-language trigger label for WaitGrade-driven updates. */
export function withTriggerLabel(base: string, trigger?: string): string {
  const lbl =
    trigger === 'spec-update'
      ? 'Grading method update'
      : trigger === 'config-update'
        ? 'Feed config update'
        : trigger === 'compiler-update'
          ? 'Data processing update'
          : null;
  return lbl ? `${base} · ${lbl}` : base;
}

/** Maps a changelog period code (`wd`/`we`/`daily`) to a rider-facing label. */
export function periodLabelWord(
  period?: string,
): 'Weekday' | 'Weekend' | 'Daily' | '' {
  if (period === 'wd') {
    return 'Weekday';
  }
  if (period === 'we') {
    return 'Weekend';
  }
  if (period === 'daily') {
    return 'Daily';
  }
  return '';
}

/** Props for the responsive hairline `/changes` table and mobile cards. */
export interface ChangesTableProps {
  readonly rows: readonly ChangeTableRow[];
  readonly sort: SortState;
  readonly onSortChange: (next: SortState) => void;
  readonly copiedId: string | null;
  readonly onCopyCitation: (id: string, text: string) => void;
}

function GradeShiftCell({
  periodLabel,
  before,
  after,
  before247,
  after247,
}: {
  readonly periodLabel: ChangeTableRow['periodLabel'];
  readonly before?: string | null;
  readonly after?: string | null;
  readonly before247?: boolean;
  readonly after247?: boolean;
}) {
  if (!before && !after) {
    return <span class="chg-muted">—</span>;
  }
  const bHtml = renderGradeTileHtml(before ?? '—', {
    size: 20,
    is247: Boolean(before && before !== '—' && before247),
  });
  const aHtml = renderGradeTileHtml(after ?? '—', {
    size: 20,
    is247: Boolean(after && after !== '—' && after247),
  });
  return (
    <div class="chg-shift-cell">
      {periodLabel && <span class="chg-period-lbl">{periodLabel}</span>}
      <span class="chg-shift-pair">
        <span dangerouslySetInnerHTML={{__html: bHtml}} />
        <span aria-hidden="true" class="chg-shift-arrow">
          →
        </span>
        <span dangerouslySetInnerHTML={{__html: aHtml}} />
      </span>
    </div>
  );
}

/** Accessible hairline sortable table (desktop) + zero-divider cards (mobile) for `/changes`. */
export function ChangesTable({
  rows,
  sort,
  onSortChange,
  copiedId,
  onCopyCitation,
}: ChangesTableProps) {
  const columns: ReadonlyArray<SortableColumn<ChangeTableRow>> = [
    {
      key: 'date',
      label: 'Date',
      sortable: true,
      defaultDir: 'desc',
      cellClassName: 'mono chg-nowrap',
      renderCell: (row) => row.date,
    },
    {
      key: 'kind',
      label: 'Change',
      sortable: true,
      defaultDir: 'asc',
      renderCell: (row) => (
        <span class={`changes-kind-pill is-${row.kindTone}`}>
          {row.kindLabel}
        </span>
      ),
    },
    {
      key: 'agency',
      label: 'Agency',
      sortable: true,
      defaultDir: 'asc',
      renderCell: (row) => (
        <span class="chg-agencies">
          {row.agencies.map((ag, idx) => (
            <span key={ag.key}>
              {idx > 0 && <span aria-hidden="true"> · </span>}
              <a href={ag.href} class="chg-agency-link">
                {ag.label}
              </a>
            </span>
          ))}
        </span>
      ),
    },
    {
      key: 'entity',
      label: 'Line / Station',
      sortable: true,
      defaultDir: 'asc',
      renderCell: (row) => (
        <div class="chg-entity-cell">
          <a href={row.entityHref} class="chg-entity-link">
            {row.entityLabel}
          </a>
          {row.detail && <div class="chg-entity-detail">{row.detail}</div>}
        </div>
      ),
    },
    {
      key: 'shift',
      label: 'Grade shift',
      sortable: false,
      renderCell: (row) => (
        <GradeShiftCell
          periodLabel={row.periodLabel}
          before={row.before}
          after={row.after}
          before247={row.before247}
          after247={row.after247}
        />
      ),
    },
    {
      key: 'action',
      label: 'Cite',
      align: 'right',
      sortable: false,
      renderCell: (row) => (
        <button
          type="button"
          class="btn btn-outline btn-xs"
          onClick={() => onCopyCitation(row.id, row.citation)}
        >
          {copiedId === row.id ? 'Copied ✓' : 'Copy'}
        </button>
      ),
    },
  ];

  return (
    <div class="chg-results">
      <div class="chg-desktop-only">
        <SortableTable
          rows={rows}
          columns={columns}
          getRowKey={(row) => row.id}
          sort={sort}
          onSortChange={onSortChange}
          caption="Recent schedule and WaitGrade changes"
        />
      </div>

      <div class="wg-mcard-list chg-mobile-only">
        {rows.map((row) => (
          <div key={row.id} class="wg-mcard">
            <div class="wg-mcard-head">
              <span class={`changes-kind-pill is-${row.kindTone}`}>
                {row.kindLabel}
              </span>
              <span class="mono chg-muted">{row.date}</span>
            </div>
            <div class="wg-mcard-title chg-mcard-title">
              <a href={row.entityHref}>{row.entityLabel}</a>
              <div class="wg-mcard-meta">
                {row.agencies.map((ag, idx) => (
                  <span key={ag.key}>
                    {idx > 0 && <span aria-hidden="true"> · </span>}
                    <a href={ag.href} class="chg-agency-link">
                      {ag.label}
                    </a>
                  </span>
                ))}
                {row.detail && <span> · {row.detail}</span>}
              </div>
            </div>
            <div class="chg-mcard-foot">
              {(row.before || row.after) && (
                <GradeShiftCell
                  periodLabel={row.periodLabel}
                  before={row.before}
                  after={row.after}
                  before247={row.before247}
                  after247={row.after247}
                />
              )}
              <button
                type="button"
                class="btn btn-outline btn-xs"
                onClick={() => onCopyCitation(row.id, row.citation)}
              >
                {copiedId === row.id ? 'Copied ✓' : 'Copy citation'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
