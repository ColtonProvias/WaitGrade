import type {RefObject} from 'preact';
import {useEffect, useRef} from 'preact/hooks';
import {REGION_META} from '../core/constants.js';
import type {GeoPlaceEntry} from '../core/types.js';
import {
  formatPlaceOptionKind,
  type LookupStationOption,
} from './client-index.js';
import {
  getUnifiedOptionKey,
  type UnifiedLookupOption,
} from './trip-lookup-state.js';

/** Props for the unified `Station or place` ARIA combobox searching both stations and geo places. */
export interface UnifiedPlaceComboboxProps {
  readonly inputId: string;
  readonly listId: string;
  readonly optionIdPrefix: string;
  readonly inputValue: string;
  readonly selectedStationSlug: string;
  readonly open: boolean;
  readonly activeIdx: number;
  readonly suggestions: readonly UnifiedLookupOption[];
  readonly totalMatches: number;
  readonly loading?: boolean;
  readonly formatAgencyLabel: (station: LookupStationOption) => string;
  readonly wrapRef: RefObject<HTMLDivElement | null>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onBlurOutside: () => void;
  readonly onFocusInput: () => void;
  readonly onClickInput: () => void;
  readonly onInputText: (val: string) => void;
  readonly onKeyDownInput: (e: KeyboardEvent) => void;
  readonly onClear: () => void;
  readonly onSelectStation: (station: LookupStationOption) => void;
  readonly onSelectPlace: (place: GeoPlaceEntry) => void;
  readonly onHighlightIdx: (idx: number) => void;
}

/**
 * Accessible ARIA combobox that searches both transit stations and gazetteer places
 * (neighborhoods, ZIP/postal codes, and landmarks) inside one input.
 */
export function UnifiedPlaceCombobox({
  inputId,
  listId,
  optionIdPrefix,
  inputValue,
  selectedStationSlug,
  open,
  activeIdx,
  suggestions,
  totalMatches,
  loading = false,
  formatAgencyLabel,
  wrapRef,
  inputRef,
  onBlurOutside,
  onFocusInput,
  onClickInput,
  onInputText,
  onKeyDownInput,
  onClear,
  onSelectStation,
  onSelectPlace,
  onHighlightIdx,
}: UnifiedPlaceComboboxProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const lastPointerRef = useRef<{
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const safeActiveIdx =
    activeIdx >= 0 && activeIdx < suggestions.length ? activeIdx : -1;
  const activeDescendantId =
    open && safeActiveIdx >= 0
      ? `${optionIdPrefix}-${safeActiveIdx}`
      : undefined;

  useEffect(() => {
    if (!open) {
      lastPointerRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      return;
    }
    const updateHeight = () => {
      const inputEl = inputRef.current;
      const popEl = popoverRef.current;
      if (!inputEl || !popEl) {
        return;
      }
      const vv = window.visualViewport;
      const vpHeight = vv?.height ?? window.innerHeight;
      const vpOffsetTop = vv?.offsetTop ?? 0;
      const rect = inputEl.getBoundingClientRect();
      const spaceBelow = vpHeight + vpOffsetTop - rect.bottom - 12;
      const clamped = Math.max(140, Math.min(280, Math.floor(spaceBelow)));
      popEl.style.setProperty('--popover-max-h', `${clamped}px`);
    };
    updateHeight();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateHeight);
    window.addEventListener('resize', updateHeight);
    return () => {
      vv?.removeEventListener('resize', updateHeight);
      window.removeEventListener('resize', updateHeight);
    };
  }, [open, inputRef]);

  return (
    <div
      ref={wrapRef}
      class="lookup-field lookup-unified-field"
      onFocusOut={(e) => {
        const related = e.relatedTarget as Node | null;
        if (wrapRef.current && related && !wrapRef.current.contains(related)) {
          onBlurOutside();
        }
      }}
    >
      <label for={inputId} class="lookup-label">
        Station or place
      </label>
      <div class="lookup-input-wrap">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-label="Station, neighborhood, ZIP, or landmark"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open && suggestions.length > 0 ? listId : undefined}
          aria-activedescendant={activeDescendantId}
          autocomplete="off"
          placeholder="Station, neighborhood, or ZIP..."
          value={inputValue}
          class="lookup-input"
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
            aria-label="Clear station or place"
            onClick={onClear}
            class="lookup-clear-btn"
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>

      {open && (
        <div ref={popoverRef} class="lookup-popover">
          {suggestions.length === 0 ? (
            loading ? (
              <div class="lookup-empty">
                <span>Searching stations and places...</span>
              </div>
            ) : (
              <div class="lookup-empty">
                <span>No matching stations or places found.</span>
                <span class="lookup-empty-scope">
                  Try a station name, neighborhood, ZIP code, or landmark.{' '}
                  <a
                    href="/explore"
                    class="link"
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                  >
                    Explore stations
                  </a>
                </span>
              </div>
            )
          ) : (
            <>
              <div
                id={listId}
                role="listbox"
                aria-label="Matching stations and places"
                class="lookup-listbox"
              >
                {suggestions.map((opt, idx) => {
                  const isHighlighted = idx === safeActiveIdx;
                  const onMove = (e: MouseEvent) => {
                    const prev = lastPointerRef.current;
                    if (prev && prev.x === e.clientX && prev.y === e.clientY) {
                      return;
                    }
                    lastPointerRef.current = {x: e.clientX, y: e.clientY};
                    if (safeActiveIdx !== idx) {
                      onHighlightIdx(idx);
                    }
                  };
                  if (opt.kind === 'station') {
                    const st = opt.station;
                    const isSelected = st.slug === selectedStationSlug;
                    const agency = formatAgencyLabel(st);
                    const cityLabel =
                      st.city?.trim() ||
                      st.location.split('·')[0]?.trim() ||
                      'Station';
                    return (
                      <button
                        key={getUnifiedOptionKey(opt)}
                        id={`${optionIdPrefix}-${idx}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isHighlighted}
                        onMouseDown={(e) => {
                          e.preventDefault();
                        }}
                        onClick={() => onSelectStation(st)}
                        onMouseMove={onMove}
                        class={`lookup-option${isHighlighted ? ' is-highlighted' : isSelected ? ' is-active' : ''}`}
                      >
                        <span class="lookup-option-top">
                          <span class="lookup-option-name">{st.name}</span>
                          {agency && (
                            <span class="lookup-option-agency">{agency}</span>
                          )}
                        </span>
                        <span class="lookup-option-meta">
                          <span class="lookup-city-pill">{cityLabel}</span>
                          <span class="lookup-option-loc">Station</span>
                        </span>
                      </button>
                    );
                  }
                  const {place} = opt;
                  const regionLabel =
                    REGION_META[place.region]?.label ?? place.region;
                  return (
                    <button
                      key={getUnifiedOptionKey(opt)}
                      id={`${optionIdPrefix}-${idx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onClick={() => onSelectPlace(place)}
                      onMouseMove={onMove}
                      class={`lookup-option${isHighlighted ? ' is-highlighted' : ''}`}
                    >
                      <span class="lookup-option-top">
                        <span class="lookup-option-name">{place.label}</span>
                        <span class="lookup-option-agency">{regionLabel}</span>
                      </span>
                      <span class="lookup-option-meta">
                        <span class="lookup-city-pill">
                          {formatPlaceOptionKind(place)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {totalMatches > suggestions.length && (
                <div class="lookup-more-hint">
                  Showing {suggestions.length} of {totalMatches} matches — keep
                  typing to narrow
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
