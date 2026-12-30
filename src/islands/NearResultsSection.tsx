import type {RefObject} from 'preact';
import type {
  GeoPlaceEntry,
  NearApiResponse,
  NearStopResult,
} from '../core/types.js';
import type {WatchlistItemInput} from '../core/watchlist.js';
import {NearStopCard} from './NearStopCard.tsx';
import {PinPlaceButton} from './PinPlaceButton.tsx';
import {modeFilterShortLabel} from './mode-filter.js';
import {
  type NearCoords,
  type NearSortMode,
  type UnresolvedKind,
  formatMilesValue,
} from './near-format.js';

/** Props for the `/near` results section including empty states and station lists. */
export interface NearResultsSectionProps {
  readonly resultsTopRef: RefObject<HTMLDivElement | null>;
  readonly queryCoords: NearCoords | null;
  readonly unresolvedKind: UnresolvedKind | null;
  readonly uncoveredLabel: string | null;
  readonly apiError: boolean;
  readonly apiLoading: boolean;
  readonly contextCity: string;
  readonly cityQuickPlace: GeoPlaceEntry | null;
  readonly gpsLocating: boolean;
  readonly nearResponse: NearApiResponse | null;
  readonly filteredInRadiusStops: readonly NearStopResult[];
  readonly filteredOutsideStops: readonly NearStopResult[];
  readonly activeRadiusLabel: string;
  readonly radiusM: number;
  readonly modeFilter: string;
  readonly sortBy: NearSortMode;
  readonly closestStop: NearStopResult | null;
  readonly nearWatchlistItem: WatchlistItemInput | null;
  readonly emptySubjectLabel: string;
  readonly destSlug: string;
  readonly isGps: boolean;
  readonly onApplySelectedPlace: (place: GeoPlaceEntry) => void;
  readonly onUseMyLocation: () => void;
  readonly onSetSortBy: (sort: NearSortMode) => void;
  readonly onSetModeFilter: (mode: string) => void;
  readonly onSetRadiusM: (meters: number) => void;
  readonly onMarkInteracted: () => void;
  readonly onPickOriginStop: (stop: NearStopResult) => void;
}

