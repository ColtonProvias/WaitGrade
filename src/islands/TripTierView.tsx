import {useEffect, useMemo, useState} from 'preact/hooks';
import {type ExplainDayMode, explainTripGrade} from '../core/grade-explain.js';
import {computeWindowHEff} from '../core/headway.js';
import {TIER_THRESHOLDS} from '../core/tiers.js';
import type {ServiceTierEvaluation, TripSnapshot} from '../core/types.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {riderScheduleBarSvg} from '../design-system/schedule-bar.js';
import {
  MODE_COLORS,
  convenienceHeadline,
  fmtDur,
  gradeToken,
  transitFirstLast,
} from '../design-system/tokens.js';
import {ShareEmbedDrawer} from './ShareEmbedDrawer.tsx';
import {
  TripLookup,
  type LookupStationOption,
  type LookupTripPair,
} from './TripLookup.tsx';

/** Props for the interactive multi-tier trip breakdown component. */
export interface TripTierViewProps {
  trip: TripSnapshot;
  stations: readonly LookupStationOption[];
  trips: readonly LookupTripPair[];
  feedGraph?: Readonly<Record<string, readonly string[]>>;
  initialService?: string;
}

function formatRideSpan(
  minDurMin: number | null,
  medianDurMin: number | null,
): string | null {
  if (minDurMin === null || !Number.isFinite(minDurMin) || minDurMin <= 0) {
    return null;
  }
  const lo = Math.round(minDurMin);
  const hi =
    medianDurMin !== null && Number.isFinite(medianDurMin)
      ? Math.round(medianDurMin)
      : lo;
  if (hi - lo >= 5) {
    return `~${fmtDur(lo)}–${fmtDur(hi)} ride`;
  }
  return `~${fmtDur(lo)} ride`;
}

/**
 * Interactive trip detail view supporting route option switching, linked stations, and wait-colored departure charts.
 */
