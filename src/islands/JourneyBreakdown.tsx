import './JourneyBreakdown.css';
import {shouldCondenseDaily} from '../core/tiers.js';
import {
  formatDirectOnlyTransferNote,
  getTransferLiftCue,
} from '../core/transfer-display.js';
import type {JourneyTransfer} from '../core/transfer-types.js';
import type {ServiceTierEvaluation, TripSnapshot} from '../core/types.js';
import {formatMinutes} from '../core/units.js';
import {renderGradePairHtml} from '../design-system/grade-tile.js';
import {fmtDur, modeNounsForModes} from '../design-system/tokens.js';

/** Props for the representative itinerary and transfer breakdown card section. */
export interface JourneyBreakdownProps {
  /** Full trip snapshot containing transfer and walk summaries. */
  readonly trip: TripSnapshot;
  /** Currently selected service tier evaluation. */
  readonly activeTier: ServiceTierEvaluation;
  /** Whether timed transfers improve upon direct-only weekday/weekend grades. */
  readonly hasTransferLift: boolean;
}

function normalizeLabelText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function fallbackTransferKindLabel(xfer: JourneyTransfer): string {
  if (xfer.kind === 'street-walk') {
    return 'Walk transfer';
  }
  if (xfer.kind === 'same-complex') {
    return 'Same complex';
  }
  if (xfer.kind === 'in-station') {
    return 'In-station transfer';
  }
  return xfer.walkMin > 0 ? 'Walk transfer' : 'Transfer';
}

/**
 * Returns the transfer chip label, falling back to a kind-based label when the
 * upstream label is blank or duplicates the transfer stop name(s).
 */
export function resolveTransferBadgeLabel(xfer: JourneyTransfer): string {
  const raw = xfer.label?.trim();
  if (!raw) {
    return fallbackTransferKindLabel(xfer);
  }
  const norm = normalizeLabelText(raw);
  const atNorm = normalizeLabelText(xfer.atStopName);
  const toNorm = xfer.toStopName ? normalizeLabelText(xfer.toStopName) : '';
  if (
    norm === atNorm ||
    (toNorm &&
      (norm === toNorm ||
        norm ===
          normalizeLabelText(`${xfer.atStopName} → ${xfer.toStopName}`) ||
        norm ===
          normalizeLabelText(`${xfer.atStopName} -> ${xfer.toStopName}`)))
  ) {
    return fallbackTransferKindLabel(xfer);
  }
  return raw;
}

/**
 * Returns the access/egress walk chip label, falling back to the friendly
 * directional label when missing, generic, or duplicating the stop name(s).
 */
export function resolveWalkBadgeLabel(
  walk: JourneyTransfer,
  fallback: 'Walk to station' | 'Walk from station',
  defaultRaw: 'Access walk' | 'Egress walk',
): string {
  const raw = walk.label?.trim();
  if (!raw) {
    return fallback;
  }
  const norm = normalizeLabelText(raw);
  if (
    norm === normalizeLabelText(defaultRaw) ||
    norm === normalizeLabelText(walk.atStopName) ||
    (walk.toStopName && norm === normalizeLabelText(walk.toStopName))
  ) {
    return fallback;
  }
  return raw;
}

function renderStopName(name: string, slug?: string) {
  if (!slug) {
    return name;
  }
  return (
    <a href={`/station/${slug}`} class="link trip-journey-stop-link">
      {name}
    </a>
  );
}

/**
 * Renders direct-vs-transfer disclosures and the multi-hop leg/walk itinerary chain
 * when viewing the combined service tier. Returns `null` if neither note nor chain applies.
 */
