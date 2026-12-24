import type {ComponentChildren} from 'preact';
import './SortableTable.css';

/** Sort direction for `SortableTable`. */
export type SortDirection = 'asc' | 'desc';

/** Active sort column and direction for `SortableTable`. */
export interface SortState {
  readonly col: string;
  readonly dir: SortDirection;
}

/** Column definition for `SortableTable`. */
export interface SortableColumn<T> {
  readonly key: string;
  readonly label: string;
  readonly align?: 'left' | 'right';
  readonly sortable?: boolean;
  readonly defaultDir?: SortDirection;
  readonly headerClassName?: string;
  readonly cellClassName?: string;
  readonly width?: string;
  readonly renderCell: (row: T, index: number) => ComponentChildren;
}

/** Props for the accessible hairline `SortableTable` component. */
export interface SortableTableProps<T> {
  readonly rows: readonly T[];
  readonly columns: ReadonlyArray<SortableColumn<T>>;
  readonly getRowKey: (row: T, index: number) => string;
  readonly sort?: SortState;
  readonly onSortChange?: (next: SortState) => void;
  readonly caption?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly rowClassName?: (row: T, index: number) => string | undefined;
  readonly dense?: boolean;
  readonly emptyState?: ComponentChildren;
}

/** Returns the next `SortState` when a column header button is activated. */
export function nextSortState(
  current: SortState | undefined,
  col: string,
  defaultDir: SortDirection = 'asc',
): SortState {
  if (current && current.col === col) {
    return {col, dir: current.dir === 'asc' ? 'desc' : 'asc'};
  }
  return {col, dir: defaultDir};
}

function SortIcon({
  active,
  dir,
}: {
  readonly active: boolean;
  readonly dir?: SortDirection;
}) {
  if (!active) {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="wg-sort-icon"
      >
        <path d="M3.5 4.75L6 2.25l2.5 2.5" />
        <path d="M3.5 7.25L6 9.75l2.5-2.5" />
      </svg>
    );
  }
  if (dir === 'asc') {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="currentColor"
        aria-hidden="true"
        class="wg-sort-icon"
      >
        <path d="M6 2.5L10 8H2L6 2.5Z" />
      </svg>
    );
  }
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
      class="wg-sort-icon"
    >
      <path d="M6 9.5L2 4H10L6 9.5Z" />
    </svg>
  );
}

/** Accessible hairline sortable table with `aria-sort` and keyboard header buttons. */
export function SortableTable<T>({
  rows,
  columns,
  getRowKey,
  sort,
  onSortChange,
  caption,
  ariaLabel,
  className,
  rowClassName,
  dense = false,
  emptyState,
}: SortableTableProps<T>) {
  const tableCls = ['wg-sortable-table', dense ? 'is-dense' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <div class="wg-sortable-table-wrap">
      <table class={tableCls} aria-label={caption ? undefined : ariaLabel}>
        {caption && <caption class="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((col) => {
              const isSortable = Boolean(col.sortable && onSortChange);
              const isActive = isSortable && sort?.col === col.key;
              const ariaSort = isSortable
                ? isActive
                  ? sort?.dir === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
                : undefined;
              const thCls = [
                col.align === 'right' ? 'is-num' : '',
                col.headerClassName ?? '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={ariaSort}
                  class={thCls || undefined}
                  style={col.width ? {width: col.width} : undefined}
                >
                  {isSortable ? (
                    <button
                      type="button"
                      class="wg-sort-btn"
                      data-active={isActive ? 'true' : 'false'}
                      data-sort-col={col.key}
                      onClick={() =>
                        onSortChange?.(
                          nextSortState(sort, col.key, col.defaultDir),
                        )
                      }
                    >
                      <span>{col.label}</span>
                      <SortIcon
                        active={isActive}
                        dir={isActive ? sort?.dir : undefined}
                      />
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && emptyState ? (
            <tr>
              <td colSpan={columns.length}>{emptyState}</td>
            </tr>
          ) : (
            rows.map((row, idx) => (
              <tr
                key={getRowKey(row, idx)}
                class={rowClassName?.(row, idx) || undefined}
              >
                {columns.map((col) => {
                  const tdCls = [
                    col.align === 'right' ? 'is-num' : '',
                    col.cellClassName ?? '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <td key={col.key} class={tdCls || undefined}>
                      {col.renderCell(row, idx)}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
