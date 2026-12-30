import {shouldCondenseDaily} from '../core/tiers.js';
import type {NearStopResult} from '../core/types.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {modePillHtml} from '../design-system/icons.js';
import {
  type NearCoords,
  formatStopWaitCue,
  formatStraightLineDistance,
} from './near-format.js';

/** Props for a single nearby station result card in `NearExplorer`. */
export interface NearStopCardProps {
  readonly stop: NearStopResult;
  readonly radiusM: number;
  readonly destSlug: string;
  readonly isGps: boolean;
  readonly queryCoords: NearCoords | null;
  readonly onPickOriginStop: (stop: NearStopResult) => void;
}

/** Renders a nearby station card with mode pills, straight-line distance, grade tile, and actions. */
export function NearStopCard({
  stop,
  radiusM,
  destSlug,
  isGps,
  queryCoords,
  onPickOriginStop,
}: NearStopCardProps) {
  const wdGrade = stop.wdGrade ?? '—';
  const weGrade = stop.weGrade ?? '—';
  const waitCue = formatStopWaitCue(stop.wdHEff, stop.weHEff);
  const badgeHtml = renderGradePairHtml({
    wd: wdGrade,
    we: weGrade,
    wd247: stop.wd247,
    we247: stop.we247,
    size: 24,
    condense: shouldCondenseDaily(wdGrade, weGrade, stop.wd247, stop.we247),
  });
  const isSelfDest = Boolean(destSlug && destSlug === stop.slug);
  const tripHref =
    destSlug && !isSelfDest ? `/trip/${stop.slug}/${destSlug}` : null;
  const walkRouteHref =
    isGps && queryCoords
      ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=${queryCoords.lat},${queryCoords.lon};${stop.lat},${stop.lon}`
      : null;

  return (
    <article class="web-card near-stop-card">
      <div class="near-stop-top">
        <div class="near-stop-info">
          <div class="near-stop-title-row">
            <strong class="near-stop-name">{stop.name}</strong>
          </div>
          <div class="near-stop-services">
            <span class="near-stop-modes">
              {stop.modes.map((m) => (
                <span
                  key={m}
                  dangerouslySetInnerHTML={{__html: modePillHtml(m)}}
                />
              ))}
            </span>
            {stop.services.length > 0 && (
              <span class="near-stop-ops">{stop.services.join(' · ')}</span>
            )}
          </div>
          <div>
            <span class="near-dist-chip">
              {formatStraightLineDistance(stop.distanceM, radiusM)}{' '}
              straight-line
            </span>
          </div>
        </div>

        <div class="near-stop-grade">
          <span
            class="island-shrink-0"
            dangerouslySetInnerHTML={{__html: badgeHtml}}
          />
          {waitCue && <div class="mono near-stop-wait-cue">{waitCue}</div>}
        </div>
      </div>

      <div class="near-stop-actions">
        <a href={`/station/${stop.slug}`} class="link near-station-link">
          Station departures <span aria-hidden="true">→</span>
        </a>

        {walkRouteHref && (
          <a
            href={walkRouteHref}
            target="_blank"
            rel="noopener noreferrer"
            class="link near-walk-link"
          >
            Walking route <span aria-hidden="true">↗</span>
            <span class="sr-only"> (opens in a new tab)</span>
          </a>
        )}

        {tripHref ? (
          <a href={tripHref} class="near-plan-btn near-plan-link">
            Plan trip <span aria-hidden="true">→</span>
          </a>
        ) : isSelfDest ? (
          <span class="near-dest-self-tag">Selected destination</span>
        ) : (
          <button
            type="button"
            onClick={() => onPickOriginStop(stop)}
            class="near-plan-btn"
          >
            Plan trip from here
          </button>
        )}
      </div>
    </article>
  );
}
