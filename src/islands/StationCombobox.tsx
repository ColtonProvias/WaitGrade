import type {ComponentChildren, RefObject} from 'preact';
import type {LookupStationOption} from './client-index.js';

/** Props for a single accessible station autocomplete combobox field. */
export interface StationComboboxProps {
  /** DOM element ID for the `<input>` and paired `<label for=...>`. */
  readonly inputId: string;
  /** DOM element ID for the ARIA `listbox` popover container. */
  readonly listId: string;
  /** Option ID prefix (`${optionIdPrefix}-${index}`) referenced by `aria-activedescendant`. */
  readonly optionIdPrefix: string;
  /** Visible field label text (`"From"`, `"To"`, or `"Station"`). */
  readonly label: string;
  /** Accessible `aria-label` assigned to the combobox input. */
  readonly ariaLabel: string;
  /** Input placeholder hint. */
  readonly placeholder: string;
  /** Accessible `aria-label` on the inline clear button. */
  readonly clearAriaLabel: string;
  /** Current text shown in the input box. */
  readonly inputValue: string;
  /** Currently resolved canonical station slug (or `''` when unresolved). */
  readonly selectedSlug: string;
  /** Whether the suggestion popover is currently expanded. */
  readonly open: boolean;
  /** Index of the keyboard-highlighted option row within `suggestions`. */
  readonly activeIdx: number;
  /** Bounded suggestion slice rendered inside the popover. */
  readonly suggestions: readonly LookupStationOption[];
  /** Total count of matching candidates before slicing to `suggestions.length`. */
  readonly totalMatches: number;
  /** Compact variant modifier class suffix (`' is-compact'` or `''`). */
  readonly compactCls: string;
  /** Summary label suffix appended to the truncation hint (e.g. `'stations — keep typing to narrow'`). */
  readonly moreHintSuffix: string;
  /** Resolves the right-aligned agency summary string for a station row. */
  readonly formatAgencyLabel: (station: LookupStationOption) => string;
  /** Custom empty-state content rendered inside the popover when `suggestions` is empty. */
  readonly emptyContent?: ComponentChildren;
  /** Default empty message used when `emptyContent` is omitted. */
  readonly emptyMessage?: string;
  /** Outer wrapper ref used for outside-click dismissal. */
  readonly wrapRef: RefObject<HTMLDivElement | null>;
  /** Input ref exposed to parent submit/clear focus handlers. */
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** Called when focus leaves the wrapper container completely. */
  readonly onBlurOutside: () => void;
  /** Called when the input receives focus. */
  readonly onFocusInput: (e: FocusEvent) => void;
  /** Called when the input is clicked. */
  readonly onClickInput: () => void;
  /** Called on text entry inside the input. */
  readonly onInputText: (val: string) => void;
  /** Called on keyboard navigation events (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`, `Tab`). */
  readonly onKeyDownInput: (e: KeyboardEvent) => void;
  /** Called when the clear (`×`) button is clicked. */
  readonly onClear: () => void;
  /** Called when a user selects a suggestion option row. */
  readonly onSelectStation: (station: LookupStationOption) => void;
  /** Called on pointer hover over an option row to keep `activeIdx` synced. */
  readonly onHighlightIdx: (idx: number) => void;
}

/**
 * Accessible ARIA combobox field with keyboard navigation, outside-blur handling,
 * clear button, and station/agency suggestion popover.
 */
export function StationCombobox({
  inputId,
  listId,
  optionIdPrefix,
  label,
  ariaLabel,
  placeholder,
  clearAriaLabel,
  inputValue,
  selectedSlug,
  open,
  activeIdx,
  suggestions,
  totalMatches,
  compactCls,
  moreHintSuffix,
  formatAgencyLabel,
  emptyContent,
  emptyMessage = 'No matching stations found.',
  wrapRef,
  inputRef,
  onBlurOutside,
  onFocusInput,
  onClickInput,
  onInputText,
  onKeyDownInput,
  onClear,
  onSelectStation,
  onHighlightIdx,
}: StationComboboxProps) {
  const activeDescendantId =
    open && suggestions.length > 0
      ? `${optionIdPrefix}-${Math.min(activeIdx, suggestions.length - 1)}`
      : undefined;

  return (
    <div
      ref={wrapRef}
      class={`lookup-field${compactCls}`}
      onBlur={(e) => {
        const related = e.relatedTarget as Node | null;
        if (wrapRef.current && related && !wrapRef.current.contains(related)) {
          onBlurOutside();
        }
      }}
    >
      <label for={inputId} class="lookup-label">
        {label}
      </label>
      <div class="lookup-input-wrap">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-activedescendant={activeDescendantId}
          autocomplete="off"
          placeholder={placeholder}
          value={inputValue}
          class={`lookup-input${compactCls}`}
          onFocus={onFocusInput}
          onClick={onClickInput}
          onInput={(e) =>
            onInputText((e.currentTarget as HTMLInputElement).value)
          }
          onKeyDown={onKeyDownInput}
        />
        {inputValue && (
          <button
            type="button"
            aria-label={clearAriaLabel}
            onClick={onClear}
            class="lookup-clear-btn"
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>

      {open && (
        <div id={listId} role="listbox" class="lookup-popover">
          {suggestions.length === 0 ? (
            <div class="lookup-empty">{emptyContent ?? emptyMessage}</div>
          ) : (
            <>
              {suggestions.map((st, idx) => {
                const isSelected = st.slug === selectedSlug;
                const isHighlighted = idx === activeIdx;
                const agency = formatAgencyLabel(st);
                return (
                  <button
                    key={st.slug}
                    id={`${optionIdPrefix}-${idx}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    onClick={() => onSelectStation(st)}
                    onMouseEnter={() => onHighlightIdx(idx)}
                    class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                  >
                    <span class="lookup-option-top">
                      <span class="lookup-option-name">{st.name}</span>
                      {agency && (
                        <span class="lookup-option-agency">{agency}</span>
                      )}
                    </span>
                    <span class="lookup-option-meta">
                      <span class="tl-code">
                        {st.code ?? st.slug.toUpperCase()}
                      </span>
                      <span class="lookup-option-loc">{st.location}</span>
                    </span>
                  </button>
                );
              })}
              {totalMatches > suggestions.length && (
                <div class="lookup-more-hint">
                  Showing {suggestions.length} of {totalMatches}{' '}
                  {moreHintSuffix}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
