import './SegmentedControl.css';

/** One segment option rendered inside `SegmentedControl`. */
export interface SegmentedOption {
  readonly value: string;
  readonly label: string;
  readonly count?: number;
  readonly disabled?: boolean;
}

/** Props for the pure DaisyUI `SegmentedControl`. */
export interface SegmentedControlProps {
  ariaLabel: string;
  options: readonly SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

/** Pure DaisyUI v5 segmented control using `join` + `btn btn-sm join-item`. */
export function SegmentedControl({
  ariaLabel,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps) {
  const cls = ['join wg-segmented', className].filter(Boolean).join(' ');
  return (
    <div role="group" aria-label={ariaLabel} class={cls}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={opt.disabled}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            class={`btn btn-sm join-item ${active ? 'btn-primary' : 'btn-outline'}`}
          >
            {opt.label}
            {opt.count !== undefined && (
              <span class="wg-segmented-count">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
