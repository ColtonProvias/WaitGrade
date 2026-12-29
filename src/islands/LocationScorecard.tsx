import {useMemo, useState} from 'preact/hooks';
import {
  type LocationScorecardData,
  rankGradeWithDash,
} from '../core/scorecard.js';
import type {GradeDistribution, RegionId} from '../core/types.js';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import {formatCutoff} from '../core/units.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {baseGradeKey} from '../design-system/tokens.js';
import {useClipboardFeedback} from './use-clipboard.js';
import './LocationScorecard.css';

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
      srParts.length > 0 ? srParts.join(', ') : 'No stations evaluated',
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
  const medianBadgeHtml = renderGradePairHtml({
    wd: scorecard.medianWdGrade,
    we: scorecard.medianWeGrade,
    size: 30,
    condense: false,
  });

  return (
    <section
      class="wg-panel wg-stack loc-card"
      aria-label={`${scorecard.city} transit frequency scorecard`}
    >
      <div class="loc-top">
        <div class="loc-summary">
          <div class="wg-kicker">CITY MEDIAN HUB</div>
          <div class="loc-badge-row">
            <span
              class="loc-shrink"
              dangerouslySetInnerHTML={{__html: medianBadgeHtml}}
            />
            <div class="loc-metrics">
              <p class="loc-headline">
                <strong>{scorecard.wdAcPct}% A–C weekdays</strong> (
                {scorecard.wdAbPct}% A–B) ·{' '}
                <strong>{scorecard.weAcPct}% A–C weekends</strong>
              </p>
              <p class="loc-sub">
                Median across {scorecard.totalStations} {hubWord}{' '}
                (highest-graded route per station) · {activeEvaluated}/
                {scorecard.totalStations} with {activeDayLabel} service (
                {activeDashPct}% — no service)
              </p>
            </div>
          </div>
        </div>

        <div class="loc-actions">
          <SegmentedControl
            ariaLabel="Grade distribution day"
            value={day}
            options={[
              {value: 'weekday', label: 'Weekday'},
              {value: 'weekend', label: 'Weekend'},
            ]}
            onChange={(next) => setDay(next as 'weekday' | 'weekend')}
          />

          <button
            type="button"
            class="btn btn-outline btn-sm"
            onClick={() => {
              void copyText('summary', scorecard.summaryText);
            }}
          >
            {copied === 'summary' ? 'Copied' : 'Copy summary'}
          </button>

          <a href={nearHref} class="btn btn-outline btn-sm">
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
        <div class="loc-spotlights">
          <div class="wg-stack wg-stack--sm">
            <h2 class="wg-kicker">TOP CAR-LITE HUBS</h2>
            <ul class="loc-spot-list">
              {scorecard.topHubs.map((hub) => (
                <li key={hub.slug}>
                  <a
                    href={`/station/${encodeURIComponent(hub.slug)}`}
                    class="loc-spot-row"
                  >
                    <span class="loc-spot-name">{hub.name}</span>
                    <span
                      class="loc-shrink"
                      dangerouslySetInnerHTML={{
                        __html: renderGradePairHtml({
                          wd: hub.wdGrade,
                          we: hub.weGrade,
                          size: 24,
                          condense: false,
                          fixedWidth: true,
                        }),
                      }}
                    />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div class="wg-stack wg-stack--sm">
            <h2 class="wg-kicker">BIGGEST WEEKEND DROPS</h2>
            {scorecard.weekendDrops.length === 0 ? (
              <p class="wg-muted">
                No weekday-to-weekend grade drops across hubs.
              </p>
            ) : (
              <ul class="loc-spot-list">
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
                        class="loc-spot-row"
                      >
                        <span class="loc-spot-name">{drop.name}</span>
                        <span
                          class={`mono loc-drop-pill${isMild ? ' is-mild' : ''}`}
                        >
                          Weekday {drop.wdGrade} → Weekend {drop.weGrade}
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

      <p class="loc-sub">
        A Great · B Good · C Solid · D Limited · F Infrequent · — No service
        (below F) · Urban C {formatCutoff('≤', 10)} / Regional C{' '}
        {formatCutoff('≤', 20)} effective spacing
      </p>

      <div aria-live="polite" class={copyError ? 'loc-copy-error' : 'sr-only'}>
        {copyError ??
          (copied === 'summary'
            ? `Copied ${scorecard.city} transit scorecard summary to clipboard.`
            : '')}
      </div>
    </section>
  );
}
