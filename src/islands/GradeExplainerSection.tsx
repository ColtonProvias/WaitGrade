import {useEffect, useRef} from 'preact/hooks';
import type {
  ExplainDayMode,
  TripGradeExplanation,
} from '../core/grade-explain.js';
import type {ServiceTierEvaluation, TripSnapshot} from '../core/types.js';
import {
  type SimDay,
  type SimPresetOption,
  type SimResult,
  type SimSpec,
  getAvailableSimPresets,
} from '../core/what-if.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {riderScheduleBarSvg} from '../design-system/schedule-bar.js';

/** Props for the trip grade driver breakdown and upgrade simulation section. */
export interface GradeExplainerSectionProps {
  /** Deterministic grade explanation for the currently selected day mode and tier. */
  readonly explanation: TripGradeExplanation;
  /** Currently selected explanation schedule polarity (`'weekday'` or `'weekend'`). */
  readonly explainDay: ExplainDayMode;
  /** Callback invoked when the user toggles between weekday and weekend explanations. */
  readonly onChangeDay: (day: ExplainDayMode) => void;
  /** Full trip snapshot enabling client-side what-if schedule presets. */
  readonly trip?: TripSnapshot;
  /** Active service tier evaluation used to compute preset options. */
  readonly activeTier?: ServiceTierEvaluation;
  /** Active client-side what-if simulation specification, or `null` at baseline. */
  readonly activeSim?: SimSpec | null;
  /** Before/after simulation result for `activeSim`, or `null` at baseline. */
  readonly simResult?: SimResult | null;
  /** Callback invoked when the user selects a preset or resets to baseline (`null`). */
  readonly onSelectSim?: (spec: SimSpec | null) => void;
  /** Callback invoked when the user copies a shareable `?sim=` link. */
  readonly onCopySimLink?: () => void;
  /** Callback invoked when the user copies neutral testimony citing the active simulation. */
  readonly onCopySimTestimony?: () => void;
  /** Callback invoked when the user prints the 1-page schedule evidence brief. */
  readonly onPrintBrief?: () => void;
  /** Polite clipboard feedback message surfaced after a simulator copy action. */
  readonly simCopiedFeedback?: string | null;
}

