import {REGION_META} from '../core/constants.js';
import {
  findUnambiguousStationMatch,
  normalizeSearchText,
} from '../core/search.js';
import {StationCombobox} from './StationCombobox.js';
import {
  type LookupStationOption,
  formatPlaceOptionKind,
} from './client-index.js';
import {RADIUS_OPTIONS, formatNearAgencyLabel} from './near-format.js';
import type {NearExplorerState} from './use-near-explorer.js';

/** Props for the `/near` search, GPS, radius, mode filter, and destination controls form. */
export interface NearControlsFormProps {
  readonly state: NearExplorerState;
}

/** Renders the `/near` location search combobox, GPS button, radius/mode toggles, and destination picker. */
export function NearControlsForm({state}: NearControlsFormProps) {
  const {destSuggestions} = state;

  const nearSafeActiveIdx =
    state.nearActiveIdx >= 0 &&
    state.nearActiveIdx < state.nearSuggestions.length
      ? state.nearActiveIdx
      : -1;
  const nearActiveDescendant =
    state.nearOpen && nearSafeActiveIdx >= 0
      ? `near-query-opt-${nearSafeActiveIdx}`
      : undefined;

  const closeNear = () => {
    state.setNearOpen(false);
    state.setNearActiveIdx(-1);
  };

  const updateNearQuery = (val: string, open: boolean) => {
    state.setHasInteracted(true);
    state.setNearInput(val);
    state.setSelectedPlace(null);
    state.setNearOpen(open);
    state.setNearActiveIdx(-1);
    state.setSubmitError('');
    state.setGpsStatus('');
  };

  const closeDest = (clearEditing: boolean) => {
    state.setDestOpen(false);
    if (clearEditing) {
      state.setDestEditing(false);
    }
    state.setDestNavigated(false);
  };

  const selectDest = (station: LookupStationOption) => {
    state.setHasInteracted(true);
    state.setDestSlug(station.slug);
    state.setDestInput(station.name);
    state.setDestActiveIdx(-1);
    closeDest(true);
  };

  const handleNearKeyDown = (e: KeyboardEvent) => {
    const len = state.nearSuggestions.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.key === 'ArrowDown') {
        state.setNearOpen(true);
      }
      state.setNearActiveIdx((i) =>
        len === 0
          ? -1
          : e.key === 'ArrowDown'
            ? i < 0
              ? 0
              : Math.min(len - 1, i + 1)
            : i <= 0
              ? 0
              : i - 1,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (
        state.nearOpen &&
        state.nearActiveIdx >= 0 &&
        state.nearActiveIdx < len
      ) {
        state.applySelectedPlace(state.nearSuggestions[state.nearActiveIdx]);
      } else {
        state.setNearOpen(false);
        void state.submitPlaceSearch();
      }
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      closeNear();
    }
  };

  const handleDestKeyDown = (e: KeyboardEvent) => {
    const len = destSuggestions.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.key === 'ArrowDown') {
        state.setDestOpen(true);
      }
      if (len === 0) {
        state.setDestActiveIdx(-1);
        return;
      }
      state.setDestNavigated(true);
      state.setDestActiveIdx((i) =>
        e.key === 'ArrowDown'
          ? i < 0
            ? 0
            : Math.min(len - 1, i + 1)
          : i <= 0
            ? 0
            : i - 1,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (
        state.destOpen &&
        state.destActiveIdx >= 0 &&
        state.destActiveIdx < len &&
        (state.destEditing || state.destNavigated)
      ) {
        selectDest(destSuggestions.items[state.destActiveIdx]);
      } else {
        closeDest(true);
      }
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      closeDest(e.key === 'Tab');
    }
  };

  return (
    <form
      class="web-card near-controls-card"
      onSubmit={(e) => {
        e.preventDefault();
        void state.submitPlaceSearch();
      }}
    >
      <div class="near-input-row">
        <div
          ref={state.nearWrapRef}
          class="lookup-field near-field"
          onFocusOut={(e) => {
            const related = e.relatedTarget as Node | null;
            if (
              state.nearWrapRef.current &&
              related &&
              !state.nearWrapRef.current.contains(related)
            ) {
              closeNear();
            }
          }}
        >
          <label for="near-query" class="lookup-label">
            Neighborhood, ZIP, or landmark
          </label>
          <div class="lookup-input-wrap">
            <input
              ref={state.nearInputRef}
              id="near-query"
              type="text"
              role="combobox"
              aria-label="Neighborhood, ZIP, or landmark"
              aria-expanded={state.nearOpen && state.nearSuggestions.length > 0}
              aria-autocomplete="list"
              aria-controls={
                state.nearOpen && state.nearSuggestions.length > 0
                  ? 'near-query-list'
                  : undefined
              }
              aria-activedescendant={nearActiveDescendant}
              autocomplete="off"
              placeholder="ZIP or neighborhood..."
              value={state.nearInput}
              class="lookup-input near-input"
              onFocus={() => {
                if (state.nearInput.trim().length >= 2) {
                  state.setNearOpen(true);
                  state.setNearActiveIdx(-1);
                }
              }}
              onInput={(e) => {
                const val = (e.currentTarget as HTMLInputElement).value;
                updateNearQuery(val, val.trim().length >= 2);
              }}
              onKeyDown={handleNearKeyDown}
            />
            {state.nearInput && (
              <button
                type="button"
                aria-label="Clear location"
                onClick={() => {
                  updateNearQuery('', false);
                  state.nearInputRef.current?.focus();
                }}
                class="lookup-clear-btn"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>

          {state.nearOpen && state.nearSuggestions.length > 0 && (
            <div class="lookup-popover">
              <div
                id="near-query-list"
                role="listbox"
                aria-label="Matching places"
                class="lookup-listbox"
              >
                {state.nearSuggestions.map((place, idx) => {
                  const isHighlighted = idx === nearSafeActiveIdx;
                  const regionLabel =
                    REGION_META[place.region]?.label ?? place.region;
                  return (
                    <button
                      key={`${place.region}-${place.kind}-${place.key}-${place.label}`}
                      id={`near-query-opt-${idx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => state.applySelectedPlace(place)}
                      onMouseMove={(e) => {
                        if (
                          nearSafeActiveIdx !== idx &&
                          (e.movementX !== 0 || e.movementY !== 0)
                        ) {
                          state.setNearActiveIdx(idx);
                        }
                      }}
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
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={state.handleUseMyLocation}
          disabled={state.gpsLocating}
          class="near-gps-btn"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            class="lookup-gps-icon"
          >
            <circle
              cx="8"
              cy="8"
              r="5"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <circle cx="8" cy="8" r="1.5" fill="currentColor" />
            <path
              d="M8 1v2M8 13v2M1 8h2M13 8h2"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
          <span>{state.gpsLocating ? 'Locating...' : 'Use my location'}</span>
        </button>
      </div>

      {state.gpsStatus && (
        <div role="status" class="near-gps-status">
          {state.gpsStatus}
        </div>
      )}

      {state.submitError && (
        <div role="alert" class="lookup-error">
          {state.submitError}
        </div>
      )}

      {state.showCoveredControls && (
        <>
          <div class="near-filter-row">
            <div
              class="near-radius-group"
              role="group"
              aria-label="Search radius"
            >
              {RADIUS_OPTIONS.map((opt) => (
                <button
                  key={opt.meters}
                  type="button"
                  aria-pressed={state.radiusM === opt.meters}
                  onClick={() => {
                    state.setHasInteracted(true);
                    state.setRadiusM(opt.meters);
                  }}
                  class={`near-radius-btn${state.radiusM === opt.meters ? ' is-active' : ''}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {state.availableModes.length >= 3 && (
              <div
                class="near-mode-group"
                role="group"
                aria-label="Filter by transit mode"
              >
                {state.availableModes.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={state.modeFilter === tab.id}
                    onClick={() => {
                      state.setHasInteracted(true);
                      state.setModeFilter(tab.id);
                    }}
                    class={`near-mode-btn${state.modeFilter === tab.id ? ' is-active' : ''}`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div ref={state.destSectionRef} class="near-dest-section">
            {state.selectedOriginStop && (
              <div class="near-origin-context">
                <span class="near-origin-chip">
                  Origin: <strong>{state.selectedOriginStop.name}</strong>
                  <button
                    type="button"
                    aria-label={`Clear origin ${state.selectedOriginStop.name}`}
                    onClick={() => state.setSelectedOriginStop(null)}
                    class="near-origin-clear"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </span>
                {!state.destStation && (
                  <span class="near-origin-hint">
                    Pick a destination hub below to check your trip grade
                  </span>
                )}
              </div>
            )}

            <StationCombobox
              inputId="near-dest"
              listId="near-dest-list"
              optionIdPrefix="near-dest-opt"
              label="Going somewhere? (optional hub)"
              ariaLabel="Destination hub"
              placeholder="Destination hub..."
              clearAriaLabel="Clear destination hub"
              inputValue={state.destInput}
              selectedSlug={state.destSlug}
              open={state.destOpen}
              activeIdx={state.destActiveIdx}
              suggestions={destSuggestions.items}
              totalMatches={destSuggestions.total}
              compactCls=""
              moreHintSuffix="hubs — keep typing to narrow"
              formatAgencyLabel={(st) =>
                formatNearAgencyLabel(st, state.activeFeedMeta)
              }
              wrapRef={state.destWrapRef}
              inputRef={state.destInputRef}
              onBlurOutside={() => {
                closeDest(true);
                state.setDestActiveIdx(-1);
              }}
              onFocusInput={() => {
                state.setDestOpen(true);
                state.setDestActiveIdx(-1);
                state.setDestNavigated(false);
              }}
              onClickInput={() => state.setDestOpen(true)}
              onInputText={(val) => {
                state.setHasInteracted(true);
                state.setDestInput(val);
                state.setDestEditing(true);
                state.setDestOpen(true);
                state.setDestActiveIdx(-1);
                state.setDestNavigated(false);
                const qNorm = normalizeSearchText(val);
                if (!qNorm) {
                  state.setDestSlug('');
                  return;
                }
                const exact = findUnambiguousStationMatch(
                  state.allStations,
                  qNorm,
                );
                state.setDestSlug(exact ? exact.slug : '');
              }}
              onKeyDownInput={handleDestKeyDown}
              onClear={() => {
                state.setHasInteracted(true);
                state.setDestSlug('');
                state.setDestInput('');
                state.setDestEditing(true);
                state.setDestActiveIdx(-1);
                closeDest(false);
                state.destInputRef.current?.focus();
              }}
              onSelectStation={selectDest}
              onHighlightIdx={state.setDestActiveIdx}
            />

            {state.selectedOriginStop &&
              state.destStation &&
              state.destStation.slug !== state.selectedOriginStop.slug && (
                <div class="near-trip-cta-row">
                  <a
                    href={`/trip/${state.selectedOriginStop.slug}/${state.destStation.slug}`}
                    class="near-go-trip-btn"
                  >
                    Open trip: {state.selectedOriginStop.name} →{' '}
                    {state.destStation.name} <span aria-hidden="true">→</span>
                  </a>
                </div>
              )}
          </div>
        </>
      )}
    </form>
  );
}
