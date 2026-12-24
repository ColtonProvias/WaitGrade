import './DataExportBar.css';

/** Supported data export formats for `DataExportBar`. */
export type DataExportFormat = 'rss' | 'json' | 'csv';

/** One export link or action button rendered inside `DataExportBar`. */
export interface DataExportItem {
  readonly format: DataExportFormat;
  readonly label?: string;
  readonly href?: string;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly download?: string | boolean;
}

/** Props for the uniform bottom `DataExportBar`. */
export interface DataExportBarProps {
  items: readonly DataExportItem[];
  leadText?: string;
  className?: string;
}

const DEFAULT_LABELS: Record<DataExportFormat, string> = {
  rss: 'RSS',
  json: 'JSON',
  csv: 'CSV',
};

function ExportIcon({format}: {format: DataExportFormat}) {
  if (format === 'rss') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <circle cx="3.5" cy="12.5" r="1.2" fill="currentColor" stroke="none" />
        <path d="M2.5 8a5.5 5.5 0 0 1 5.5 5.5" />
        <path d="M2.5 3.5a10 10 0 0 1 10 10" />
      </svg>
    );
  }
  if (format === 'json') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 2.5C4.5 2.5 4.5 3.5 4.5 5v1.5C4.5 7.5 3.5 8 2.5 8c1 0 2 .5 2 1.5V11c0 1.5 0 2.5 1.5 2.5" />
        <path d="M10 2.5c1.5 0 1.5 1 1.5 2.5v1.5c0 1 1 1.5 2 1.5-1 0-2 .5-2 1.5V11c0 1.5 0 2.5-1.5 2.5" />
      </svg>
    );
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
      <line x1="2" y1="6.2" x2="14" y2="6.2" />
      <line x1="2" y1="9.8" x2="14" y2="9.8" />
      <line x1="6.5" y1="6.2" x2="6.5" y2="13.5" />
    </svg>
  );
}

/** Uniform bottom data export bar with crisp 14px inline SVG icons. */
export function DataExportBar({
  items,
  leadText,
  className,
}: DataExportBarProps) {
  const cls = ['wg-export-bar no-print', className].filter(Boolean).join(' ');
  return (
    <div class={cls}>
      {leadText && <span class="wg-export-bar-lead">{leadText}</span>}
      <div class="wg-export-bar-actions">
        {items.map((item) => {
          const text = item.label ?? DEFAULT_LABELS[item.format];
          if (item.href) {
            return (
              <a
                key={`${item.format}-${text}`}
                href={item.href}
                download={item.download}
                aria-label={item.ariaLabel}
                class="btn btn-outline btn-sm gap-1.5"
              >
                <ExportIcon format={item.format} />
                {text}
              </a>
            );
          }
          return (
            <button
              key={`${item.format}-${text}`}
              type="button"
              onClick={item.onClick}
              aria-label={item.ariaLabel}
              class="btn btn-outline btn-sm gap-1.5"
            >
              <ExportIcon format={item.format} />
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}
