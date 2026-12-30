import {useEffect, useRef} from 'preact/hooks';
import {SegmentedControl} from '../components/ui/SegmentedControl.tsx';
import type {
  ExplainDayMode,
  TripGradeExplanation,
} from '../core/grade-explain.js';
import {formatGradeText} from '../core/grade-labels.js';
import {formatClockHhmm} from '../core/headway.js';
import {TIER_THRESHOLDS, pickWorseDay} from '../core/tiers.js';
import type {ServiceTierEvaluation, TripSnapshot} from '../core/types.js';
import {
  formatCutoff,
  formatDistanceKm,
  formatHours,
  formatMinutes,
} from '../core/units.js';
import {renderGradeTileHtml} from '../design-system/grade-tile.js';
import './TripMathDialog.css';

/** Props for the native `<dialog>` grade calculation walkthrough modal. */
export interface TripMathDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly day: ExplainDayMode;
  readonly onChangeDay: (day: ExplainDayMode) => void;
  readonly trip: TripSnapshot;
  readonly activeTier: ServiceTierEvaluation;
  readonly explanation: TripGradeExplanation;
  readonly triggerRef?: {readonly current: HTMLButtonElement | null};
}

/**
 * Native `<dialog>` showing step-by-step WaitGrade arithmetic for the active trip and day polarity.
 */
export function TripMathDialog({
  open,
  onClose,
  day,
  onChangeDay,
  trip,
  activeTier,
  explanation,
  triggerRef,
}: TripMathDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      triggerRef?.current?.focus();
    }
  }, [open, triggerRef]);

  const sat = activeTier.saturday;
  const sun = activeTier.sunday;
  const weDay = pickWorseDay(sat, sun);
  const weLabel =
    sat.hEff === sun.hEff
      ? 'Weekend (Sat & Sun tied)'
      : weDay === sun
        ? 'Sunday (sets Weekend grade)'
        : 'Saturday (sets Weekend grade)';
  const metric = day === 'weekday' ? activeTier.weekday : weDay;
  const dayLabel = day === 'weekday' ? 'Weekday' : weLabel;

  const bounds = TIER_THRESHOLDS[trip.tier].bounds;
  const maxD = bounds[bounds.length - 1]?.[0] ?? 15;
  const cutoffsText = `${bounds.map(([limit, letter]) => `${letter} ${formatCutoff('≤', limit)}`).join(' · ')} · F ${formatCutoff('>', maxD)}`;
  const distText = formatDistanceKm(trip.distanceKm, {includeMiles: true});
  const windowRange = metric.excisedWindow
    ? `${formatClockHhmm(metric.excisedWindow[0])}–${formatClockHhmm(metric.excisedWindow[1])}`
    : null;

  const tileHtml = renderGradeTileHtml(explanation.currentGrade, {
    size: 44,
    is247: explanation.currentIs247,
    ariaLabel: `${day === 'weekday' ? 'Weekday' : 'Weekend'} WaitGrade ${formatGradeText(explanation.currentGrade, explanation.currentIs247)}`,
  });

  const handleBackdropClick = (e: MouseEvent) => {
    if (e.target === dialogRef.current) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      class="trip-math-dialog"
      aria-labelledby="trip-math-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) {
          onClose();
        }
      }}
      onClick={handleBackdropClick}
    >
      <div class="trip-math-head">
        <div>
          <h2 id="trip-math-dialog-title" class="trip-math-title">
            How this grade is calculated
          </h2>
          <p class="trip-math-subtitle">
            {trip.originName} → {trip.destName}
            {activeTier.slug !== 'combined' ? ` · ${activeTier.name}` : ''}
          </p>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          aria-label="Close calculation dialog"
          onClick={onClose}
        >
          Close
        </button>
      </div>

      <div class="trip-math-body">
        <div class="trip-math-controls">
          <SegmentedControl
            ariaLabel="Calculation day polarity"
            options={[
              {value: 'weekday', label: 'Weekday'},
              {value: 'weekend', label: 'Weekend'},
            ]}
            value={day}
            onChange={(val) => onChangeDay(val as ExplainDayMode)}
          />
          <div class="trip-math-badge-wrap">
            <span class="trip-math-day-label">{dayLabel}</span>
            <span dangerouslySetInnerHTML={{__html: tileHtml}} />
          </div>
        </div>

        <ol class="trip-math-steps">
          <li class="trip-math-step">
            <span class="trip-math-step-label">
              1. Distance tier &amp; cutoffs
            </span>
            <span class="trip-math-step-value mono">
              {trip.tier} · {distText}
            </span>
            <span class="trip-math-step-detail mono">{cutoffsText}</span>
          </li>

          <li class="trip-math-step">
            <span class="trip-math-step-label">
              2. Active service window (W) &amp; quiet overnight window (M)
            </span>
            <span class="trip-math-step-value mono">
              W = {Math.round(metric.wMin)} min ({formatHours(metric.wMin)}) · M
              = {Math.round(metric.mMin)} min ({formatHours(metric.mMin)})
            </span>
            <span class="trip-math-step-detail">
              {windowRange
                ? `Quiet overnight window set aside (not counted): ${windowRange}. `
                : 'No quiet overnight window set aside. '}
              {metric.countRaw} total{' '}
              {metric.countRaw === 1 ? 'departure' : 'departures'} (
              {metric.countActive} inside the active service window).
            </span>
          </li>

          <li class="trip-math-step">
            <span class="trip-math-step-label">
              3. Effective spacing &amp; average wait
            </span>
            {metric.hEff !== null && metric.sumSqMin2 !== null ? (
              <>
                <span class="trip-math-step-value mono">
                  {Math.round(metric.sumSqMin2).toLocaleString('en-US')} min² ÷{' '}
                  {Math.round(metric.wMin)} min = {formatMinutes(metric.hEff)}{' '}
                  effective spacing
                </span>
                <span class="trip-math-step-detail">
                  Sum of squared gaps between departures divided by the active
                  window (so uneven gaps weigh more). Random-arrival average
                  wait is {formatMinutes(metric.hEff / 2, {approx: true})}.
                </span>
              </>
            ) : (
              <span class="trip-math-step-value">
                No scheduled departures — grade —
              </span>
            )}
          </li>
        </ol>

        {explanation.reasons.length > 0 && (
          <div>
            <h3 class="trip-math-reasons-head">Grade drivers</h3>
            <ul class="trip-math-reasons-list">
              {explanation.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div class="trip-math-foot">
        <div class="trip-math-links">
          <a href="/methodology" class="link trip-math-link">
            Methodology walkthrough →
          </a>
          <a href="/spec" class="link trip-math-link">
            Full Spec →
          </a>
        </div>
        <button type="button" class="btn btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
}