function formatSignedInt(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function formatSignedTenth(n: number): string {
  const clean = Math.abs(n) < 0.05 ? 0 : n;
  return clean <= 0 ? clean.toFixed(1) : `+${clean.toFixed(1)}`;
}

/**
 * Renders the "Why this grade" driver list, target grade cues, and the collapsible
 * client-side What-If Schedule Simulator drawer.
 */
export function GradeExplainerSection({
  explanation,
  explainDay,
  onChangeDay,
  trip,
  activeTier,
  activeSim,
  simResult,
  onSelectSim,
  onCopySimLink,
  onCopySimTestimony,
  onPrintBrief,
  simCopiedFeedback,
}: GradeExplainerSectionProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const hasActiveSim = Boolean(activeSim);
  const initialSsrOpen = useRef(hasActiveSim);

  useEffect(() => {
    if (hasActiveSim && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [hasActiveSim]);

  const simDay: SimDay = explainDay === 'weekday' ? 'wd' : 'we';
  const presetOptions: readonly SimPresetOption[] =
    trip && activeTier ? getAvailableSimPresets(trip, activeTier, simDay) : [];

  const showSimulator =
    explanation.recommendations.length > 0 ||
    Boolean(trip && activeTier && onSelectSim);

  const simAnnouncement = simCopiedFeedback
    ? simCopiedFeedback
    : simResult
      ? `${simResult.presetTitle} simulation active for ${simResult.bindingDayLabel}: WD ${simResult.afterWdGrade}, WE ${simResult.afterWeGrade}.`
      : '';

  const targetScope = simResult
    ? simResult.spec.day === 'wd'
      ? 'WD'
      : 'WE'
    : '';
  const dayAbbr = simResult
    ? simResult.bindingDayLabel === 'Weekday'
      ? 'WD'
      : simResult.bindingDayLabel === 'Saturday'
        ? 'Sat'
        : 'Sun'
    : '';

  return (
    <section class="trip-explain-block" aria-label="Why this grade">
      <div class="trip-explain-head">
        <div class="trip-explain-title-group">
          <h3 class="trip-explain-title">
            Why {explainDay === 'weekday' ? 'WD' : 'WE'}{' '}
            {explanation.currentGrade}
          </h3>
          <div
            role="group"
            aria-label="Grade explanation day"
            class="trip-day-switch"
          >
            <button
              type="button"
              aria-pressed={explainDay === 'weekday'}
              onClick={() => onChangeDay('weekday')}
              class={`trip-day-switch-btn${explainDay === 'weekday' ? ' is-active' : ''}`}
            >
              WD
            </button>
            <button
              type="button"
              aria-pressed={explainDay === 'weekend'}
              onClick={() => onChangeDay('weekend')}
              class={`trip-day-switch-btn${explainDay === 'weekend' ? ' is-active' : ''}`}
            >
              WE
            </button>
          </div>
        </div>
        <div class="trip-explain-target">
          {explanation.nextGrade
            ? explanation.nextTargetMaxHEff !== null
              ? `Next: ${explanation.nextGrade} (≤${explanation.nextTargetMaxHEff}m)`
              : `Next: ${explanation.nextGrade} (24/7)`
            : 'Top tier'}
        </div>
      </div>
      <div class="trip-explain-body">
        <div class="trip-explain-col">
          <h4 class="trip-explain-subhead">What drives this grade</h4>
          <ul class="trip-explain-list">
            {explanation.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
        {showSimulator && (
          <details
            id="what-if-simulator"
            ref={detailsRef}
            open={initialSsrOpen.current || undefined}
            class="planner-target-details"
          >
            <summary class="planner-target-summary">
              <span>
                What-If Schedule Simulator ·{' '}
                <span class="no-wrap">
                  {explanation.nextGrade
                    ? `How to reach ${explanation.nextGrade}`
                    : 'Maintaining top tier'}
                </span>
              </span>
              <span class="sim-summary-right">
                <span class="sim-summary-hint no-print">
                  $0 fleet &amp; gap-fill presets
                </span>
                <span
                  class="planner-target-chevron no-print"
                  aria-hidden="true"
                >
                  ▾
                </span>
              </span>
            </summary>
            <div class="planner-target-body">
              {trip && activeTier && onSelectSim && (
                <div class="sim-preset-controls no-print">
                  <div class="sim-preset-kicker">
                    SELECT SCENARIO (CLIENT-SIDE · $0 WORKER CPU)
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="What-If schedule scenarios"
                    class="sim-preset-group"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!(activeSim && activeSim.day === simDay)}
                      onClick={() => onSelectSim(null)}
                      class={`sim-preset-btn${!(activeSim && activeSim.day === simDay) ? ' is-active' : ''}`}
                    >
                      Baseline
                    </button>
                    {presetOptions.map((opt) => {
                      const isChecked = Boolean(
                        activeSim &&
                        activeSim.day === simDay &&
                        activeSim.preset === opt.id,
                      );
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={isChecked}
                          disabled={opt.disabled}
                          title={opt.disabledReason}
                          aria-description={opt.disabledReason}
                          onClick={() =>
                            onSelectSim({day: simDay, preset: opt.id})
                          }
                          class={`sim-preset-btn${isChecked ? ' is-active' : ''}`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {simResult && (
                <div class="sim-stage">
                  <div class="sim-stage-head">
                    <div class="sim-stage-side">
                      <span class="sim-kicker">CURRENT</span>
                      <div
                        dangerouslySetInnerHTML={{
                          __html: renderBadgeHtml({
                            wd: simResult.beforeWdGrade,
                            we: simResult.beforeWeGrade,
                            size: 'micro',
                            lockup: 'none',
                            condense: false,
                            width: 'slim',
                          }),
                        }}
                      />
                      <span class="sim-stage-sub mono">
                        {targetScope}{' '}
                        {simResult.beforeHEff !== null
                          ? `~${simResult.beforeHEff.toFixed(1)}m eff.`
                          : 'no service'}{' '}
                        · {simResult.beforeTrips} {dayAbbr} trips
                      </span>
                    </div>
                    <span class="sim-stage-arrow" aria-hidden="true">
                      →
                    </span>
                    <div class="sim-stage-side">
                      <span class="sim-kicker--sim">
                        {simResult.kickerLabel}
                      </span>
                      <div
                        dangerouslySetInnerHTML={{
                          __html: renderBadgeHtml({
                            wd: simResult.afterWdGrade,
                            we: simResult.afterWeGrade,
                            size: 'micro',
                            lockup: 'none',
                            condense: false,
                            width: 'slim',
                          }),
                        }}
                      />
                      <span class="sim-stage-sub mono">
                        {simResult.afterHEff !== null
                          ? `~${simResult.afterHEff.toFixed(1)}m eff.`
                          : 'no service'}{' '}
                        · {simResult.afterTrips} trips
                      </span>
                    </div>
                  </div>

                  <div class="sim-deltas-row mono">
                    {simResult.deltaHEff !== null ? (
                      <span class="sim-delta-chip">
                        Δ Eff. Wait: {formatSignedTenth(simResult.deltaHEff)}m
                        (~{formatSignedTenth(simResult.deltaHEff / 2)}m avg
                        wait)
                      </span>
                    ) : simResult.afterHEff !== null ? (
                      <span class="sim-delta-chip">
                        Eff. Wait: ~{simResult.afterHEff.toFixed(1)}m (~
                        {(simResult.afterHEff / 2).toFixed(1)}m avg wait)
                      </span>
                    ) : null}
                    <span class="sim-delta-chip">
                      Trips:{' '}
                      {simResult.deltaSatTrips !== undefined &&
                      simResult.deltaSunTrips !== undefined &&
                      simResult.spec.preset === 'match'
                        ? `${formatSignedInt(simResult.deltaSunTrips)} Sun / ${formatSignedInt(simResult.deltaSatTrips)} Sat`
                        : formatSignedInt(simResult.deltaTrips)}
                    </span>
                    {simResult.weekendCliffResolved && (
                      <span class="sim-delta-chip is-resolved">
                        Weekend Cliff: Resolved
                      </span>
                    )}
                  </div>

                  <div class="sim-bars-stack">
                    <div class="sim-bar-label">
                      Current {simResult.bindingDayLabel} (
                      {simResult.beforeTrips} trips)
                    </div>
                    <div
                      dangerouslySetInnerHTML={{
                        __html: riderScheduleBarSvg(
                          simResult.beforeDepartures,
                          {
                            tier: trip?.tier,
                            modes: trip?.modes,
                            uid: `sim_before_${trip?.originSlug ?? 'origin'}_${trip?.destSlug ?? 'dest'}_${simResult.spec.day}_${simResult.spec.preset}`,
                            hideAxis: true,
                          },
                        ),
                      }}
                    />
                    <div class="sim-bar-label is-after">
                      Simulated {simResult.bindingDayLabel} (
                      {simResult.afterTrips} trips)
                    </div>
                    <div
                      dangerouslySetInnerHTML={{
                        __html: riderScheduleBarSvg(simResult.afterDepartures, {
                          tier: trip?.tier,
                          modes: trip?.modes,
                          uid: `sim_after_${trip?.originSlug ?? 'origin'}_${trip?.destSlug ?? 'dest'}_${simResult.spec.day}_${simResult.spec.preset}`,
                          hideAxis: true,
                        }),
                      }}
                    />
                    <div class="sched-axis mono" aria-hidden="true">
                      {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((hr) => (
                        <span
                          key={hr}
                          class={
                            hr % 6 === 3
                              ? 'sched-axis-tick sched-axis-minor'
                              : hr === 6 || hr === 18
                                ? 'sched-axis-tick sched-axis-mid'
                                : 'sched-axis-tick'
                          }
                        >
                          {String(hr).padStart(2, '0')}:00
                        </span>
                      ))}
                    </div>
                  </div>

                  <p class="sim-prose">{simResult.summaryProse}</p>

                  <div class="sim-actions-bar no-print">
                    <button
                      type="button"
                      onClick={() => onCopySimLink?.()}
                      class="share-copy-btn"
                    >
                      Copy ?sim= Link
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopySimTestimony?.()}
                      class="share-copy-btn"
                    >
                      Copy Neutral Testimony
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onPrintBrief ? onPrintBrief() : window.print()
                      }
                      class="share-copy-btn"
                    >
                      Print 1-Page Brief
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectSim?.(null)}
                      class="sim-reset-btn"
                    >
                      Reset to baseline
                    </button>
                  </div>
                </div>
              )}

              {!simResult && explanation.recommendations.length > 0 && (
                <ul class="trip-explain-list">
                  {explanation.recommendations.map((rec) => (
                    <li key={rec}>{rec}</li>
                  ))}
                </ul>
              )}

              <div
                aria-live="polite"
                aria-atomic="true"
                class={
                  simCopiedFeedback ? 'sim-copy-feedback no-print' : 'sr-only'
                }
              >
                {simAnnouncement}
              </div>
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
