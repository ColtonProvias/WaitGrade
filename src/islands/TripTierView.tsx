import {useEffect, useMemo, useState} from 'preact/hooks';
import {
  INTERPRETATION_BOUNDARY_SENTENCE,
  extractCivicLinksFromFeedMeta,
} from '../core/civic.js';
import {SITE_ORIGIN, SPEC_VERSION} from '../core/constants.js';
import {buildTripCsv, triggerFileDownload} from '../core/export.js';
import {type ExplainDayMode, explainTripGrade} from '../core/grade-explain.js';
import {
  computeWeekendPeriods,
  summarizePeriodTiming,
  WEEKDAY_PERIOD_WINDOWS,
  WEEKEND_PERIOD_WINDOWS,
} from '../core/headway.js';
import {deriveLifestyleReadout} from '../core/lifestyle.js';
import {
  TIER_THRESHOLDS,
  isWeekendCliff,
  pickWorseDay,
  shouldCondenseDaily,
} from '../core/tiers.js';
import type {
  FeedMetaEntry,
  RecentChangedBadge,
  ServiceTierEvaluation,
  TripSnapshot,
} from '../core/types.js';
import {
  type SimDay,
  type SimSpec,
  formatSimParam,
  parseSimParam,
  simulateSchedule,
} from '../core/what-if.js';
import {renderBadgeHtml} from '../design-system/badge.js';
import {riderScheduleBarSvg} from '../design-system/schedule-bar.js';
import {
  MODE_COLORS,
  baseGradeKey,
  convenienceHeadline,
  fmtDur,
  formatAvgWaitCue,
  formatPeriodMeta,
  gradeToken,
  modeNounsForModes,
  transitFirstLast,
} from '../design-system/tokens.js';
import {GradeExplainerSection} from './GradeExplainerSection.tsx';
import {JourneyBreakdown} from './JourneyBreakdown.tsx';
import {QuickActionsBar} from './QuickActionsBar.tsx';
import {ShareEmbedDrawer} from './ShareEmbedDrawer.tsx';
import {
  TripLookup,
  type LookupStationOption,
  type LookupTripPair,
} from './TripLookup.tsx';
import {useClipboardFeedback} from './use-clipboard.js';