/** Renders the `/near` empty states, summary bar, sort/save controls, and stop card lists. */
export function NearResultsSection({
  resultsTopRef,
  queryCoords,
  unresolvedKind,
  uncoveredLabel,
  apiError,
  apiLoading,
  contextCity,
  cityQuickPlace,
  gpsLocating,
  nearResponse,
  filteredInRadiusStops,
  filteredOutsideStops,
  activeRadiusLabel,
  radiusM,
  modeFilter,
  sortBy,
  closestStop,
  nearWatchlistItem,
  emptySubjectLabel,
  destSlug,
  isGps,
  onApplySelectedPlace,
  onUseMyLocation,
  onSetSortBy,
  onSetModeFilter,
  onSetRadiusM,
  onMarkInteracted,
  onPickOriginStop,
}: NearResultsSectionProps) {
  const renderCard = (stop: NearStopResult) => (
    <NearStopCard
      key={stop.slug}
      stop={stop}
      radiusM={radiusM}
      destSlug={destSlug}
      isGps={isGps}
      queryCoords={queryCoords}
      onPickOriginStop={onPickOriginStop}
    />
  );

  return (
    <section aria-labelledby="near-results-heading" ref={resultsTopRef}>
      <h2 id="near-results-heading" class="sr-only">
        Nearby transit stations
      </h2>

      {!queryCoords && !unresolvedKind && !apiError && !apiLoading && (
        <div class="web-card near-empty-card">
          <p class="near-empty-title">
            {contextCity
              ? `Enter a 5-digit ZIP code or neighborhood in ${contextCity} above, or tap Use my location.`
              : 'Enter a 5-digit ZIP code, neighborhood, or landmark above, or tap Use my location.'}
          </p>
          {cityQuickPlace && (
            <div class="near-context-chips">
              <button
                type="button"
                onClick={() => onApplySelectedPlace(cityQuickPlace)}
                class="near-context-chip"
              >
                Search near {cityQuickPlace.label}
              </button>
            </div>
          )}
        </div>
      )}

      {unresolvedKind === 'street-address' && !apiLoading && !apiError && (
        <div class="web-card near-empty-card">
          <p class="near-empty-title">
            Full street-address geocoding isn&apos;t built in yet.
          </p>
          <p class="empty-state-note">
            Enter a 5-digit ZIP code, neighborhood, city name, or tap Use my
            location to find nearby fixed-route stations.
          </p>
          <div class="near-empty-actions">
            <button
              type="button"
              onClick={onUseMyLocation}
              disabled={gpsLocating}
              class="near-expand-btn"
            >
              {gpsLocating ? 'Locating...' : 'Use my location'}
            </button>
            <a href="/explore" class="soft-chip chip-action">
              Explore stations <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      )}

      {unresolvedKind === 'unmatched-place' &&
        uncoveredLabel &&
        !apiLoading &&
        !apiError && (
          <div class="web-card near-empty-card">
            <p class="near-empty-title">
              Couldn&apos;t match &ldquo;{uncoveredLabel}&rdquo; to a
              neighborhood, ZIP, or landmark.
            </p>
            <p class="empty-state-note">
              Try a 5-digit ZIP code, a neighborhood or city name, or tap Use my
              location for exact coordinates.
            </p>
            <div class="near-empty-actions">
              <a href="/explore" class="soft-chip chip-action">
                Explore stations <span aria-hidden="true">→</span>
              </a>
              <a href="/agencies" class="link near-agencies-link">
                Supported agencies &amp; feeds
              </a>
            </div>
          </div>
        )}

      {unresolvedKind === 'uncovered-area' &&
        uncoveredLabel &&
        !apiLoading &&
        !apiError && (
          <div class="web-card near-empty-card">
            <p class="near-empty-title">
              WaitGrade doesn&apos;t index transit in {uncoveredLabel} yet.
            </p>
            <p class="empty-state-note">
              WaitGrade currently covers fixed-route rail, metro, light rail,
              BRT, and ferry across North American metros, Amtrak, and
              Shinkansen (excluding local city buses).
            </p>
            <div class="near-empty-actions">
              <a href="/explore" class="soft-chip chip-action">
                Explore stations <span aria-hidden="true">→</span>
              </a>
              <a href="/agencies" class="link near-agencies-link">
                Supported agencies &amp; feeds
              </a>
            </div>
          </div>
        )}

      {nearResponse?.covered && !apiError && unresolvedKind === null && (
        <>
          {nearResponse.stops.length > 0 ? (
            <>
              <div class="near-summary-bar">
                <div class="near-summary-text">
                  {filteredInRadiusStops.length}{' '}
                  {filteredInRadiusStops.length === 1 ? 'stop' : 'stops'} ≤{' '}
                  {activeRadiusLabel}
                  {closestStop && (
                    <>
                      {' · Closest: '}
                      <strong>{closestStop.name}</strong> (Weekday{' '}
                      {closestStop.wdGrade ?? '—'} / Weekend{' '}
                      {closestStop.weGrade ?? '—'},{' '}
                      {formatMilesValue(closestStop.distanceM, radiusM)})
                    </>
                  )}
                </div>

                <div class="near-summary-actions">
                  {nearWatchlistItem && (
                    <PinPlaceButton
                      item={nearWatchlistItem}
                      label="Save area"
                      pinnedLabel="Saved"
                    />
                  )}
                  <select
                    aria-label="Sort nearby stations"
                    value={sortBy}
                    onChange={(e) => {
                      onMarkInteracted();
                      onSetSortBy(
                        (e.currentTarget as HTMLSelectElement)
                          .value as NearSortMode,
                      );
                    }}
                    class="explore-sort-select near-sort-select"
                  >
                    <option value="distance">Sort: Closest distance</option>
                    <option value="wd-grade">Sort: Best weekday grade</option>
                    <option value="we-grade">Sort: Best weekend grade</option>
                  </select>
                </div>
              </div>

              <p class="near-top-caveat">
                Straight-line distance only — highways, tracks, or water may
                make walks longer.
              </p>

              {filteredInRadiusStops.length === 0 ? (
                <div class="web-card near-empty-card">
                  <p class="near-empty-title">
                    No {modeFilterShortLabel(modeFilter)} stations within{' '}
                    {activeRadiusLabel}.
                  </p>
                  <div class="near-empty-actions">
                    <button
                      type="button"
                      onClick={() => onSetModeFilter('ALL')}
                      class="near-expand-btn"
                    >
                      Show all {nearResponse.stops.length} nearby{' '}
                      {nearResponse.stops.length === 1 ? 'station' : 'stations'}
                    </button>
                  </div>
                </div>
              ) : (
                <div class="near-stops-list">
                  {filteredInRadiusStops.map(renderCard)}
                </div>
              )}
            </>
          ) : (
            <>
              <div class="web-card near-empty-card">
                <p class="near-empty-title">
                  No indexed fixed-route stations within {activeRadiusLabel}{' '}
                  straight-line of {emptySubjectLabel}.
                </p>
                <p class="empty-state-note">
                  {radiusM < 3200
                    ? 'Expand the straight-line radius to see nearby stations:'
                    : 'No fixed-route stops sit within 2 mi straight-line here.'}
                </p>
                {radiusM < 3200 && (
                  <div class="near-empty-actions">
                    {radiusM < 1600 && (
                      <button
                        type="button"
                        onClick={() => {
                          onMarkInteracted();
                          onSetRadiusM(1600);
                        }}
                        class="near-expand-btn"
                      >
                        Expand to 1 mi
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onMarkInteracted();
                        onSetRadiusM(3200);
                      }}
                      class="near-expand-btn"
                    >
                      Expand to 2 mi
                    </button>
                  </div>
                )}
              </div>

              {filteredOutsideStops.length > 0 && (
                <div class="near-outside-block">
                  <div class="near-summary-bar">
                    <div class="near-outside-title">
                      CLOSEST STATIONS OUTSIDE {activeRadiusLabel.toUpperCase()}
                    </div>
                    <select
                      aria-label="Sort closest outside-radius stations"
                      value={sortBy}
                      onChange={(e) => {
                        onMarkInteracted();
                        onSetSortBy(
                          (e.currentTarget as HTMLSelectElement)
                            .value as NearSortMode,
                        );
                      }}
                      class="explore-sort-select near-sort-select"
                    >
                      <option value="distance">Sort: Closest distance</option>
                      <option value="wd-grade">Sort: Best weekday grade</option>
                      <option value="we-grade">Sort: Best weekend grade</option>
                    </select>
                  </div>
                  <p class="near-top-caveat">
                    Straight-line distance only — highways, tracks, or water may
                    make walks longer.
                  </p>
                  <div class="near-stops-list">
                    {filteredOutsideStops.map(renderCard)}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
