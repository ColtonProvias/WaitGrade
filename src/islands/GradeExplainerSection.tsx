import type {
  ExplainDayMode,
  TripGradeExplanation,
} from '../core/grade-explain.js';

/** Props for the trip grade driver breakdown and upgrade simulation section. */
export interface GradeExplainerSectionProps {
  /** Deterministic grade explanation for the currently selected day mode and tier. */
  readonly explanation: TripGradeExplanation;
  /** Currently selected explanation schedule polarity (`'weekday'` or `'weekend'`). */
  readonly explainDay: ExplainDayMode;
  /** Callback invoked when the user toggles between weekday and weekend explanations. */
  readonly onChangeDay: (day: ExplainDayMode) => void;
}

/**
 * Renders the "Why this grade" driver list and actionable headway/span targets
 * required to reach the next convenience grade tier (or maintain top tier).
 */
export function GradeExplainerSection({
  explanation,
  explainDay,
  onChangeDay,
}: GradeExplainerSectionProps) {
  return (
    <section class="trip-explain-block" aria-label="Why this grade">
      <div class="trip-explain-head">
        <div class="trip-explain-title-group">
          <div class="trip-explain-title">
            Why {explainDay === 'weekday' ? 'WD' : 'WE'}{' '}
            {explanation.currentGrade}
          </div>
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
      <div class="trip-explain-grid">
        <div class="trip-explain-col">
          <div class="trip-explain-subhead">What drives this grade</div>
          <ul class="trip-explain-list">
            {explanation.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
        {explanation.recommendations.length > 0 && (
          <div class="trip-explain-col">
            <div class="trip-explain-subhead">
              {explanation.nextGrade
                ? `To reach ${explanation.nextGrade}`
                : 'Maintaining top tier'}
            </div>
            <ul class="trip-explain-list">
              {explanation.recommendations.map((rec) => (
                <li key={rec}>{rec}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
