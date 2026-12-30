import {shouldCondenseDaily} from '../../core/tiers.js';
import {renderGradePairHtml} from '../../design-system/grade-tile.js';
import {modePillHtml} from '../../design-system/icons.js';
import {modeNounsForModes} from '../../design-system/tokens.js';
import './StationCard.css';

/** Station summary data accepted by `StationCard`. */
export interface StationCardData {
  readonly slug: string;
  readonly name: string;
  readonly city?: string;
  readonly services: readonly string[];
  readonly modes: readonly string[];
  readonly weekdayTrips: number;
  readonly weekendTrips?: number;
  readonly destinationCount: number;
  readonly wdGrade?: string | null;
  readonly weGrade?: string | null;
  readonly wd247?: boolean;
  readonly we247?: boolean;
  readonly sourceKind?: string;
}

/** Props for the crisp base-100 `StationCard` directory card. */
export interface StationCardProps {
  station: StationCardData;
  showCity?: boolean;
  showCuratedPill?: boolean;
  footerAction?: string;
  className?: string;
}

/** Crisp base-100 station directory card with inline top-right square grade pair. */
export function StationCard({
  station,
  showCity = true,
  showCuratedPill = true,
  footerAction,
  className,
}: StationCardProps) {
  const multiService = station.services.length >= 2;
  const nouns = modeNounsForModes(station.modes);
  const hasGrades = Boolean(station.wdGrade && station.weGrade);
  const weekendTrips = station.weekendTrips ?? 0;

  const subtitle = showCity
    ? [station.city, multiService ? station.services.join(' · ') : '']
        .filter(Boolean)
        .join(' · ')
    : station.services.join(' · ');

  const countText =
    station.weekdayTrips > 0
      ? `${station.weekdayTrips.toLocaleString()} weekday ${nouns.plural}`
      : weekendTrips > 0
        ? `Weekends only · ${weekendTrips.toLocaleString()} weekend ${weekendTrips === 1 ? nouns.singular : nouns.plural}`
        : `${station.destinationCount} ${station.destinationCount === 1 ? 'route' : 'routes'}`;

  const cls = [
    'wg-station-card',
    multiService ? 'is-multi-service' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <a href={`/station/${station.slug}`} class={cls}>
      <div class="wg-station-card-body">
        <div class="wg-station-card-head">
          <div class="wg-station-card-title-wrap">
            <div class="wg-station-card-name">{station.name}</div>
            {subtitle && <div class="wg-station-card-sub">{subtitle}</div>}
          </div>
          {hasGrades && station.wdGrade && station.weGrade ? (
            <span
              class="wg-station-card-grades"
              dangerouslySetInnerHTML={{
                __html: renderGradePairHtml({
                  wd: station.wdGrade,
                  we: station.weGrade,
                  wd247: station.wd247,
                  we247: station.we247,
                  size: 24,
                  condense: shouldCondenseDaily(
                    station.wdGrade,
                    station.weGrade,
                    station.wd247,
                    station.we247,
                  ),
                  fixedWidth: true,
                }),
              }}
            />
          ) : null}
        </div>
      </div>
      <div class="wg-station-card-foot">
        <div class="wg-station-card-modes">
          {station.modes.map((m) => (
            <span key={m} dangerouslySetInnerHTML={{__html: modePillHtml(m)}} />
          ))}
          {showCuratedPill && station.sourceKind === 'curated-estimate' && (
            <span class="provenance-pill provenance-pill--curated">
              Curated
            </span>
          )}
        </div>
        <span class="wg-station-card-meta">
          {footerAction ? `${countText} · ${footerAction}` : countText}{' '}
          <span aria-hidden="true">→</span>
        </span>
      </div>
    </a>
  );
}
