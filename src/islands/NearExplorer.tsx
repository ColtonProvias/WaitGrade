import './NearExplorer.css';
import {NearControlsForm} from './NearControlsForm.tsx';
import {NearResultsSection} from './NearResultsSection.tsx';
import type {LookupTripPair} from './TripLookup.tsx';
import type {LookupStationOption} from './client-index.js';
import type {NearFeedMetaMap} from './near-format.js';
import {useNearExplorer} from './use-near-explorer.js';

/** Props for the interactive `/near` straight-line transit proximity explorer. */
export interface NearExplorerProps {
  /** Seeded featured station options for optional destination hub autocomplete. */
  readonly stations?: readonly LookupStationOption[];
  /** Seeded featured trip pairs for prioritizing connected hubs. */
  readonly trips?: readonly LookupTripPair[];
  /** Feed transfer adjacency graph for filtering reachable destinations. */
  readonly feedGraph?: Readonly<Record<string, readonly string[]>>;
  /** Feed metadata map used to resolve agency display labels. */
  readonly feedMeta?: NearFeedMetaMap;
}

/**
 * Interactive nearby transit explorer querying `/api/v1/near` with quantized coordinates,
 * straight-line radius switches, mode filters, and canonical `/trip/<o>/<d>` links.
 */
export function NearExplorer({
  stations = [],
  trips = [],
  feedGraph,
  feedMeta,
}: NearExplorerProps) {
  const explorer = useNearExplorer({stations, trips, feedGraph, feedMeta});

  return (
    <div class="near-shell">
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {explorer.liveStatus}
      </div>

      <header class="near-header">
        <h1>{explorer.headingTitle}</h1>
      </header>

      <NearControlsForm state={explorer} />

      {explorer.apiError && (
        <div role="alert" class="index-load-error">
          <span>
            Unable to load nearby transit stations right now. Check your
            connection and retry.
          </span>
          <button
            type="button"
            disabled={explorer.apiLoading}
            onClick={() => explorer.setFetchAttempt((n) => n + 1)}
            class="index-retry-btn"
          >
            {explorer.apiLoading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      <NearResultsSection
        resultsTopRef={explorer.resultsTopRef}
        queryCoords={explorer.queryCoords}
        unresolvedKind={explorer.unresolvedKind}
        uncoveredLabel={explorer.uncoveredLabel}
        apiError={explorer.apiError}
        apiLoading={explorer.apiLoading}
        contextCity={explorer.contextCity}
        cityQuickPlace={explorer.cityQuickPlace}
        gpsLocating={explorer.gpsLocating}
        nearResponse={explorer.nearResponse}
        filteredInRadiusStops={explorer.filteredInRadiusStops}
        filteredOutsideStops={explorer.filteredOutsideStops}
        activeRadiusLabel={explorer.activeRadiusLabel}
        radiusM={explorer.radiusM}
        modeFilter={explorer.modeFilter}
        sortBy={explorer.sortBy}
        closestStop={explorer.closestStop}
        nearWatchlistItem={explorer.nearWatchlistItem}
        emptySubjectLabel={explorer.emptySubjectLabel}
        destSlug={explorer.destSlug}
        isGps={explorer.isGps}
        onApplySelectedPlace={explorer.applySelectedPlace}
        onUseMyLocation={explorer.handleUseMyLocation}
        onSetSortBy={explorer.setSortBy}
        onSetModeFilter={explorer.setModeFilter}
        onSetRadiusM={explorer.setRadiusM}
        onMarkInteracted={() => explorer.setHasInteracted(true)}
        onPickOriginStop={explorer.handlePickOriginStop}
      />

      <p class="near-scope-note">
        Distances are straight-line (as the crow flies) and shown separately
        from transit grades. Highways, rail tracks, rivers, or missing sidewalks
        can make the actual walk much longer — check a walking map before
        relying on a nearby stop. Local city buses are excluded.
      </p>
    </div>
  );
}
