import {useEffect, useMemo, useState} from 'preact/hooks';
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
export function TripTierView({trip, stations, trips}: TripTierViewProps) {
  const [selectedSlug, setSelectedSlug] = useState('combined');
  const [schedDay, setSchedDay] = useState<'weekday' | 'sunday'>('weekday');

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
  const headerRideSpan =
    wdDay.minDurMin !== null
      ? formatRideSpan(wdDay.minDurMin, wdDay.medianDurMin)
      : formatRideSpan(trip.fastestDurMin, trip.medianDurMin);
  const wdRideSpan = formatRideSpan(wdDay.minDurMin, wdDay.medianDurMin);
  const weRideSpan = formatRideSpan(weDay.minDurMin, weDay.medianDurMin);
  const schedSource = schedDay === 'weekday' ? wdDay : sunDay;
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
  const periodCards = weekdayPeriods
    ? [
        {label: 'AM Peak', window: '06:30–09:30', m: weekdayPeriods.amPeak},
        {label: 'Midday', window: '09:30–16:00', m: weekdayPeriods.midday},
        {label: 'PM Peak', window: '16:00–19:00', m: weekdayPeriods.pmPeak},
      ]
    : null;

  return (
    <div class="trip-body-wrap">
      <div class="container-narrow">
        {/* Themed Inline Lookup Bar */}
        <div class="trip-lookup-bar">
          <TripLookup
            stations={stations}
            trips={trips}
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
              · {trip.tier} · {trip.distanceKm.toFixed(1)} km
              {headerRideSpan ? ` · ${headerRideSpan}` : ''} · Served by{' '}
              {trip.operators.join(' & ')}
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
            {trip.dates?.weekday && (
              <div class="trip-header-dates">
                Schedule snapshot: {trip.dates.weekday}
                {trip.dates.sunday ? ` (Sun ${trip.dates.sunday})` : ''}
              </div>
            )}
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
                      onClick={() => handleSelectTier(tier.slug)}
                      class={`trip-tier-btn${isActive ? ' is-active' : ''}`}
                    >
                      <div class="trip-tier-head">
                        <span class="trip-tier-name">{tier.name}</span>
                        <span dangerouslySetInnerHTML={{__html: tierChip}} />
                      </div>
                      <div class="trip-tier-tagline">
                        {tier.tagline}
                        {tierRideSpan ? ` · ${tierRideSpan}` : ''}
                      </div>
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
                  : `${wdToken.word} · ~${sum.weekdayHEff?.toFixed(1)}m typical wait`}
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
                  : `${weToken.word} · ~${sum.weekendHEff?.toFixed(1)}m typical wait`}
              </div>
              <div class="trip-day-sub">
                {sum.weekendGrade === '—'
                  ? 'Weekend service not offered'
                  : `${weRideSpan ? `${weRideSpan} · ` : ''}${weSourceLabel} · ${weDay.countRaw} trains`}
              </div>
            </div>
          </div>

          {/* Weekday Peak vs. Midday Diagnostic Strip */}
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
                        ? `~${cell.m.hEff.toFixed(1)}m wait · `
                        : 'No trains · '}
                      {cell.m.count} {cell.m.count === 1 ? 'trip' : 'trips'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Direct-only disclosure when timed 1-transfers lift grade */}
          {hasTransferLift && (
            <div class="trip-transfer-note">
              <strong>Practical transfer note:</strong> Direct single-seat
              trains alone score{' '}
              <span class="mono">
                WD {sum.directWeekdayGrade} ({sum.directWeekdayHEff ?? '—'}m)
              </span>
              ; fast timed connections (penalized 4–9m by station size) raise
              the trip convenience grade.
            </div>
          )}

          {/* When Trains Run */}
          <div class="trip-sched-section">
            <div class="trip-sched-head">
              <span class="trip-sched-title">
                When trains run · {activeTier.name}
              </span>
              <div class="trip-day-switch">
                <button
                  type="button"
                  onClick={() => setSchedDay('weekday')}
                  class={`trip-day-switch-btn${schedDay === 'weekday' ? ' is-active' : ''}`}
                >
                  Weekday
                </button>
                <button
                  type="button"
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
            <span>·</span>
            <a href="/about" class="link trip-footer-link">
              How grades work
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
