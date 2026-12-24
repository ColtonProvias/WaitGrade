import {useEffect, useId, useRef, useState} from 'preact/hooks';
import './FilterCheckboxDropdown.css';

/** One selectable checkbox item in `FilterCheckboxDropdown`. */
export interface FilterDropdownOption {
  readonly value: string;
  readonly label: string;
  readonly count?: number;
  readonly swatchColor?: string;
}

/** Props for the compact DaisyUI `FilterCheckboxDropdown`. */
export interface FilterCheckboxDropdownProps {
  label: string;
  options: readonly FilterDropdownOption[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  className?: string;
}

/** Compact DaisyUI checkbox dropdown filter with Escape & click-outside close. */
export function FilterCheckboxDropdown({
  label,
  options,
  selected,
  onChange,
  className,
}: FilterCheckboxDropdownProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const toggleValue = (val: string) => {
    const next = new Set(selected);
    if (next.has(val)) {
      next.delete(val);
    } else {
      next.add(val);
    }
    onChange(next);
  };

  const count = selected.size;
  const cls = ['wg-filter-dropdown', className].filter(Boolean).join(' ');

  return (
    <div ref={rootRef} class={cls}>
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        class={`btn btn-sm gap-1.5 ${count > 0 ? 'btn-primary' : 'btn-outline'}`}
      >
        <span>{count > 0 ? `${label} (${count})` : label}</span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class={`wg-filter-dropdown-caret${open ? ' is-open' : ''}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div
          id={menuId}
          role="group"
          aria-label={`${label} options`}
          class="wg-filter-dropdown-menu"
        >
          <div class="wg-filter-dropdown-head">
            <span class="wg-filter-dropdown-title">{label}</span>
            <button
              type="button"
              onClick={() => onChange(new Set())}
              disabled={count === 0}
              class="btn btn-ghost btn-xs wg-filter-dropdown-clear"
            >
              All / Clear
            </button>
          </div>
          <div class="wg-filter-dropdown-list">
            {options.map((opt) => {
              const checked = selected.has(opt.value);
              return (
                <label key={opt.value} class="wg-filter-dropdown-item">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-sm"
                    checked={checked}
                    onChange={() => toggleValue(opt.value)}
                  />
                  {opt.swatchColor && (
                    <span
                      class="wg-filter-dropdown-swatch"
                      style={
                        {
                          '--swatch-color': opt.swatchColor,
                        } as Record<string, string>
                      }
                      aria-hidden="true"
                    />
                  )}
                  <span class="wg-filter-dropdown-label">{opt.label}</span>
                  {opt.count !== undefined && (
                    <span class="wg-filter-dropdown-count">{opt.count}</span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
