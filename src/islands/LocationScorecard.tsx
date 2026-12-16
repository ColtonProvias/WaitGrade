import {useMemo, useState} from 'preact/hooks';
import {
  type LocationScorecardData,
  rankGradeWithDash,
} from '../core/scorecard.js';
import type {GradeDistribution, RegionId} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {baseGradeKey} from '../design-system/tokens.js';
import {useClipboardFeedback} from './use-clipboard.js';

/** Props for the prerendered city transit convenience scorecard island. */
export interface LocationScorecardProps {
  /** Precomputed city-level median grades, distributions, and spotlights. */
  readonly scorecard: LocationScorecardData;
  /** Optional canonical metro region ID for prefilling `/near` address lookup. */
  readonly region?: RegionId;
}

const GRADE_BUCKETS: ReadonlyArray<{
  key: keyof GradeDistribution;
  attr: string;
  label: string;
}> = [
  {key: 'A', attr: 'a', label: 'A'},
  {key: 'B', attr: 'b', label: 'B'},
  {key: 'C', attr: 'c', label: 'C'},
  {key: 'D', attr: 'd', label: 'D'},
  {key: 'F', attr: 'f', label: 'F'},
  {key: 'dash', attr: 'none', label: '—'},
];

function summarizeDistribution(dist: GradeDistribution) {
  const total = dist.A + dist.B + dist.C + dist.D + dist.F + dist.dash;
  const items = GRADE_BUCKETS.map((b) => ({
    ...b,
    count: dist[b.key],
  })).filter((item) => item.count > 0 || item.key === 'dash');
  const srParts = GRADE_BUCKETS.map((b) => ({
    label: b.label,
    count: dist[b.key],
  }))
    .filter((item) => item.count > 0)
    .map((item) =>
      item.label === '—'
        ? `${item.count} ungraded`
        : `${item.count} Grade ${item.label}`,
    );
  return {
    total,
    barItems: items.filter((item) => item.count > 0),
    legendItems: items,
    srSummary:
      srParts.length > 0 ? srParts.join(', ') : 'No indexed stations evaluated',
  };
}

/**
 * Interactive city transit frequency scorecard displaying median hub grade,
 * weekday/weekend grade distribution bar, copyable summary, and hub spotlights.
 */
