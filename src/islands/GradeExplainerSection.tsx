import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import type {
  ExplainDayMode,
  TripGradeExplanation,
} from '../core/grade-explain.js';
import {formatCutoff} from '../core/units.js';
import './GradeExplainerSection.css';

/** Props for the trip grade driver breakdown and next-grade steps section. */
export interface GradeExplainerSectionProps {
  /** Deterministic grade explanation for the currently selected day mode and tier. */
  readonly explanation: TripGradeExplanation;
  /** Currently selected explanation schedule polarity (`'weekday'` or `'weekend'`). */
  readonly explainDay: ExplainDayMode;
  /** Callback invoked when the user toggles between weekday and weekend explanations. */
  readonly onChangeDay: (day: ExplainDayMode) => void;
}

/**
 * Renders the "What drives this grade" driver list and quantified
 * "How to reach {nextGrade}" bullets for the active trip and day mode.
 */
export function GradeExplainerSection({
  explanation,
  explainDay,
  onChangeDay,
}: GradeExplainerSectionProps) {
  const baseGrade = explanation.currentGrade.replace('★', '');
  const isLowGrade = baseGrade === 'D' || baseGrade === 'F';
  const showNextSteps = explanation.recommendations.length > 0;
  const firstStep = explanation.recommendations[0];

  return (
    <section class="trip-explain-block" aria-label="Why this grade">
      <div class="trip-explain-head">
        <div class="trip-explain-title-group">
          <h3 class="trip-explain-title">
            Why {explainDay === 'weekday' ? 'Weekday' : 'Weekend'}{' '}
            {explanation.currentGrade}
          </h3>
          <SegmentedControl
            ariaLabel="Grade explanation day"
            options={[
              {value: 'weekday', label: 'Weekday'},
              {value: 'weekend', label: 'Weekend'},
            ]}
            value={explainDay}
            onChange={(val) => onChangeDay(val as ExplainDayMode)}
          />
        </div>
        <div class="trip-explain-target">
          {explanation.nextGrade
            ? explanation.nextTargetMaxHEff !== null
              ? `Next: ${explanation.nextGrade} (${formatCutoff('≤', explanation.nextTargetMaxHEff)})`
              : `Next: ${explanation.nextGrade} (24/7)`
            : 'Top tier'}
        </div>
      </div>

      {isLowGrade && firstStep && (
        <p class="trip-improvement-cue">{firstStep}</p>
      )}

      <div class="trip-explain-body">
        <div class="trip-explain-col">
          <h4 class="trip-explain-subhead">What drives this grade</h4>
          <ul class="trip-explain-list">
            {explanation.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
        {showNextSteps && (
          <div id="next-grade-steps" class="trip-explain-col">
            <h4 class="trip-explain-subhead">
              {explanation.nextGrade
                ? `How to reach ${explanation.nextGrade}`
                : 'Maintaining top tier'}
            </h4>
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