export function TripTierView({
  trip,
  stations,
  trips,
  feedGraph,
  initialService,
}: TripTierViewProps) {
  const initialSlug = useMemo(() => {
    const param = initialService?.toLowerCase();
    if (param && trip.tiers.some((t) => t.slug.toLowerCase() === param)) {
      return param;
    }
    return 'combined';
  }, [trip.tiers, initialService]);

  const [selectedSlug, setSelectedSlug] = useState(initialSlug);
  const [schedDay, setSchedDay] = useState<'weekday' | 'saturday' | 'sunday'>(
    'weekday',
  );
  const [explainDay, setExplainDay] = useState<ExplainDayMode>('weekday');

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get('service')?.toLowerCase();
    if (param && trip.tiers.some((t) => t.slug.toLowerCase() === param)) {
      setSelectedSlug(param);
    }
  }, [trip.tiers]);

  const activeTier: ServiceTierEvaluation = useMemo(() => {
    if (selectedSlug === 'combined') {
      return trip.combined;
    }
    return trip.tiers.find((t) => t.slug === selectedSlug) ?? trip.combined;
  }, [trip, selectedSlug]);

  const gradeExplain = useMemo(
    () => explainTripGrade(trip, activeTier, explainDay),
    [trip, activeTier, explainDay],
  );

  const handleSelectTier = (slug: string) => {
    setSelectedSlug(slug);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (slug === 'combined') {
        url.searchParams.delete('service');
      } else {
        url.searchParams.set('service', slug);
      }
      window.history.replaceState(null, '', url.toString());
    }
  };

  const sum = activeTier.summary;
  const wdDay = activeTier.weekday;
  const satDay = activeTier.saturday;
  const sunDay = activeTier.sunday;
  const weDay =
    (satDay.hEff ?? Number.POSITIVE_INFINITY) >=
    (sunDay.hEff ?? Number.POSITIVE_INFINITY)
      ? satDay
      : sunDay;
  const weSourceLabel =
    satDay.hEff === sunDay.hEff
      ? 'Same Sat & Sun'
      : (sunDay.hEff ?? Number.POSITIVE_INFINITY) >
          (satDay.hEff ?? Number.POSITIVE_INFINITY)
        ? 'Sunday sets weekend grade'
        : 'Saturday sets weekend grade';

  const wdToken = gradeToken(sum.weekdayGrade);
  const weToken = gradeToken(sum.weekendGrade);
  const wdSpan = transitFirstLast(wdDay.departuresMod1440);
  const weSpan = transitFirstLast(weDay.departuresMod1440);
  const headerRideSpan =
    wdDay.minDurMin !== null
      ? formatRideSpan(wdDay.minDurMin, wdDay.medianDurMin)
      : formatRideSpan(trip.fastestDurMin, trip.medianDurMin);
  const wdRideSpan = formatRideSpan(wdDay.minDurMin, wdDay.medianDurMin);
  const weRideSpan = formatRideSpan(weDay.minDurMin, weDay.medianDurMin);
  const schedSource =
    schedDay === 'weekday' ? wdDay : schedDay === 'saturday' ? satDay : sunDay;
  const primaryMode = trip.modes[0] ?? 'RAIL';
  const barColor = MODE_COLORS[primaryMode] ?? '#005EA5';

  const schedSvg = riderScheduleBarSvg(schedSource.departuresMod1440, {
    color: barColor,
    tier: trip.tier,
    uid: `trip_${trip.originSlug}_${trip.destSlug}_${activeTier.slug}_${schedDay}`,
  });

  const bounds = TIER_THRESHOLDS[trip.tier].bounds;
  const maxD = bounds[bounds.length - 1]?.[0] ?? 15;
  const waitLegend = [
    ...bounds.map(([limit, grade]) => ({grade, label: `≤${limit}m`})),
    {grade: 'F', label: `>${maxD}m`},
  ];

  const hasTransferLift =
    activeTier.slug === 'combined' &&
    (sum.directWeekdayGrade !== sum.weekdayGrade ||
      sum.directWeekendGrade !== sum.weekendGrade);

  const badgeHtml = renderBadgeHtml({
    wd: sum.weekdayGrade,
    we: sum.weekendGrade,
    size: 'standard',
    lockup: 'right',
    condense: sum.condenseDaily,
    width: 'slim',
  });

  const allTierCards = [trip.combined, ...trip.tiers];
  const gradeAttr = (g: string): string => {
    const clean = g.replace('★', '');
    return clean === '—' || !clean ? 'none' : clean.toLowerCase();
  };

  const weekdayPeriods = activeTier.weekdayPeriods;
  const eveningMetrics = useMemo(
    () =>
      computeWindowHEff(wdDay.departuresMod1440, 19 * 60, 23 * 60, trip.tier),
    [wdDay.departuresMod1440, trip.tier],
  );
  const periodCards = weekdayPeriods
    ? [
        {label: 'AM Peak', window: '07:00–09:00', m: weekdayPeriods.amPeak},
        {label: 'Midday', window: '10:00–15:00', m: weekdayPeriods.midday},
        {label: 'PM Peak', window: '16:30–18:30', m: weekdayPeriods.pmPeak},
        {label: 'Evening', window: '19:00–23:00', m: eveningMetrics},
      ]
    : null;

  const isCurated = /curated/i.test(trip.source ?? '');
  const isHaversineEst = trip.distanceSource === '1.2x_haversine';
  const distMiles = (trip.distanceKm * 0.621371).toFixed(1);
  const distText = isHaversineEst
    ? `~${trip.distanceKm.toFixed(1)} km (${distMiles} mi, est.)`
    : `${trip.distanceKm.toFixed(1)} km (${distMiles} mi)`;

  return (
    <div class="trip-body-wrap">
      <div class="container-narrow">
        {/* Themed Inline Lookup Bar */}
        <div class="trip-lookup-bar">
          <TripLookup
            stations={stations}
            trips={trips}
            feedGraph={feedGraph}
            initialOrigin={trip.originSlug}
            initialDest={trip.destSlug}
            variant="compact"
          />
        </div>

        {/* Route Header */}
        <div class="trip-header">
          <div>
            <div class="trip-header-meta">
              <span class="mono">
                {trip.originCode ?? trip.originSlug.toUpperCase()} →{' '}
                {trip.destCode ?? trip.destSlug.toUpperCase()}
              </span>{' '}
              · {trip.tier} · {distText}
              {headerRideSpan ? ` · ${headerRideSpan}` : ''} · Served by{' '}
              {trip.operators.join(' & ')}
              {trip.transferSummary && activeTier.slug === 'combined' && (
                <>
                  {trip.transferSummary.typicalTransfers > 0
                    ? ` · ${trip.transferSummary.typicalTransfers} transfer${trip.transferSummary.typicalTransfers === 1 ? '' : 's'}`
                    : trip.transferSummary.representativeLegs.length === 1
                      ? ' · Direct'
                      : ''}
                  {trip.transferSummary.includesWalkTransfer &&
                  trip.transferSummary.totalWalkMinTypical > 0
                    ? ` · ${Math.round(trip.transferSummary.totalWalkMinTypical)}m walk`
                    : ''}
                  {trip.transferSummary.spansMultipleDays ? ' · Multi-day' : ''}
                </>
              )}
            </div>
            <h1 class="trip-header-title">
              <a href={`/station/${trip.originSlug}`} class="trip-station-link">
                {trip.originName}
              </a>{' '}
              →{' '}
              <a href={`/station/${trip.destSlug}`} class="trip-station-link">
                {trip.destName}
              </a>
            </h1>
            <div class="trip-header-dates">
              <span
                class={`provenance-pill ${isCurated ? 'provenance-pill--curated' : 'provenance-pill--gtfs'}`}
              >
                {isCurated
                  ? 'Curated Timetable Estimate'
                  : 'GTFS Schedule Snapshot'}
              </span>
              {!isCurated && trip.dates?.weekday ? (
                <span class="mono">
                  WD {trip.dates.weekday}
                  {trip.dates.saturday ? ` · Sat ${trip.dates.saturday}` : ''}
                  {trip.dates.sunday ? ` · Sun ${trip.dates.sunday}` : ''}
                </span>
              ) : (
                isCurated && (
                  <span>Approximate regular schedule (non-GTFS)</span>
                )
              )}
              <a
                href={`/trip/${trip.destSlug}/${trip.originSlug}${activeTier.slug !== 'combined' ? `?service=${activeTier.slug}` : ''}`}
                class="soft-chip chip-action trip-reverse-btn"
                title={`Reverse direction: ${trip.destName} to ${trip.originName}`}
              >
                <span aria-hidden="true">⇄</span> Reverse trip
              </a>
            </div>
          </div>
          <div dangerouslySetInnerHTML={{__html: badgeHtml}} />
        </div>

        {/* Main Convenience Answer Card */}
        <div class="web-card trip-answer-card">
          <div class="trip-headline">
            {convenienceHeadline(sum.weekdayGrade, sum.weekendGrade)}
          </div>

          {/* Trip Options Selector */}
          {trip.tiers.length > 0 && (
            <div class="trip-tiers-block">
              <div class="trip-tiers-label">Trip options</div>
              <div class="grid-4col">
                {allTierCards.map((tier) => {
                  const isActive = tier.slug === activeTier.slug;
                  const tierRideSpan = formatRideSpan(
                    tier.weekday.minDurMin ??
                      tier.saturday.minDurMin ??
                      tier.sunday.minDurMin,
                    tier.weekday.medianDurMin ??
                      tier.saturday.medianDurMin ??
                      tier.sunday.medianDurMin,
                  );
                  const tierChip = renderBadgeHtml({
                    wd: tier.summary.weekdayGrade,
                    we: tier.summary.weekendGrade,
                    size: 'micro',
                    lockup: 'none',
                    condense: tier.summary.condenseDaily,
                    width: 'slim',
                  });
                  return (
                    <button
                      key={tier.slug}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => handleSelectTier(tier.slug)}
                      class={`trip-tier-btn${isActive ? ' is-active' : ''}`}
                    >
                      <span class="trip-tier-head">
                        <span class="trip-tier-name">{tier.name}</span>
                        <span dangerouslySetInnerHTML={{__html: tierChip}} />
                      </span>
                      <span class="trip-tier-tagline">
                        {tier.tagline}
                        {tierRideSpan ? ` · ${tierRideSpan}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Weekday & Weekend Convenience Tiles */}
          <div class="grid-2col trip-split-tiles">
            <div class="trip-day-tile" data-grade={gradeAttr(sum.weekdayGrade)}>
              <div class="trip-day-head">
                <span class="trip-day-kicker">WEEKDAYS</span>
                <span class="mono trip-day-badge">WD {sum.weekdayGrade}</span>
              </div>
              <div class="trip-day-title">
                {sum.weekdayGrade === '—'
                  ? 'No weekday trains'
                  : `${wdToken.word} · every ~${sum.weekdayHEff?.toFixed(1)}m (eff.)`}
              </div>
              <div class="trip-day-sub">
                {sum.weekdayGrade === '—' ? (
                  '0 scheduled weekday departures'
                ) : (
                  <>
                    {wdRideSpan ? `${wdRideSpan} · ` : ''}
                    {wdSpan ? (
                      <span class="mono">
                        {wdSpan[0]}–{wdSpan[1]}
                      </span>
                    ) : null}{' '}
                    ({wdDay.countRaw} trips)
                  </>
                )}
              </div>
            </div>

            <div class="trip-day-tile" data-grade={gradeAttr(sum.weekendGrade)}>
              <div class="trip-day-head">
                <span class="trip-day-kicker">WEEKENDS</span>
                <span class="mono trip-day-badge">WE {sum.weekendGrade}</span>
              </div>
              <div class="trip-day-title">
                {sum.weekendGrade === '—'
                  ? 'No weekend service'
                  : `${weToken.word} · every ~${sum.weekendHEff?.toFixed(1)}m (eff.)`}
              </div>
              <div class="trip-day-sub">
                {sum.weekendGrade === '—' ? (
                  'Weekend service not offered'
                ) : (
                  <>
                    {weRideSpan ? `${weRideSpan} · ` : ''}
                    {weSpan ? (
                      <>
                        <span class="mono">
                          {weSpan[0]}–{weSpan[1]}
                        </span>
                        {' · '}
                      </>
                    ) : null}
                    {weSourceLabel} · {weDay.countRaw} trips
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Weekday Peak vs. Midday vs. Evening Diagnostic Strip */}
          {periodCards && sum.weekdayGrade !== '—' && (
            <div class="trip-periods-block">
              <div class="trip-periods-head">
                <span class="trip-periods-kicker">Weekday by time of day</span>
                <span class="trip-periods-note">
                  Headline grade stays all-day (18h)
                </span>
              </div>
              <div class="trip-periods-grid">
                {periodCards.map((cell) => (
                  <div
                    key={cell.label}
                    class="trip-period-card"
                    data-grade={gradeAttr(cell.m.grade)}
                  >
                    <div class="trip-period-top">
                      <div>
                        <span class="trip-period-label">{cell.label}</span>{' '}
                        <span class="mono trip-period-window">
                          {cell.window}
                        </span>
                      </div>
                      <span class="mono trip-period-badge">{cell.m.grade}</span>
                    </div>
                    <div class="trip-period-meta">
                      {cell.m.hEff !== null
                        ? `every ~${cell.m.hEff.toFixed(1)}m · `
                        : 'No trains · '}
                      {cell.m.count} {cell.m.count === 1 ? 'trip' : 'trips'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Direct-only disclosure when timed 1-transfers lift grade */}
          {hasTransferLift && !trip.transferSummary && (
            <div class="trip-transfer-note">
              <strong>Practical transfer note:</strong> Direct single-seat
              trains alone score{' '}
              <span class="mono">
                WD {sum.directWeekdayGrade} ({sum.directWeekdayHEff ?? '—'}m)
              </span>
              ; timed connections (with 4–9m transfer friction by station size)
              raise the trip convenience grade.
            </div>
          )}

          {/* Multi-hop representative journey and transfers */}
          {trip.transferSummary &&
            activeTier.slug === 'combined' &&
            (trip.transferSummary.representativeLegs.length > 0 ||
              trip.transferSummary.accessWalk ||
              trip.transferSummary.egressWalk) && (
              <section
                class="trip-journey-block"
                aria-label="Representative journey and transfers"
              >
                <div class="trip-journey-head">
                  <div class="trip-journey-title">
                    Representative journey &amp; transfers
                  </div>
                  <div class="trip-journey-summary">
                    {trip.transferSummary.typicalTransfers > 0
                      ? `${trip.transferSummary.typicalTransfers} transfer${trip.transferSummary.typicalTransfers === 1 ? '' : 's'}${(trip.transferSummary.directTripCount ?? 0) > 0 ? ' · mixed w/ direct' : ''}`
                      : (trip.transferSummary.transferTripCount ?? 0) > 0
                        ? `Direct + ${trip.transferSummary.maxTransfers}-transfer options`
                        : 'Direct'}
                    {trip.transferSummary.includesWalkTransfer &&
                    trip.transferSummary.totalWalkMinTypical > 0
                      ? ` · ${Math.round(trip.transferSummary.totalWalkMinTypical)} min walk`
                      : ''}
                    {trip.transferSummary.spansMultipleDays
                      ? ' · Multi-day itinerary'
                      : ''}
                  </div>
                </div>

                {(trip.transferSummary.calculationNote || hasTransferLift) && (
                  <p class="trip-journey-calc">
                    {trip.transferSummary.calculationNote}
                    {hasTransferLift &&
                      !trip.transferSummary.calculationNote?.includes(
                        'direct alone:',
                      ) && (
                        <>
                          {trip.transferSummary.calculationNote ? ' ' : ''}
                          Direct single-seat only:{' '}
                          <span class="mono">
                            WD {sum.directWeekdayGrade} (
                            {sum.directWeekdayHEff !== null
                              ? `${sum.directWeekdayHEff}m`
                              : '—'}
                            )
                          </span>
                          .
                        </>
                      )}
                  </p>
                )}

                <div class="trip-journey-chain">
                  {trip.transferSummary.accessWalk && (
                    <div class="trip-journey-transfer trip-journey-walk-end">
                      <span class="trip-journey-transfer-badge">
                        {!trip.transferSummary.accessWalk.label ||
                        trip.transferSummary.accessWalk.label === 'Access walk'
                          ? 'Walk to station'
                          : trip.transferSummary.accessWalk.label}
                      </span>
                      <span class="trip-journey-transfer-stops">
                        {trip.transferSummary.accessWalk.atStopName}
                        {trip.transferSummary.accessWalk.toStopName
                          ? ` → ${trip.transferSummary.accessWalk.toStopName}`
                          : ''}
                      </span>
                      <span class="trip-journey-transfer-timing">
                        {Math.round(trip.transferSummary.accessWalk.walkMin)}m
                        walk
                      </span>
                    </div>
                  )}

                  {trip.transferSummary.representativeLegs.map((leg, idx) => {
                    const legBadge = leg.wdGrade
                      ? renderBadgeHtml({
                          wd: leg.wdGrade,
                          we: leg.weGrade ?? '—',
                          size: 'micro',
                          lockup: 'none',
                          condense:
                            leg.wdGrade === (leg.weGrade ?? '—') &&
                            leg.wdGrade !== '—',
                          width: 'slim',
                        })
                      : '';
                    const canLinkLeg = Boolean(
                      leg.fromStopSlug &&
                      leg.toStopSlug &&
                      (leg.fromStopSlug !== trip.originSlug ||
                        leg.toStopSlug !== trip.destSlug),
                    );
                    const xfer = leg.transferAfter;
                    const xferLabel = xfer
                      ? (xfer.label ??
                        (xfer.kind === 'street-walk'
                          ? 'Walk transfer'
                          : xfer.kind === 'same-complex'
                            ? 'Same complex'
                            : xfer.kind === 'in-station'
                              ? 'In-station transfer'
                              : xfer.walkMin > 0
                                ? 'Walk transfer'
                                : 'Transfer'))
                      : '';

                    return (
                      <div
                        key={`${idx}-${leg.feedId}-${leg.fromStopName}-${leg.toStopName}`}
                        class="trip-journey-step"
                      >
                        <div class="trip-journey-leg">
                          <div class="trip-journey-leg-head">
                            <div class="trip-journey-leg-top">
                              <span class="trip-journey-operator">
                                {leg.operator}
                              </span>
                              <span class="trip-journey-service">
                                {leg.serviceName}
                              </span>
                              {leg.rideMinTypical !== undefined &&
                                leg.rideMinTypical > 0 && (
                                  <span class="trip-journey-ride">
                                    ~{Math.round(leg.rideMinTypical)}m ride
                                  </span>
                                )}
                              {leg.wdHEff !== undefined && (
                                <span class="trip-journey-leg-wait">
                                  every ~{leg.wdHEff.toFixed(1)}m
                                </span>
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
                            <span class="trip-journey-transfer-badge">
                              {xferLabel}
                            </span>
                            <span class="trip-journey-transfer-stops">
                              {xfer.atStopName}
                              {xfer.toStopName &&
                              xfer.toStopName !== xfer.atStopName
                                ? ` → ${xfer.toStopName}`
                                : ''}
                            </span>
                            <span class="trip-journey-transfer-timing">
                              {xfer.walkMin > 0
                                ? `${Math.round(xfer.walkMin)}m walk · `
                                : ''}
                              ~{Math.round(xfer.waitMinTypical)}m wait
                              {xfer.penaltyMin !== undefined &&
                              xfer.penaltyMin > 0
                                ? ` · +${xfer.penaltyMin}m transfer friction`
                                : ''}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {trip.transferSummary.egressWalk && (
                    <div class="trip-journey-transfer trip-journey-walk-end">
                      <span class="trip-journey-transfer-badge">
                        {!trip.transferSummary.egressWalk.label ||
                        trip.transferSummary.egressWalk.label === 'Egress walk'
                          ? 'Walk from station'
                          : trip.transferSummary.egressWalk.label}
                      </span>
                      <span class="trip-journey-transfer-stops">
                        {trip.transferSummary.egressWalk.atStopName}
                        {trip.transferSummary.egressWalk.toStopName
                          ? ` → ${trip.transferSummary.egressWalk.toStopName}`
                          : ''}
                      </span>
                      <span class="trip-journey-transfer-timing">
                        {Math.round(trip.transferSummary.egressWalk.walkMin)}m
                        walk
                      </span>
                    </div>
                  )}
                </div>

                {trip.transferSummary.bottleneckNote && (
                  <p class="trip-journey-note">
                    {trip.transferSummary.bottleneckNote}
                  </p>
                )}
              </section>
            )}

          {/* Why this grade & what is needed for the next grade */}
          <section class="trip-explain-block" aria-label="Why this grade">
            <div class="trip-explain-head">
              <div class="trip-explain-title-group">
                <div class="trip-explain-title">
                  Why {explainDay === 'weekday' ? 'WD' : 'WE'}{' '}
                  {gradeExplain.currentGrade}
                </div>
                <div
                  role="group"
                  aria-label="Grade explanation day"
                  class="trip-day-switch"
                >
                  <button
                    type="button"
                    aria-pressed={explainDay === 'weekday'}
                    onClick={() => setExplainDay('weekday')}
                    class={`trip-day-switch-btn${explainDay === 'weekday' ? ' is-active' : ''}`}
                  >
                    WD
                  </button>
                  <button
                    type="button"
                    aria-pressed={explainDay === 'weekend'}
                    onClick={() => setExplainDay('weekend')}
                    class={`trip-day-switch-btn${explainDay === 'weekend' ? ' is-active' : ''}`}
                  >
                    WE
                  </button>
                </div>
              </div>
              <div class="trip-explain-target">
                {gradeExplain.nextGrade
                  ? gradeExplain.nextTargetMaxHEff !== null
                    ? `Next: ${gradeExplain.nextGrade} (≤${gradeExplain.nextTargetMaxHEff}m)`
                    : `Next: ${gradeExplain.nextGrade} (24/7)`
                  : 'Top tier'}
              </div>
            </div>
            <div class="trip-explain-grid">
              <div class="trip-explain-col">
                <div class="trip-explain-subhead">What drives this grade</div>
                <ul class="trip-explain-list">
                  {gradeExplain.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
              {gradeExplain.recommendations.length > 0 && (
                <div class="trip-explain-col">
                  <div class="trip-explain-subhead">
                    {gradeExplain.nextGrade
                      ? `To reach ${gradeExplain.nextGrade}`
                      : 'Maintaining top tier'}
                  </div>
                  <ul class="trip-explain-list">
                    {gradeExplain.recommendations.map((rec) => (
                      <li key={rec}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {/* When Trains Run */}
          <div class="trip-sched-section">
            <div class="trip-sched-head">
              <span class="trip-sched-title">
                When trains run · {activeTier.name}
              </span>
              <div
                role="group"
                aria-label="Schedule day"
                class="trip-day-switch"
              >
                <button
                  type="button"
                  aria-pressed={schedDay === 'weekday'}
                  onClick={() => setSchedDay('weekday')}
                  class={`trip-day-switch-btn${schedDay === 'weekday' ? ' is-active' : ''}`}
                >
                  Weekday
                </button>
                <button
                  type="button"
                  aria-pressed={schedDay === 'saturday'}
                  onClick={() => setSchedDay('saturday')}
                  class={`trip-day-switch-btn${schedDay === 'saturday' ? ' is-active' : ''}`}
                >
                  Saturday
                </button>
                <button
                  type="button"
                  aria-pressed={schedDay === 'sunday'}
                  onClick={() => setSchedDay('sunday')}
                  class={`trip-day-switch-btn${schedDay === 'sunday' ? ' is-active' : ''}`}
                >
                  Sunday
                </button>
              </div>
            </div>
            <div dangerouslySetInnerHTML={{__html: schedSvg}} />
            <div class="chart-grade-legend">
              {waitLegend.map((item) => (
                <span key={item.grade} class="chart-grade-item">
                  <span
                    class="chart-grade-swatch"
                    data-grade={item.grade.toLowerCase()}
                  />
                  <span class="mono">
                    {item.grade} {item.label}
                  </span>
                </span>
              ))}
            </div>
            <p class="trip-symbol-key">
              <span aria-hidden="true">★</span> 24/7 coverage ·{' '}
              <span class="mono">WD</span> Weekday ·{' '}
              <span class="mono">WE</span> Weekend (lower of Sat/Sun) ·{' '}
              <span class="mono">eff.</span> effective wait spacing ·{' '}
              <span class="mono">—</span> No service
            </p>
          </div>
        </div>

        {/* Comparison Trips */}
        {trip.comparisons && trip.comparisons.length > 0 && (
          <div class="trip-compare-block">
            <div class="trip-compare-label">Compare nearby trips</div>
            <div class="grid-3col">
              {trip.comparisons.map((c) => {
                const chip = renderBadgeHtml({
                  wd: c.wdGrade,
                  we: c.weGrade,
                  size: 'micro',
                  lockup: 'none',
                  condense: c.wdGrade === c.weGrade && c.wdGrade !== '—',
                });
                return (
                  <a
                    key={c.label}
                    href={c.tripSlug ? `/trip/${c.tripSlug}` : '/explore'}
                    class="web-card trip-compare-card"
                  >
                    <div class="island-min0">
                      <div class="trip-compare-name">{c.label}</div>
                      <div class="trip-compare-meta">{c.meta}</div>
                    </div>
                    <span dangerouslySetInnerHTML={{__html: chip}} />
                  </a>
                );
              })}
            </div>
          </div>
        )}

        <ShareEmbedDrawer
          title={`${trip.originName} → ${trip.destName}${activeTier.slug !== 'combined' ? ` (${activeTier.name})` : ''}`}
          pagePath={`/trip/${trip.originSlug}/${trip.destSlug}`}
          badgePath={`/badge/trip/${trip.originSlug}/${trip.destSlug}.svg`}
          jsonApiPath={`/api/v1/trip/${trip.originSlug}/${trip.destSlug}${activeTier.slug !== 'combined' ? `?service=${activeTier.slug}` : ''}`}
          wdGrade={sum.weekdayGrade}
          weGrade={sum.weekendGrade}
          wdSub={
            sum.weekdayHEff !== null
              ? `${sum.weekdayHEff.toFixed(1)}m`
              : undefined
          }
          weSub={
            sum.weekendHEff !== null
              ? `${sum.weekendHEff.toFixed(1)}m`
              : undefined
          }
          extraQuery={
            activeTier.slug !== 'combined'
              ? `service=${activeTier.slug}`
              : undefined
          }
          attribution={
            !isCurated && trip.dates?.weekday
              ? `${trip.operators.join(' & ')} · GTFS ${trip.dates.weekday}`
              : `${trip.operators.join(' & ')} · Curated Timetable`
          }
        />

        {/* Quiet Footer Row */}
        <div class="trip-footer-links">
          <div class="trip-footer-actions">
            <a href={`/station/${trip.originSlug}`} class="link">
              {trip.originName} departures →
            </a>
            <span>·</span>
            <a href={`/station/${trip.destSlug}`} class="link">
              {trip.destName} departures →
            </a>
          </div>
          <div class="trip-footer-actions">
            <a
              href={`/badge/trip/${trip.originSlug}/${trip.destSlug}.svg${activeTier.slug !== 'combined' ? `?service=${activeTier.slug}` : ''}`}
              class="link trip-footer-link"
            >
              Embed badge
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={`/api/v1/trip/${trip.originSlug}/${trip.destSlug}${activeTier.slug !== 'combined' ? `?service=${activeTier.slug}` : ''}`}
              class="link trip-footer-link"
            >
              JSON
            </a>
            <span aria-hidden="true">·</span>
            <a href="/sources" class="link trip-footer-link">
              Data sources
            </a>
            <span aria-hidden="true">·</span>
            <a href="/about" class="link trip-footer-link">
              How grades work
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