/** Props for the interactive multi-tier trip breakdown component. */
export interface TripTierViewProps {
  trip: TripSnapshot;
  stations: readonly LookupStationOption[];
  trips: readonly LookupTripPair[];
  feedGraph?: Readonly<Record<string, readonly string[]>>;
  feedMeta?: Readonly<
    Record<string, Partial<FeedMetaEntry> & {readonly name: string}>
  >;
  originCity?: string;
  originCitySlug?: string;
  destCity?: string;
  destCitySlug?: string;
  initialService?: string;
  readonly initialSim?: string;
  recentChange?: RecentChangedBadge;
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
  feedMeta,
  originCity,
  originCitySlug,
  destCity,
  destCitySlug,
  initialService,
  initialSim,
  recentChange,
}: TripTierViewProps) {
  const initialTier = useMemo(() => {
    const param = initialService?.toLowerCase();
    const matched = param
      ? trip.tiers.find((t) => t.slug.toLowerCase() === param)
      : undefined;
    return matched ?? trip.combined;
  }, [trip.tiers, trip.combined, initialService]);

  const initialSimSpec = useMemo(() => parseSimParam(initialSim), [initialSim]);

  const [selectedSlug, setSelectedSlug] = useState(initialTier.slug);
  const [schedDay, setSchedDay] = useState<'weekday' | 'saturday' | 'sunday'>(
    () => {
      if (initialSimSpec?.day !== 'we') {
        return 'weekday';
      }
      const worse = pickWorseDay(initialTier.saturday, initialTier.sunday);
      const sunWorse =
        worse === initialTier.sunday &&
        initialTier.saturday.hEff !== initialTier.sunday.hEff;
      return sunWorse ? 'sunday' : 'saturday';
    },
  );
  const [explainDay, setExplainDay] = useState<ExplainDayMode>(
    initialSimSpec?.day === 'we' ? 'weekend' : 'weekday',
  );
  const [activeSim, setActiveSim] = useState<SimSpec | null>(initialSimSpec);
  const [liveStatus, setLiveStatus] = useState('');

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get('service')?.toLowerCase();
    const matched = param
      ? trip.tiers.find((t) => t.slug.toLowerCase() === param)
      : undefined;
    if (matched) {
      setSelectedSlug(matched.slug);
    }
    const simParsed = parseSimParam(sp.get('sim'));
    if (simParsed) {
      setActiveSim(simParsed);
      setExplainDay(simParsed.day === 'we' ? 'weekend' : 'weekday');
      if (simParsed.day === 'we') {
        const tierForSim = matched ?? trip.combined;
        const worse = pickWorseDay(tierForSim.saturday, tierForSim.sunday);
        const sunWorse =
          worse === tierForSim.sunday &&
          tierForSim.saturday.hEff !== tierForSim.sunday.hEff;
        setSchedDay(sunWorse ? 'sunday' : 'saturday');
      } else {
        setSchedDay('weekday');
      }
    }
  }, [trip.tiers, trip.combined]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    let prevOpen: boolean | null = null;
    const handleBeforePrint = () => {
      const details = document.querySelector('details.planner-target-details');
      if (details instanceof HTMLDetailsElement) {
        prevOpen = details.open;
        details.open = true;
      }
    };
    const handleAfterPrint = () => {
      if (prevOpen === null) {
        return;
      }
      const details = document.querySelector('details.planner-target-details');
      if (details instanceof HTMLDetailsElement) {
        details.open = prevOpen;
      }
      prevOpen = null;
    };
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  const activeTier: ServiceTierEvaluation = useMemo(() => {
    if (selectedSlug.toLowerCase() === 'combined') {
      return trip.combined;
    }
    return (
      trip.tiers.find(
        (t) => t.slug.toLowerCase() === selectedSlug.toLowerCase(),
      ) ?? trip.combined
    );
  }, [trip, selectedSlug]);

  const gradeExplain = useMemo(
    () => explainTripGrade(trip, activeTier, explainDay),
    [trip, activeTier, explainDay],
  );

  const simResult = useMemo(
    () => (activeSim ? simulateSchedule(trip, activeTier, activeSim) : null),
    [trip, activeTier, activeSim],
  );

  const handleSelectTier = (slug: string, tierName: string) => {
    setSelectedSlug(slug);
    setLiveStatus(`Showing ${tierName} route option.`);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (slug.toLowerCase() === 'combined') {
        url.searchParams.delete('service');
      } else {
        url.searchParams.set('service', slug);
      }
      window.history.replaceState(null, '', url.toString());
    }
  };

  const handleSelectSim = (next: SimSpec | null) => {
    if (next && !simulateSchedule(trip, activeTier, next)) {
      return;
    }
    setActiveSim(next);
    if (next) {
      setExplainDay(next.day === 'wd' ? 'weekday' : 'weekend');
      if (next.day === 'wd') {
        setSchedDay('weekday');
      } else if (schedDay === 'weekday') {
        const worse = pickWorseDay(activeTier.saturday, activeTier.sunday);
        const sunWorse =
          worse === activeTier.sunday &&
          activeTier.saturday.hEff !== activeTier.sunday.hEff;
        setSchedDay(sunWorse ? 'sunday' : 'saturday');
      }
      setLiveStatus(
        `Simulated ${next.day === 'wd' ? 'weekday' : 'weekend'} schedule scenario active.`,
      );
    } else {
      setLiveStatus('Reset schedule simulation to baseline.');
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next) {
        url.searchParams.set('sim', formatSimParam(next));
      } else {
        url.searchParams.delete('sim');
      }
      window.history.replaceState(null, '', url.toString());
    }
  };

  const sum = activeTier.summary;
  const wdDay = activeTier.weekday;
  const satDay = activeTier.saturday;
  const sunDay = activeTier.sunday;
  const weDay = pickWorseDay(satDay, sunDay);
  const weIsSunday = weDay === sunDay && satDay.hEff !== sunDay.hEff;
  const weSourceLabel =
    satDay.hEff === sunDay.hEff
      ? 'Same Sat & Sun'
      : (sunDay.hEff ?? Number.POSITIVE_INFINITY) >
          (satDay.hEff ?? Number.POSITIVE_INFINITY)
        ? 'Sunday sets weekend grade'
        : 'Saturday sets weekend grade';

  const modeNouns = modeNounsForModes(trip.modes);
  const wdToken = gradeToken(sum.weekdayGrade);
  const weToken = gradeToken(sum.weekendGrade);
  const wdAvgCue = formatAvgWaitCue(sum.weekdayHEff);
  const weAvgCue = formatAvgWaitCue(sum.weekendHEff);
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
    modes: trip.modes,
    uid: `trip_${trip.originSlug}_${trip.destSlug}_${activeTier.slug}_${schedDay}`,
    hideAxis: true,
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
        {
          label: 'AM Peak',
          window: '07:00–09:00',
          bounds: WEEKDAY_PERIOD_WINDOWS.amPeak,
          m: weekdayPeriods.amPeak,
        },
        {
          label: 'Midday',
          window: '10:00–15:00',
          bounds: WEEKDAY_PERIOD_WINDOWS.midday,
          m: weekdayPeriods.midday,
        },
        {
          label: 'PM Peak',
          window: '16:30–18:30',
          bounds: WEEKDAY_PERIOD_WINDOWS.pmPeak,
          m: weekdayPeriods.pmPeak,
        },
        {
          label: 'Evening',
          window: '19:00–23:00',
          bounds: WEEKDAY_PERIOD_WINDOWS.evening,
          m: weekdayPeriods.evening ?? {hEff: null, grade: '—', count: 0},
        },
      ]
    : null;

  const weekendPeriods = useMemo(
    () => ({
      saturday: computeWeekendPeriods(satDay.departuresMod1440, trip.tier),
      sunday: computeWeekendPeriods(sunDay.departuresMod1440, trip.tier),
    }),
    [satDay.departuresMod1440, sunDay.departuresMod1440, trip.tier],
  );

  const focusedWeekendDay: 'saturday' | 'sunday' =
    schedDay === 'sunday'
      ? 'sunday'
      : schedDay === 'saturday'
        ? 'saturday'
        : weIsSunday
          ? 'sunday'
          : 'saturday';
  const focusedWeekendCells = weekendPeriods[focusedWeekendDay];

  const isCurated = trip.sourceKind === 'curated-estimate';
  const isHaversineEst = trip.distanceSource === '1.2x_haversine';
  const distMiles = (trip.distanceKm * 0.621371).toFixed(1);
  const distText = isHaversineEst
    ? `~${trip.distanceKm.toFixed(1)} km (${distMiles} mi, est.)`
    : `${trip.distanceKm.toFixed(1)} km (${distMiles} mi)`;

  const handleScheduleDayClick = (next: 'weekday' | 'saturday' | 'sunday') => {
    setSchedDay(next);
    const nextExplain: ExplainDayMode =
      next === 'weekday' ? 'weekday' : 'weekend';
    const nextSimDay: SimDay = nextExplain === 'weekday' ? 'wd' : 'we';
    const keepActiveSimExplain = Boolean(
      activeSim && activeSim.day !== nextSimDay,
    );
    if (!keepActiveSimExplain) {
      setExplainDay(nextExplain);
    }
    setLiveStatus(
      keepActiveSimExplain
        ? `Showing ${next} departure schedule.`
        : `Showing ${next} departure schedule and grade explanation.`,
    );
  };

  const handleExportCsv = () => {
    const csv = buildTripCsv({
      originSlug: trip.originSlug,
      originName: trip.originName,
      destSlug: trip.destSlug,
      destName: trip.destName,
      distanceKm: trip.distanceKm,
      tier: trip.tier,
      modes: trip.modes,
      operators: trip.operators,
      fastestDurMin: trip.fastestDurMin,
      medianDurMin: trip.medianDurMin,
      dates: trip.dates,
      specVersion: SPEC_VERSION,
      activeTier,
      weekendPeriods,
    });
    const tierSuffix =
      activeTier.slug !== 'combined' ? `-${activeTier.slug}` : '';
    triggerFileDownload(
      csv,
      `waitgrade-${trip.originSlug}-to-${trip.destSlug}${tierSuffix}.csv`,
      'text/csv;charset=utf-8',
    );
    setLiveStatus('Exported corridor WaitGrade CSV.');
  };

  const {copied, copyError, copyText} = useClipboardFeedback(
    'Clipboard unavailable — use Share / Cite drawer below to copy.',
  );

  const extraQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (activeTier.slug !== 'combined') {
      params.set('service', activeTier.slug);
    }
    if (simResult) {
      params.set('sim', formatSimParam(simResult.spec));
    }
    const qs = params.toString();
    return qs || undefined;
  }, [activeTier.slug, simResult]);

  const effectivePageUrl = `${SITE_ORIGIN}/trip/${trip.originSlug}/${trip.destSlug}${extraQuery ? `?${extraQuery}` : ''}`;
  const testimonyCitation = `Per WaitGrade Spec v${SPEC_VERSION} (${isCurated ? 'Curated Timetable Estimate' : `GTFS Snapshots: WD ${trip.dates.weekday}, Sat ${trip.dates.saturday}, Sun ${trip.dates.sunday}`}), ${trip.originName} → ${trip.destName} (${trip.tier} tier, ${trip.distanceKm.toFixed(1)} km${activeTier.slug !== 'combined' ? `, ${activeTier.name}` : ''}) rates Weekday ${sum.weekdayGrade} (${sum.weekdayHEff !== null ? `every ~${sum.weekdayHEff.toFixed(1)}m eff. / ${formatAvgWaitCue(sum.weekdayHEff)}` : 'no service'}), Saturday ${satDay.displayGrade} (${satDay.hEff !== null ? `~${satDay.hEff.toFixed(1)}m eff.` : 'none'}), Sunday ${sunDay.displayGrade} (${sunDay.hEff !== null ? `~${sunDay.hEff.toFixed(1)}m eff.` : 'none'}). Scheduled service only (excludes real-time disruptions).${simResult ? ` ${simResult.testimonyAddendum}` : ''} ${INTERPRETATION_BOUNDARY_SENTENCE} Source: ${effectivePageUrl}`;

  const civicLinks = useMemo(
    () => extractCivicLinksFromFeedMeta(trip.feedIds, feedMeta, trip.operators),
    [trip.feedIds, feedMeta, trip.operators],
  );

  const handleCopySimLink = () => {
    void copyText('sim-link', effectivePageUrl);
  };

  const handleCopySimTestimony = () => {
    void copyText('sim-testimony', testimonyCitation);
  };

  const handlePrintBrief = () => {
    window.print();
  };

  const simCopiedFeedback = copyError
    ? copyError
    : copied === 'sim-link'
      ? 'Copied scenario link to clipboard.'
      : copied === 'sim-testimony'
        ? 'Copied neutral testimony to clipboard.'
        : null;

  const wdBase = baseGradeKey(sum.weekdayGrade);
  const weBase = baseGradeKey(sum.weekendGrade);
  const wdIsLow = wdBase === 'D' || wdBase === 'F';
  const weIsLow = weBase === 'D' || weBase === 'F';
  const showImprovementCue = wdIsLow || weIsLow;
  const hasCliff = isWeekendCliff(sum.weekdayGrade, sum.weekendGrade);
  const lowPeriodLabel =
    wdIsLow && weIsLow ? 'Weekday & weekend' : wdIsLow ? 'Weekday' : 'Weekend';
  const lowRatingLabel =
    (wdIsLow && wdBase === 'F') || (weIsLow && weBase === 'F')
      ? wdIsLow && weIsLow && wdBase !== weBase
        ? 'Limited/Infrequent'
        : 'Infrequent'
      : 'Limited';
  const cMax = bounds[2]?.[0] ?? 10;
  const dMax = bounds[3]?.[0] ?? 15;
  const tierScaleSummary = `${bounds.map(([limit, letter]) => `${letter} ≤${limit}m`).join(' · ')} · F >${maxD}m`;

  const sameCitySlug =
    originCitySlug && destCitySlug && originCitySlug === destCitySlug;

  const lifestyle = useMemo(
    () => deriveLifestyleReadout(activeTier, trip.tier, trip.modes),
    [activeTier, trip.tier, trip.modes],
  );

  const tripServiceQuery =
    activeTier.slug !== 'combined'
      ? `?service=${encodeURIComponent(activeTier.slug)}`
      : '';
  const tripPngUrl = `/og/trip/${trip.originSlug}/${trip.destSlug}.png${tripServiceQuery}`;

  const tripWatchlistItem = useMemo(
    () => ({
      id:
        activeTier.slug !== 'combined'
          ? `trip:${trip.originSlug}__${trip.destSlug}:${activeTier.slug}`
          : `trip:${trip.originSlug}__${trip.destSlug}`,
      kind: 'trip' as const,
      title: `${trip.originName} → ${trip.destName}`,
      subtitle: `${trip.operators.join(' · ')}${activeTier.slug !== 'combined' ? ` · ${activeTier.name}` : ''}`,
      href: `/trip/${trip.originSlug}/${trip.destSlug}${tripServiceQuery}`,
      wdGrade: sum.weekdayGrade,
      weGrade: sum.weekendGrade,
      condenseDaily: sum.condenseDaily,
      changeKey: `${trip.originSlug}__${trip.destSlug}`,
    }),
    [
      trip.originSlug,
      trip.destSlug,
      trip.originName,
      trip.destName,
      trip.operators,
      activeTier.slug,
      activeTier.name,
      tripServiceQuery,
      sum.weekdayGrade,
      sum.weekendGrade,
      sum.condenseDaily,
    ],
  );

  return (
    <div class={`trip-body-wrap${simResult ? ' has-active-sim' : ''}`}>
      <div class="container-narrow">
        <div class="sr-only" aria-live="polite" aria-atomic="true">
          {liveStatus}
        </div>

        <div class="print-only print-brief-masthead">
          <span>WAITGRADE SCHEDULE EVIDENCE BRIEF · SPEC v{SPEC_VERSION}</span>
          <span class="mono">
            {isCurated
              ? 'Curated Timetable Estimate'
              : `GTFS Snapshots: WD ${trip.dates.weekday} · Sat ${trip.dates.saturday} · Sun ${trip.dates.sunday}`}
          </span>
        </div>

        {/* Themed Inline Lookup Bar */}
        <div class="trip-lookup-bar no-print">
          <TripLookup
            stations={stations}
            trips={trips}
            feedGraph={feedGraph}
            feedMeta={feedMeta}
            initialOrigin={trip.originSlug}
            initialDest={trip.destSlug}
            variant="compact"
          />
        </div>

        {/* Route Header */}
        <div class="trip-header">
          <div class="trip-header-main">
            <div class="trip-header-meta">
              <span class="mono">
                {trip.originCode ?? trip.originSlug.toUpperCase()} →{' '}
                {trip.destCode ?? trip.destSlug.toUpperCase()}
              </span>{' '}
              · {trip.tier} · {distText}
              {headerRideSpan ? ` · ${headerRideSpan}` : ''} · Served by{' '}
              {trip.operators.join(' & ')}
              {(originCity && originCitySlug) || (destCity && destCitySlug) ? (
                <>
                  {' · '}
                  {sameCitySlug && originCity && originCitySlug ? (
                    <a
                      href={`/location/${originCitySlug}`}
                      class="station-city-link"
                    >
                      {originCity}
                    </a>
                  ) : (
                    <>
                      {originCity && originCitySlug && (
                        <a
                          href={`/location/${originCitySlug}`}
                          class="station-city-link"
                        >
                          {originCity}
                        </a>
                      )}
                      {originCity && originCitySlug && destCity && destCitySlug
                        ? ' → '
                        : ''}
                      {destCity && destCitySlug && (
                        <a
                          href={`/location/${destCitySlug}`}
                          class="station-city-link"
                        >
                          {destCity}
                        </a>
                      )}
                    </>
                  )}
                </>
              ) : null}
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
                {isCurated ? 'Curated Timetable Estimate' : 'Official Schedule'}
              </span>
              {!isCurated && trip.dates?.weekday ? (
                <span class="mono">
                  WD {trip.dates.weekday}
                  {trip.dates.saturday ? ` · Sat ${trip.dates.saturday}` : ''}
                  {trip.dates.sunday ? ` · Sun ${trip.dates.sunday}` : ''}
                </span>
              ) : (
                isCurated && <span>Estimated regular timetable</span>
              )}
              {recentChange && (
                <a
                  href={`/changes?q=${encodeURIComponent(trip.originName)}`}
                  class={`change-pill is-${recentChange.dir}`}
                >
                  {recentChange.dir === 'up'
                    ? 'Grade changed ↑ this week'
                    : recentChange.dir === 'down'
                      ? 'Grade changed ↓ this week'
                      : 'Updated this week'}{' '}
                  · Recent changes <span aria-hidden="true">→</span>
                </a>
              )}
            </div>
            <QuickActionsBar
              item={tripWatchlistItem}
              shareTitle={`${trip.originName} → ${trip.destName}${activeTier.slug !== 'combined' ? ` (${activeTier.name})` : ''}`}
              sharePath={`/trip/${trip.originSlug}/${trip.destSlug}${extraQuery ? `?${extraQuery}` : ''}`}
              pngUrl={tripPngUrl}
              pngDownloadName={`waitgrade-${trip.originSlug}-to-${trip.destSlug}${activeTier.slug !== 'combined' ? `-${activeTier.slug}` : ''}.png`}
            />
          </div>
          <div
            class="trip-header-badge"
            dangerouslySetInnerHTML={{__html: badgeHtml}}
          />
        </div>

        {/* Main Convenience Answer Card */}
        <div class="web-card trip-answer-card">
          <h2 class="trip-headline">
            {convenienceHeadline(
              sum.weekdayGrade,
              sum.weekendGrade,
              trip.modes,
            )}
          </h2>

          {/* Trip Options Selector */}
          {trip.tiers.length > 0 && (
            <div class="trip-tiers-block">
              <h3 class="trip-tiers-label">Trip options</h3>
              <div class="grid-4col">
                {allTierCards.map((tier) => {
                  const isActive =
                    tier.slug.toLowerCase() === activeTier.slug.toLowerCase();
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
                      onClick={() => handleSelectTier(tier.slug, tier.name)}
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
                {sum.weekdayGrade === '—' ? (
                  `No weekday ${modeNouns.plural}`
                ) : wdDay.countRaw === 1 ? (
                  `${wdToken.word} · Once daily`
                ) : (
                  <>
                    {wdToken.word} · every ~{sum.weekdayHEff?.toFixed(1)}m
                    (eff.)
                    {wdAvgCue ? (
                      <span class="trip-avg-wait-cue"> · {wdAvgCue}</span>
                    ) : null}
                  </>
                )}
              </div>
              <div class="trip-day-sub">
                {sum.weekdayGrade === '—' ? (
                  '0 scheduled weekday departures'
                ) : wdDay.countRaw === 1 ? (
                  <>
                    {wdRideSpan ? `${wdRideSpan} · ` : ''}
                    {wdSpan ? (
                      <>
                        Departs <span class="mono">{wdSpan[0]}</span> ·{' '}
                      </>
                    ) : null}
                    1 trip
                  </>
                ) : (
                  <>
                    {wdRideSpan ? `${wdRideSpan} · ` : ''}
                    {wdSpan ? (
                      <span class="mono">
                        {wdSpan[0]}–{wdSpan[1]}
                      </span>
                    ) : null}{' '}
                    ({wdDay.countRaw} {wdDay.countRaw === 1 ? 'trip' : 'trips'})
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
                {sum.weekendGrade === '—' ? (
                  `No weekend ${modeNouns.plural}`
                ) : weDay.countRaw === 1 ? (
                  `${weToken.word} · Once daily`
                ) : (
                  <>
                    {weToken.word} · every ~{sum.weekendHEff?.toFixed(1)}m
                    (eff.)
                    {weAvgCue ? (
                      <span class="trip-avg-wait-cue"> · {weAvgCue}</span>
                    ) : null}
                  </>
                )}
              </div>
              <div class="trip-day-sub">
                {sum.weekendGrade === '—' ? (
                  'Weekend service not offered'
                ) : weDay.countRaw === 1 ? (
                  <>
                    {weRideSpan ? `${weRideSpan} · ` : ''}
                    {weSpan ? (
                      <>
                        Departs <span class="mono">{weSpan[0]}</span> ·{' '}
                      </>
                    ) : null}
                    {weSourceLabel} · 1 trip
                  </>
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
                    {weSourceLabel} · {weDay.countRaw}{' '}
                    {weDay.countRaw === 1 ? 'trip' : 'trips'}
                  </>
                )}
              </div>
            </div>
          </div>

          {showImprovementCue && (
            <p class="trip-improvement-cue">
              {lowPeriodLabel} {lowRatingLabel} schedule
              {hasCliff ? ' trails weekdays' : ''} — see what it takes to reach
              D (≤{dMax}m) or C (≤{cMax}m) below.{' '}
              <a
                href="#what-if-simulator"
                onClick={() => {
                  const details = document.getElementById('what-if-simulator');
                  if (details instanceof HTMLDetailsElement) {
                    details.open = true;
                  }
                }}
                class="trip-improvement-link"
              >
                Open simulator
              </a>
            </p>
          )}

          {/* Real-Life Lifestyle Readout */}
          <div class="trip-lifestyle-block">
            <div class="trip-lifestyle-head">
              <h3 class="trip-periods-kicker">How this fits real life</h3>
              <span class="trip-periods-note">
                Headline grade stays all-day (18h)
              </span>
            </div>
            <div class="trip-lifestyle-grid">
              {lifestyle.cards.map((card) => (
                <div
                  key={card.id}
                  class="trip-lifestyle-card"
                  data-grade={gradeAttr(card.grade)}
                >
                  <div class="trip-lifestyle-top">
                    <span class="trip-lifestyle-label">{card.title}</span>
                    <span class="mono trip-lifestyle-badge">{card.grade}</span>
                  </div>
                  <div class="trip-lifestyle-detail">{card.summary}</div>
                  {card.note && (
                    <div class="trip-lifestyle-note">{card.note}</div>
                  )}
                  {card.tag && (
                    <span
                      class={`trip-lifestyle-tag ${card.tagTone === 'cliff' ? 'is-cliff' : 'is-info'}`}
                    >
                      {card.tag}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Collapsed Raw 6-Window Breakdown */}
          {((periodCards && sum.weekdayGrade !== '—') ||
            satDay.countRaw > 0 ||
            sunDay.countRaw > 0) && (
            <details class="formula-box trip-periods-details no-print">
              <summary class="trip-periods-summary">
                <span class="trip-periods-summary-title">
                  All 6 time-of-day windows
                </span>
                <span class="formula-summary-toggle">
                  <span class="trip-periods-toggle-show">
                    Show <span aria-hidden="true">▸</span>
                  </span>
                  <span class="trip-periods-toggle-hide">
                    Hide <span aria-hidden="true">▾</span>
                  </span>
                </span>
              </summary>
              <div class="formula-panel trip-periods-panel">
                {/* Weekday Peak vs. Midday vs. Evening Diagnostic Strip */}
                {periodCards && sum.weekdayGrade !== '—' && (
                  <div class="trip-periods-block">
                    <div class="trip-periods-head">
                      <h4 class="trip-periods-kicker">
                        Weekday by time of day
                      </h4>
                      <span class="trip-periods-note">
                        Overall grade uses the full active day
                      </span>
                    </div>
                    <div class="trip-periods-grid">
                      {periodCards.map((cell) => {
                        const timing = summarizePeriodTiming(
                          activeTier.weekday.departuresMod1440,
                          cell.bounds[0],
                          cell.bounds[1],
                        );
                        return (
                          <div
                            key={cell.label}
                            class="trip-period-card"
                            data-grade={gradeAttr(cell.m.grade)}
                          >
                            <div class="trip-period-top">
                              <div>
                                <span class="trip-period-label">
                                  {cell.label}
                                </span>{' '}
                                <span class="mono trip-period-window">
                                  {cell.window}
                                </span>
                              </div>
                              <span class="mono trip-period-badge">
                                {cell.m.grade}
                              </span>
                            </div>
                            <div class="trip-period-meta">
                              {formatPeriodMeta(
                                cell.m,
                                timing,
                                modeNouns.plural,
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Weekend Morning, Daytime & Evening Breakdown */}
                {(satDay.countRaw > 0 || sunDay.countRaw > 0) && (
                  <div class="trip-periods-block trip-periods-block--weekend">
                    <div class="trip-periods-head">
                      <h4 class="trip-periods-kicker">
                        {focusedWeekendDay === 'sunday' ? 'Sunday' : 'Saturday'}{' '}
                        by time of day
                      </h4>
                      <span class="trip-periods-note">
                        Sat ({satDay.displayGrade}) · Sun ({sunDay.displayGrade}
                        )
                      </span>
                    </div>
                    <div class="trip-periods-grid trip-periods-grid--three">
                      {[
                        {
                          label: 'Morning',
                          window: '06:00–09:00',
                          bounds: WEEKEND_PERIOD_WINDOWS.morning,
                          m: focusedWeekendCells.morning,
                        },
                        {
                          label: 'Daytime',
                          window: '09:00–18:00',
                          bounds: WEEKEND_PERIOD_WINDOWS.midday,
                          m: focusedWeekendCells.midday,
                        },
                        {
                          label: 'Evening',
                          window: '18:00–23:00',
                          bounds: WEEKEND_PERIOD_WINDOWS.evening,
                          m: focusedWeekendCells.evening,
                        },
                      ].map((cell) => {
                        const timing = summarizePeriodTiming(
                          (focusedWeekendDay === 'sunday' ? sunDay : satDay)
                            .departuresMod1440,
                          cell.bounds[0],
                          cell.bounds[1],
                        );
                        return (
                          <div
                            key={cell.label}
                            class="trip-period-card"
                            data-grade={gradeAttr(cell.m.grade)}
                          >
                            <div class="trip-period-top">
                              <div>
                                <span class="trip-period-label">
                                  {cell.label}
                                </span>{' '}
                                <span class="mono trip-period-window">
                                  {cell.window}
                                </span>
                              </div>
                              <span class="mono trip-period-badge">
                                {cell.m.grade}
                              </span>
                            </div>
                            <div class="trip-period-meta">
                              {formatPeriodMeta(
                                cell.m,
                                timing,
                                modeNouns.plural,
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </details>
          )}

          <JourneyBreakdown
            trip={trip}
            activeTier={activeTier}
            hasTransferLift={hasTransferLift}
          />

          <GradeExplainerSection
            explanation={gradeExplain}
            explainDay={explainDay}
            onChangeDay={(day) => {
              const targetSimDay: SimDay = day === 'weekday' ? 'wd' : 'we';
              if (activeSim && activeSim.day !== targetSimDay) {
                handleSelectSim(null);
              }
              setExplainDay(day);
              if (day === 'weekday') {
                setSchedDay('weekday');
              } else if (schedDay === 'weekday') {
                setSchedDay(weIsSunday ? 'sunday' : 'saturday');
              }
              setLiveStatus(
                `Showing ${day === 'weekday' ? 'weekday' : 'weekend'} grade explanation and schedule.`,
              );
            }}
            trip={trip}
            activeTier={activeTier}
            activeSim={simResult ? activeSim : null}
            simResult={simResult}
            onSelectSim={handleSelectSim}
            onCopySimLink={handleCopySimLink}
            onCopySimTestimony={handleCopySimTestimony}
            onPrintBrief={handlePrintBrief}
            simCopiedFeedback={simCopiedFeedback}
          />

          {/* When Vehicles Run */}
          <div class="trip-sched-section">
            <div class="trip-sched-head">
              <h3 class="trip-sched-title">
                When {modeNouns.plural} run · {activeTier.name}
              </h3>
              <div
                role="group"
                aria-label="Schedule day"
                class="trip-day-switch"
              >
                <button
                  type="button"
                  aria-pressed={schedDay === 'weekday'}
                  onClick={() => handleScheduleDayClick('weekday')}
                  class={`trip-day-switch-btn${schedDay === 'weekday' ? ' is-active' : ''}`}
                >
                  Weekday
                </button>
                <button
                  type="button"
                  aria-pressed={schedDay === 'saturday'}
                  onClick={() => handleScheduleDayClick('saturday')}
                  class={`trip-day-switch-btn${schedDay === 'saturday' ? ' is-active' : ''}`}
                >
                  Saturday
                </button>
                <button
                  type="button"
                  aria-pressed={schedDay === 'sunday'}
                  onClick={() => handleScheduleDayClick('sunday')}
                  class={`trip-day-switch-btn${schedDay === 'sunday' ? ' is-active' : ''}`}
                >
                  Sunday
                </button>
              </div>
            </div>
            <div dangerouslySetInnerHTML={{__html: schedSvg}} />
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
            <div class="trip-card-footer">
              <p class="trip-symbol-key">
                ★ 24/7 coverage · <span class="mono">WD</span> Weekday ·{' '}
                <span class="mono">WE</span> Weekend (lower of Sat/Sun) ·{' '}
                <span class="mono">eff.</span> effective wait spacing (~2× avg
                wait) · <span class="mono">—</span> No service
              </p>
              <div class="trip-card-actions">
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent('waitgrade:open-share'),
                    )
                  }
                  class="sb-text-btn trip-share-btn"
                >
                  Share / Cite
                </button>
                <span class="trip-action-sep" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  class="sb-text-btn trip-csv-btn"
                >
                  Export CSV
                </button>
                <span class="trip-action-sep" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => window.print()}
                  class="sb-text-btn trip-print-btn"
                >
                  Print Brief
                </button>
              </div>
            </div>
          </div>

          <div class="print-only print-brief-footer">
            <div class="print-brief-footer-title">
              REPRODUCIBLE SPEC v{SPEC_VERSION} TESTIMONY &amp; SIMULATION
              RECORD
            </div>
            <p class="print-brief-footer-body">{testimonyCitation}</p>
            <div class="print-brief-footer-key mono">
              Key: {tierScaleSummary} · ★ = 24/7 · — = No service ·
              waitgrade.org
            </div>
            <div class="print-brief-footer-disclaimer">
              Independent project — not affiliated with, sponsored by, or
              endorsed by any transit agency; schedules only, excludes real-time
              operations or fares.
            </div>
          </div>
        </div>

        {/* Comparison Trips */}
        {trip.comparisons && trip.comparisons.length > 0 && (
          <div class="trip-compare-block">
            <h2 class="trip-compare-label">Compare nearby trips</h2>
            <div class="grid-3col">
              {trip.comparisons.map((c) => {
                const chip = renderBadgeHtml({
                  wd: c.wdGrade,
                  we: c.weGrade,
                  size: 'micro',
                  lockup: 'none',
                  condense: shouldCondenseDaily(c.wdGrade, c.weGrade),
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
          extraQuery={extraQuery}
          attribution={
            !isCurated && trip.dates?.weekday
              ? `${trip.operators.join(' & ')} · GTFS ${trip.dates.weekday}`
              : `${trip.operators.join(' & ')} · Curated Timetable`
          }
          testimonyCitation={testimonyCitation}
          shareCardPngUrl={tripPngUrl}
          onExportCsv={handleExportCsv}
          civicLinks={civicLinks}
        />

        {/* Quiet Footer Navigation */}
        <div class="trip-footer-links">
          <div class="trip-footer-actions">
            <a href={`/station/${trip.originSlug}`} class="link">
              {trip.originName} departures <span aria-hidden="true">→</span>
            </a>
            <span class="trip-footer-sep" aria-hidden="true">
              ·
            </span>
            <a href={`/station/${trip.destSlug}`} class="link">
              {trip.destName} departures <span aria-hidden="true">→</span>
            </a>
            <span class="trip-footer-sep" aria-hidden="true">
              ·
            </span>
            <a
              href={
                isCurated
                  ? '/agencies#curated-benchmarks'
                  : trip.feedIds?.[0]
                    ? `/agencies#${trip.feedIds[0]}`
                    : '/agencies'
              }
              class="link"
            >
              Agency scope &amp; sources
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