export function JourneyBreakdown({
  trip,
  activeTier,
  hasTransferLift,
}: JourneyBreakdownProps) {
  const sum = activeTier.summary;
  const transferLiftCue = getTransferLiftCue(trip, activeTier);
  const directNote = formatDirectOnlyTransferNote(sum);
  const showDirectNote = hasTransferLift && !trip.transferSummary;
  const xferSummary = trip.transferSummary;
  const modePlural = modeNounsForModes(trip.modes).plural;
  const showJourneyChain = Boolean(
    xferSummary &&
    activeTier.slug === 'combined' &&
    (xferSummary.representativeLegs.length > 0 ||
      xferSummary.accessWalk ||
      xferSummary.egressWalk),
  );

  if (!showDirectNote && !showJourneyChain) {
    return null;
  }

  return (
    <>
      {showDirectNote && (
        <div class="trip-transfer-note">
          <strong>Practical transfer note:</strong> Direct single-seat{' '}
          {modePlural} alone score{' '}
          <span class="mono">{directNote.monoLabel}</span>; timed connections
          (including walking time, 4–9 min station hub scale, and cross-agency
          transfer penalties) raise the trip convenience grade.
        </div>
      )}

      {showJourneyChain && xferSummary && (
        <section
          class="trip-journey-block"
          aria-label="Representative journey and transfers"
        >
          <div class="trip-journey-head">
            <h3 class="trip-journey-title">
              Representative journey &amp; transfers
            </h3>
            <div class="trip-journey-summary">
              {xferSummary.typicalTransfers > 0
                ? `${xferSummary.typicalTransfers} transfer${xferSummary.typicalTransfers === 1 ? '' : 's'}${(xferSummary.directTripCount ?? 0) > 0 ? ' · mixed w/ direct' : ''}`
                : (xferSummary.transferTripCount ?? 0) > 0
                  ? `Direct + ${xferSummary.maxTransfers}-transfer options`
                  : 'Direct'}
              {xferSummary.includesWalkTransfer &&
              xferSummary.totalWalkMinTypical > 0
                ? ` · ${Math.round(xferSummary.totalWalkMinTypical)} min walk`
                : ''}
              {xferSummary.spansMultipleDays ? ' · Multi-day itinerary' : ''}
            </div>
          </div>

          {(xferSummary.calculationNote ||
            (hasTransferLift && !transferLiftCue)) && (
            <p class="trip-journey-calc">
              {xferSummary.calculationNote}
              {hasTransferLift &&
                !transferLiftCue &&
                !xferSummary.calculationNote?.includes('direct alone:') && (
                  <>
                    {xferSummary.calculationNote ? ' ' : ''}
                    {directNote.grade === '—' ? (
                      directNote.weekendOnly ? (
                        'No direct single-seat weekend service.'
                      ) : (
                        'No direct single-seat service.'
                      )
                    ) : (
                      <>
                        Direct single-seat only:{' '}
                        <span class="mono">{directNote.monoLabel}</span>.
                      </>
                    )}
                  </>
                )}
            </p>
          )}

          <div class="trip-journey-chain">
            {xferSummary.accessWalk && (
              <div class="trip-journey-transfer trip-journey-walk-end">
                <div class="trip-journey-transfer-main">
                  <span class="trip-journey-transfer-badge">
                    {resolveWalkBadgeLabel(
                      xferSummary.accessWalk,
                      'Walk to station',
                      'Access walk',
                    )}
                  </span>
                  <span class="trip-journey-transfer-stops">
                    {renderStopName(
                      xferSummary.accessWalk.atStopName,
                      xferSummary.accessWalk.atStopSlug,
                    )}
                    {xferSummary.accessWalk.toStopName && (
                      <>
                        {' → '}
                        {renderStopName(
                          xferSummary.accessWalk.toStopName,
                          xferSummary.accessWalk.toStopSlug,
                        )}
                      </>
                    )}
                  </span>
                </div>
                <span class="trip-journey-transfer-timing">
                  {formatMinutes(xferSummary.accessWalk.walkMin, {
                    integer: true,
                  })}{' '}
                  walk
                </span>
              </div>
            )}

            {xferSummary.representativeLegs.map((leg, idx) => {
              const nextLeg = xferSummary.representativeLegs[idx + 1];
              const weGrade = leg.weGrade ?? '—';
              const legBadge = leg.wdGrade
                ? renderGradePairHtml({
                    wd: leg.wdGrade,
                    we: weGrade,
                    wd247: leg.wd247,
                    we247: leg.we247,
                    size: 24,
                    condense: shouldCondenseDaily(
                      leg.wdGrade,
                      weGrade,
                      leg.wd247,
                      leg.we247,
                    ),
                  })
                : '';
              const canLinkLeg = Boolean(
                leg.fromStopSlug &&
                leg.toStopSlug &&
                (leg.fromStopSlug !== trip.originSlug ||
                  leg.toStopSlug !== trip.destSlug),
              );
              const xfer = leg.transferAfter;
              const atStopSlug = xfer?.atStopSlug ?? leg.toStopSlug;
              const toStopSlug = xfer?.toStopSlug ?? nextLeg?.fromStopSlug;
              const xferLabel = xfer ? resolveTransferBadgeLabel(xfer) : '';

              return (
                <div
                  key={`${idx}-${leg.feedId}-${leg.fromStopName}-${leg.toStopName}`}
                  class="trip-journey-step"
                >
                  <div class="trip-journey-leg">
                    <div class="trip-journey-leg-head">
                      <div class="trip-journey-leg-info">
                        <div class="trip-journey-leg-top">
                          <span class="trip-journey-operator">
                            {leg.operator}
                          </span>
                          <span class="trip-journey-service">
                            {leg.serviceName}
                          </span>
                        </div>
                        {((leg.rideMinTypical !== undefined &&
                          leg.rideMinTypical > 0) ||
                          leg.wdHEff !== undefined) && (
                          <div class="trip-journey-leg-meta">
                            {leg.rideMinTypical !== undefined &&
                              leg.rideMinTypical > 0 && (
                                <span class="trip-journey-ride">
                                  ~{fmtDur(leg.rideMinTypical)} ride
                                </span>
                              )}
                            {leg.wdHEff !== undefined && (
                              <span class="trip-journey-leg-wait">
                                {leg.tier ? `${leg.tier} · ` : ''}
                                {leg.wdHEff >= 720
                                  ? 'Once daily'
                                  : `Weekday every ${formatMinutes(leg.wdHEff, {approx: true})}`}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      {legBadge && (
                        <div
                          class="trip-journey-leg-grade"
                          dangerouslySetInnerHTML={{__html: legBadge}}
                        />
                      )}
                    </div>
                    <div class="trip-journey-leg-stops">
                      {canLinkLeg ? (
                        <a
                          href={`/trip/${leg.fromStopSlug}/${leg.toStopSlug}`}
                          class="link trip-journey-leg-link"
                        >
                          {leg.fromStopName} → {leg.toStopName}
                        </a>
                      ) : (
                        <>
                          {leg.fromStopName} → {leg.toStopName}
                        </>
                      )}
                    </div>
                  </div>

                  {xfer && (
                    <div class="trip-journey-transfer">
                      <div class="trip-journey-transfer-main">
                        <span class="trip-journey-transfer-badge">
                          {xferLabel}
                        </span>
                        <span class="trip-journey-transfer-stops">
                          {renderStopName(xfer.atStopName, atStopSlug)}
                          {xfer.toStopName &&
                            xfer.toStopName !== xfer.atStopName && (
                              <>
                                {' → '}
                                {renderStopName(xfer.toStopName, toStopSlug)}
                              </>
                            )}
                        </span>
                      </div>
                      <span class="trip-journey-transfer-timing">
                        {xfer.walkMin > 0 && (
                          <span class="trip-journey-timing-part">
                            {formatMinutes(xfer.walkMin, {integer: true})} walk
                          </span>
                        )}
                        <span class="trip-journey-timing-part">
                          {formatMinutes(xfer.waitMinTypical, {
                            approx: true,
                            integer: true,
                          })}{' '}
                          wait
                        </span>
                        {xfer.penaltyMin !== undefined &&
                          xfer.penaltyMin > 0 && (
                            <span class="trip-journey-timing-part">
                              +{xfer.penaltyMin} min connection buffer
                            </span>
                          )}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}

            {xferSummary.egressWalk && (
              <div class="trip-journey-transfer trip-journey-walk-end">
                <div class="trip-journey-transfer-main">
                  <span class="trip-journey-transfer-badge">
                    {resolveWalkBadgeLabel(
                      xferSummary.egressWalk,
                      'Walk from station',
                      'Egress walk',
                    )}
                  </span>
                  <span class="trip-journey-transfer-stops">
                    {xferSummary.egressWalk.atStopName}
                    {xferSummary.egressWalk.toStopName
                      ? ` → ${xferSummary.egressWalk.toStopName}`
                      : ''}
                  </span>
                </div>
                <span class="trip-journey-transfer-timing">
                  {formatMinutes(xferSummary.egressWalk.walkMin, {
                    integer: true,
                  })}{' '}
                  walk
                </span>
              </div>
            )}
          </div>

          {xferSummary.bottleneckNote && (
            <p class="trip-journey-note">{xferSummary.bottleneckNote}</p>
          )}
        </section>
      )}
    </>
  );
}