export function LocationScorecard({scorecard, region}: LocationScorecardProps) {
  const [day, setDay] = useState<'weekday' | 'weekend'>('weekday');
  const {copied, copyError, copyText} = useClipboardFeedback(
    'Clipboard unavailable — copy from the summary stats manually.',
  );

  const activeDist =
    day === 'weekday' ? scorecard.wdDistribution : scorecard.weDistribution;
  const activeEvaluated =
    day === 'weekday' ? scorecard.wdEvaluatedCount : scorecard.weEvaluatedCount;
  const activeDashPct =
    day === 'weekday' ? scorecard.wdDashSharePct : scorecard.weDashSharePct;
  const activeDayLabel = day === 'weekday' ? 'weekday' : 'weekend';

  const distSummary = useMemo(
    () => summarizeDistribution(activeDist),
    [activeDist],
  );

  const nearParams = new URLSearchParams();
  if (region) {
    nearParams.set('region', region);
  }
  if (scorecard.city) {
    nearParams.set('city', scorecard.city);
  }
  const nearQuery = nearParams.toString();
  const nearHref = nearQuery ? `/near?${nearQuery}` : '/near';

  const hubWord = scorecard.totalStations === 1 ? 'hub' : 'hubs';
  const medianBadgeHtml = renderBadgeHtml({
    wd: scorecard.medianWdGrade,
    we: scorecard.medianWeGrade,
    size: 'standard',
    lockup: 'none',
    condense: false,
    width: 'fixed',
  });

  return (
    <section
      class="web-card loc-scorecard"
      aria-label={`${scorecard.city} transit frequency scorecard`}
    >
      <div class="loc-scorecard-top">
        <div class="loc-scorecard-summary">
          <div class="loc-scorecard-kicker">CITY MEDIAN HUB</div>
          <div class="loc-scorecard-badge-row">
            <span
              class="island-shrink-0"
              dangerouslySetInnerHTML={{__html: medianBadgeHtml}}
            />
            <div class="loc-scorecard-metrics">
              <p class="loc-scorecard-headline">
                <strong>{scorecard.wdAcPct}% A–C weekdays</strong> (
                {scorecard.wdAbPct}% A–B) ·{' '}
                <strong>{scorecard.weAcPct}% A–C weekends</strong>
              </p>
              <p class="loc-scorecard-sub">
                Median across {scorecard.totalStations} indexed {hubWord}{' '}
                (highest-graded corridor per station) · {activeEvaluated}/
                {scorecard.totalStations} with {activeDayLabel} service (
                {activeDashPct}% — no service)
              </p>
            </div>
          </div>
        </div>

        <div class="loc-scorecard-actions">
          <div
            class="loc-day-switch"
            role="group"
            aria-label="Grade distribution day"
          >
            <button
              type="button"
              class={`loc-day-btn${day === 'weekday' ? ' is-active' : ''}`}
              aria-pressed={day === 'weekday'}
              onClick={() => setDay('weekday')}
            >
              Weekday
            </button>
            <button
              type="button"
              class={`loc-day-btn${day === 'weekend' ? ' is-active' : ''}`}
              aria-pressed={day === 'weekend'}
              onClick={() => setDay('weekend')}
            >
              Weekend
            </button>
          </div>

          <button
            type="button"
            class="loc-copy-btn"
            onClick={() => {
              void copyText('summary', scorecard.summaryText);
            }}
          >
            {copied === 'summary' ? 'Copied' : 'Copy summary'}
          </button>

          <a href={nearHref} class="loc-near-link">
            Check an address <span aria-hidden="true">→</span>
          </a>
        </div>
      </div>

      {distSummary.total > 0 && (
        <div class="agency-grade-wrap">
          <span class="sr-only">
            {day === 'weekday' ? 'Weekday' : 'Weekend'} station grade
            distribution for {scorecard.city}: {distSummary.srSummary} (
            {activeDashPct}% no scheduled service).
          </span>
          <div class="agency-grade-bar" aria-hidden="true">
            {distSummary.barItems.map((item) => (
              <span
                key={item.key}
                class="agency-grade-seg"
                data-grade-seg={item.attr}
                style={
                  {
                    '--seg-weight': String(item.count),
                  } as Record<string, string>
                }
              />
            ))}
          </div>
          <div class="mono agency-grade-legend" aria-hidden="true">
            {distSummary.legendItems.map((item) => (
              <span key={item.key} class="agency-grade-legend-item">
                <span class="agency-grade-dot" data-grade-seg={item.attr} />
                <span>
                  {item.label} {item.count}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {scorecard.showSpotlight && (
        <div class="loc-spotlight-grid">
          <div class="loc-spotlight-card">
            <h2 class="loc-spotlight-title">TOP CAR-LITE HUBS</h2>
            <ul class="loc-spotlight-list">
              {scorecard.topHubs.map((hub) => (
                <li key={hub.slug}>
                  <a
                    href={`/station/${encodeURIComponent(hub.slug)}`}
                    class="loc-spotlight-row"
                  >
                    <span class="loc-spotlight-name">{hub.name}</span>
                    <span
                      class="island-shrink-0"
                      dangerouslySetInnerHTML={{
                        __html: renderBadgeHtml({
                          wd: hub.wdGrade,
                          we: hub.weGrade,
                          size: 'micro',
                          lockup: 'none',
                          condense: false,
                          width: 'fixed',
                        }),
                      }}
                    />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div class="loc-spotlight-card">
            <h2 class="loc-spotlight-title">BIGGEST WEEKEND DROPS</h2>
            {scorecard.weekendDrops.length === 0 ? (
              <p class="loc-spotlight-empty">
                No weekday-to-weekend grade drops across indexed hubs.
              </p>
            ) : (
              <ul class="loc-spotlight-list">
                {scorecard.weekendDrops.map((drop) => {
                  const dropAmount =
                    rankGradeWithDash(drop.wdGrade) -
                    rankGradeWithDash(drop.weGrade);
                  const weBase = baseGradeKey(drop.weGrade);
                  const isMild =
                    dropAmount <= 1 &&
                    (weBase === 'A' || weBase === 'B' || weBase === 'C');
                  return (
                    <li key={drop.slug}>
                      <a
                        href={`/station/${encodeURIComponent(drop.slug)}`}
                        class="loc-spotlight-row"
                      >
                        <span class="loc-spotlight-name">{drop.name}</span>
                        <span
                          class={`mono loc-drop-pill${isMild ? ' is-mild' : ''}`}
                        >
                          WD {drop.wdGrade} → WE {drop.weGrade}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      <p class="loc-scale-key">
        A Great · B Good · C Solid · D Limited · F Infrequent · — No service
        (below F) · Urban C ≤10m / Regional C ≤20m eff. (~2× avg wait)
      </p>

      <div
        aria-live="polite"
        class={copyError ? 'share-status is-error' : 'sr-only'}
      >
        {copyError ??
          (copied === 'summary'
            ? `Copied ${scorecard.city} transit scorecard summary to clipboard.`
            : '')}
      </div>
    </section>
  );
}
