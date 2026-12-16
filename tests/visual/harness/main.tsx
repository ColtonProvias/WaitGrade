import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/atkinson-hyperlegible-mono';
import '../../../src/styles/global.css';
import '../../../src/styles/pages.css';
import '../../../src/styles/islands.css';
import './harness.css';

import {render, type ComponentChildren} from 'preact';
import {useState} from 'preact/hooks';
import {
  explainTripGrade,
  type ExplainDayMode,
} from '../../../src/core/grade-explain.js';
import type {CivicSubmissionLink} from '../../../src/core/types.js';
import {
  parseSimParam,
  simulateSchedule,
  type SimSpec,
} from '../../../src/core/what-if.js';
import {
  renderBadgeHtml,
  renderBadgeSvg,
  type BadgeLockup,
  type BadgeSize,
} from '../../../src/design-system/badge.js';
import {riderScheduleBarSvg} from '../../../src/design-system/schedule-bar.js';
import {AgenciesDirectory} from '../../../src/islands/AgenciesDirectory.tsx';
import {BadgePlayground} from '../../../src/islands/BadgePlayground.tsx';
import {ChangesFeed} from '../../../src/islands/ChangesFeed.tsx';
import {ExploreDirectory} from '../../../src/islands/ExploreDirectory.tsx';
import {GradeExplainerSection} from '../../../src/islands/GradeExplainerSection.tsx';
import {JourneyBreakdown} from '../../../src/islands/JourneyBreakdown.tsx';
import {LocationStationList} from '../../../src/islands/LocationStationList.tsx';
import {QuickActionsBar} from '../../../src/islands/QuickActionsBar.tsx';
import {ShareEmbedDrawer} from '../../../src/islands/ShareEmbedDrawer.tsx';
import {StationBoard} from '../../../src/islands/StationBoard.tsx';
import {StationLineCard} from '../../../src/islands/StationLineCard.tsx';
import {TripLookup} from '../../../src/islands/TripLookup.tsx';
import {TripTierView} from '../../../src/islands/TripTierView.tsx';
import {WatchlistStrip} from '../../../src/islands/WatchlistStrip.tsx';
import {
  VISUAL_AGENCIES,
  VISUAL_CHANGELOG,
  VISUAL_FIXED_NOW_MS,
  VISUAL_INDEXED_STATION_SLUGS,
  VISUAL_LINE_CARD_COLLAPSIBLE,
  VISUAL_LINE_CARD_STATIC,
  VISUAL_LOOKUP_STATIONS,
  VISUAL_LOOKUP_TRIPS,
  VISUAL_OAKLAND_STATIONS,
  VISUAL_PLAYGROUND_STATIONS,
  VISUAL_PLAYGROUND_TRIPS,
  VISUAL_SITE_INDEX,
  VISUAL_STATIONS,
  VISUAL_TRIPS,
} from '../fixtures.js';

const ALL_CASES = [
  'station-line-card-expanded',
  'station-line-card-static',
  'station-line-card-collapsed',
  'station-board',
  'trip-lookup-hero',
  'trip-lookup-compact',
  'trip-tier-direct',
  'trip-lifestyle-cliff',
  'quick-actions-bar',
  'watchlist-strip',
  'journey-breakdown',
  'grade-explainer',
  'share-embed-drawer',
  'badge-playground',
  'changes-feed',
  'agencies-directory',
  'explore-directory',
  'location-station-list',
  'design-system-matrix',
] as const;

const INDEXED_SET = new Set<string>(VISUAL_INDEXED_STATION_SLUGS);

function noop(): void {}

function InteractiveGradeExplainer() {
  const [day, setDay] = useState<ExplainDayMode>('weekday');
  const [simSpec, setSimSpec] = useState<SimSpec | null>(() => {
    if (typeof window === 'undefined') {
      return null;
    }
    return parseSimParam(
      new URLSearchParams(window.location.search).get('sim'),
    );
  });
  const trip = VISUAL_TRIPS['ussfo-embr__ussfo-daly'];
  const explanation = explainTripGrade(trip, trip.combined, day);
  const simResult = simSpec
    ? simulateSchedule(trip, trip.combined, simSpec)
    : null;
  return (
    <GradeExplainerSection
      explanation={explanation}
      explainDay={day}
      onChangeDay={setDay}
      trip={trip}
      activeTier={trip.combined}
      activeSim={simSpec}
      simResult={simResult}
      onSelectSim={setSimSpec}
    />
  );
}

function DesignSystemMatrix() {
  const grades: ReadonlyArray<{wd: string; we: string; condense?: boolean}> = [
    {wd: 'A★', we: 'A★', condense: true},
    {wd: 'A', we: 'B'},
    {wd: 'B', we: 'C'},
    {wd: 'C', we: 'C', condense: true},
    {wd: 'D', we: 'F'},
    {wd: '—', we: 'D'},
  ];
  const lockups: ReadonlyArray<{size: BadgeSize; lockup: BadgeLockup}> = [
    {size: 'micro', lockup: 'right'},
    {size: 'compact', lockup: 'right'},
    {size: 'standard', lockup: 'bottom'},
    {size: 'hero', lockup: 'stack_right'},
  ];
  const daly = VISUAL_TRIPS['ussfo-embr__ussfo-daly'];
  const pao = VISUAL_TRIPS['ussfo-mlbr__ussjc-pao'];
  const bway = VISUAL_TRIPS['ussfo-mlbr__ussfo-bway'];

  return (
    <div class="visual-matrix">
      <section class="visual-matrix-section">
        <h2 class="visual-matrix-heading">
          SVG Badges (Light &amp; Dark Surfaces)
        </h2>
        <div class="visual-matrix-grid">
          {grades.map((g, idx) => (
            <div
              key={`svg-light-${idx}`}
              class="visual-swatch-light"
              dangerouslySetInnerHTML={{
                __html: renderBadgeSvg({
                  wd: g.wd,
                  we: g.we,
                  size: 'standard',
                  lockup: 'right',
                  surface: 'light',
                  condense: Boolean(g.condense),
                  uid: `m_svg_l_${idx}`,
                }),
              }}
            />
          ))}
          {grades.slice(0, 4).map((g, idx) => (
            <div
              key={`svg-dark-${idx}`}
              class="visual-swatch-dark"
              dangerouslySetInnerHTML={{
                __html: renderBadgeSvg({
                  wd: g.wd,
                  we: g.we,
                  size: 'standard',
                  lockup: 'right',
                  surface: 'dark',
                  condense: Boolean(g.condense),
                  uid: `m_svg_d_${idx}`,
                }),
              }}
            />
          ))}
        </div>
      </section>

      <section class="visual-matrix-section">
        <h2 class="visual-matrix-heading">HTML Badges &amp; Lockups</h2>
        <div class="visual-matrix-grid">
          {lockups.map((l, idx) => (
            <div
              key={`html-${idx}`}
              class="visual-swatch-light"
              dangerouslySetInnerHTML={{
                __html: renderBadgeHtml({
                  wd: 'A',
                  we: 'B',
                  size: l.size,
                  lockup: l.lockup,
                  wdSub: l.lockup === 'stack_right' ? '5.0m' : undefined,
                  weSub: l.lockup === 'stack_right' ? '15.0m' : undefined,
                  uid: `m_html_${idx}`,
                }),
              }}
            />
          ))}
        </div>
      </section>

      <section class="visual-matrix-section">
        <h2 class="visual-matrix-heading">24-Hour Schedule Bars</h2>
        <div class="visual-sched-stack">
          <div>
            <div class="visual-sched-label">Urban Metro (5m weekday)</div>
            <div
              dangerouslySetInnerHTML={{
                __html: riderScheduleBarSvg(
                  daly.combined.weekday.departuresMod1440,
                  {
                    tier: 'Urban',
                    modes: ['METRO'],
                    uid: 'matrix_urban',
                  },
                ),
              }}
            />
          </div>
          <div>
            <div class="visual-sched-label">Regional Rail (18m weekday)</div>
            <div
              dangerouslySetInnerHTML={{
                __html: riderScheduleBarSvg(
                  pao.combined.weekday.departuresMod1440,
                  {
                    tier: 'Regional',
                    modes: ['RAIL'],
                    uid: 'matrix_regional',
                  },
                ),
              }}
            />
          </div>
          <div>
            <div class="visual-sched-label">Zero Weekday Service</div>
            <div
              dangerouslySetInnerHTML={{
                __html: riderScheduleBarSvg(
                  bway.combined.weekday.departuresMod1440,
                  {
                    tier: 'Urban',
                    modes: ['RAIL'],
                    uid: 'matrix_empty',
                  },
                ),
              }}
            />
          </div>
        </div>
      </section>

      <section class="visual-matrix-section">
        <h2 class="visual-matrix-heading">
          Rendered OpenGraph Cards (1200×630)
        </h2>
        <div class="visual-og-grid">
          <img
            src="/og-fixture/default.png"
            alt="Default WaitGrade OpenGraph card"
            width={1200}
            height={630}
            class="visual-og-img"
          />
          <img
            src="/og-fixture/trip.png"
            alt="Trip WaitGrade OpenGraph card"
            width={1200}
            height={630}
            class="visual-og-img"
          />
          <img
            src="/og-fixture/station.png"
            alt="Station WaitGrade OpenGraph card"
            width={1200}
            height={630}
            class="visual-og-img"
          />
        </div>
      </section>
    </div>
  );
}

function Stage({
  caseId,
  variant = 'narrow',
  dropdown = false,
  children,
}: {
  readonly caseId: string;
  readonly variant?: 'hero' | 'narrow' | 'wide' | 'full';
  readonly dropdown?: boolean;
  readonly children: ComponentChildren;
}) {
  const cls = [
    'visual-stage',
    `visual-stage--${variant}`,
    dropdown ? 'visual-stage--dropdown' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <main id="main-content" class={cls} data-visual-stage={caseId}>
      {children}
    </main>
  );
}

function renderCase(caseId: string, dropdown: boolean) {
  const mlbr = VISUAL_STATIONS['ussfo-mlbr'];
  const snv = VISUAL_STATIONS['ussjc-snv'];
  const feedNames: Record<string, {name: string}> = {
    bart: {name: 'BART'},
    caltrain: {name: 'Caltrain'},
    'mta-subway': {name: 'NYC Subway'},
    amtrak: {name: 'Amtrak'},
    'sf-bay-ferry': {name: 'San Francisco Bay Ferry'},
  };

  switch (caseId) {
    case 'station-line-card-expanded':
      return (
        <Stage caseId={caseId} variant="narrow">
          <StationLineCard
            item={VISUAL_LINE_CARD_COLLAPSIBLE}
            stationName={mlbr.name}
            stationCode={mlbr.code}
            stationSlug={mlbr.slug}
            indexedSet={INDEXED_SET}
            isOpen={true}
            canCollapse={true}
            onToggleOpen={noop}
          />
        </Stage>
      );
    case 'station-line-card-static':
      return (
        <Stage caseId={caseId} variant="narrow">
          <StationLineCard
            item={VISUAL_LINE_CARD_STATIC}
            stationName={snv.name}
            stationCode={snv.code}
            stationSlug={snv.slug}
            indexedSet={INDEXED_SET}
            isOpen={true}
            canCollapse={false}
            onToggleOpen={noop}
          />
        </Stage>
      );
    case 'station-line-card-collapsed':
      return (
        <Stage caseId={caseId} variant="narrow">
          <StationLineCard
            item={VISUAL_LINE_CARD_COLLAPSIBLE}
            stationName={mlbr.name}
            stationCode={mlbr.code}
            stationSlug={mlbr.slug}
            indexedSet={INDEXED_SET}
            isOpen={false}
            canCollapse={true}
            onToggleOpen={noop}
          />
        </Stage>
      );
    case 'station-board':
      return (
        <Stage caseId={caseId} variant="narrow">
          <StationBoard
            station={mlbr}
            indexedStationSlugs={VISUAL_INDEXED_STATION_SLUGS}
            stationFeeds={['bart', 'caltrain']}
            feedGraph={VISUAL_SITE_INDEX.feedGraph}
          />
        </Stage>
      );
    case 'trip-lookup-hero':
      return (
        <Stage caseId={caseId} variant="hero" dropdown={dropdown}>
          <TripLookup
            stations={VISUAL_LOOKUP_STATIONS}
            trips={VISUAL_LOOKUP_TRIPS}
            feedGraph={VISUAL_SITE_INDEX.feedGraph}
            feedMeta={feedNames}
            totalStationCount={VISUAL_SITE_INDEX.stations.length}
            variant="hero"
          />
        </Stage>
      );
    case 'trip-lookup-compact':
      return (
        <Stage caseId={caseId} variant="narrow" dropdown={dropdown}>
          <div class="trip-lookup-bar">
            <TripLookup
              stations={VISUAL_LOOKUP_STATIONS}
              trips={VISUAL_LOOKUP_TRIPS}
              feedGraph={VISUAL_SITE_INDEX.feedGraph}
              feedMeta={feedNames}
              totalStationCount={VISUAL_SITE_INDEX.stations.length}
              initialOrigin="ussfo-embr"
              initialDest="ussfo-daly"
              variant="compact"
            />
          </div>
        </Stage>
      );
    case 'trip-tier-direct':
      return (
        <Stage caseId={caseId} variant="full">
          <TripTierView
            trip={VISUAL_TRIPS['jptyo-tyo__jposa-sos']}
            stations={VISUAL_LOOKUP_STATIONS}
            trips={VISUAL_LOOKUP_TRIPS}
            feedGraph={VISUAL_SITE_INDEX.feedGraph}
            feedMeta={VISUAL_SITE_INDEX.feedMeta}
            originCity="Tokyo"
            originCitySlug="tokyo-jp"
            destCity="Osaka"
            destCitySlug="osaka-jp"
            recentChange={{dir: 'up', date: '2026-06-15'}}
          />
        </Stage>
      );
    case 'trip-lifestyle-cliff':
      return (
        <Stage caseId={caseId} variant="full">
          <TripTierView
            trip={VISUAL_TRIPS['ussfo-embr__ussfo-daly']}
            stations={VISUAL_LOOKUP_STATIONS}
            trips={VISUAL_LOOKUP_TRIPS}
            feedGraph={VISUAL_SITE_INDEX.feedGraph}
            feedMeta={VISUAL_SITE_INDEX.feedMeta}
            originCity="San Francisco"
            originCitySlug="san-francisco-ca"
            destCity="Daly City"
            destCitySlug="daly-city-ca"
            recentChange={{dir: 'up', date: '2026-06-15'}}
          />
        </Stage>
      );
    case 'quick-actions-bar':
      return (
        <Stage caseId={caseId} variant="narrow">
          <QuickActionsBar
            item={{
              id: 'trip:ussfo-embr__ussfo-daly',
              kind: 'trip',
              title: 'SF Embarcadero → Daly City',
              subtitle: 'BART',
              href: '/trip/ussfo-embr/ussfo-daly',
              wdGrade: 'A',
              weGrade: 'D',
              condenseDaily: false,
              changeKey: 'ussfo-embr__ussfo-daly',
            }}
            shareTitle="SF Embarcadero → Daly City"
            sharePath="/trip/ussfo-embr/ussfo-daly"
            pngUrl="/og-fixture/trip.png"
            pngDownloadName="waitgrade-ussfo-embr-to-ussfo-daly.png"
          />
        </Stage>
      );
    case 'watchlist-strip':
      return (
        <Stage caseId={caseId} variant="hero">
          <WatchlistStrip />
        </Stage>
      );
    case 'journey-breakdown': {
      const multi = VISUAL_TRIPS['ussjc-snv__usamr-gnb'];
      return (
        <Stage caseId={caseId} variant="narrow">
          <JourneyBreakdown
            trip={multi}
            activeTier={multi.combined}
            hasTransferLift={true}
          />
        </Stage>
      );
    }
    case 'grade-explainer':
      return (
        <Stage caseId={caseId} variant="narrow">
          <InteractiveGradeExplainer />
        </Stage>
      );
    case 'share-embed-drawer': {
      const civicLinks: readonly CivicSubmissionLink[] = [
        {
          feedId: 'bart',
          agencyName: 'San Francisco Bay Area Rapid Transit District (BART)',
          publicCommentUrl: 'https://www.bart.gov/about/bod/contact',
          publicCommentLabel: 'BART Board Public Comment Portal',
          riderAdvocacyUrl: 'https://www.seamlessbayarea.org/',
          riderAdvocacyLabel: 'Seamless Bay Area',
        },
      ];
      return (
        <Stage caseId={caseId} variant="narrow">
          <ShareEmbedDrawer
            title="Millbrae Transit Center (USSFO-MLBR)"
            pagePath="/station/ussfo-mlbr"
            badgePath="/badge/station/ussfo-mlbr.svg"
            jsonApiPath="/api/v1/station/ussfo-mlbr"
            wdGrade="A"
            weGrade="B"
            wdSub="8.5m"
            weSub="12.0m"
            serviceOptions={[
              {
                slug: 'bart',
                name: 'BART',
                wdGrade: 'A',
                weGrade: 'B',
                wdSub: '8.5m',
                weSub: '12.0m',
              },
              {
                slug: 'caltrain',
                name: 'Caltrain',
                wdGrade: 'B',
                weGrade: 'C',
                wdSub: '18.4m',
                weSub: '32.0m',
              },
            ]}
            attribution="BART & Caltrain GTFS Static (2026-06-10)"
            shareCardPngUrl="/og-fixture/station.png"
            onExportCsv={noop}
            civicLinks={civicLinks}
          />
        </Stage>
      );
    }
    case 'badge-playground':
      return (
        <Stage caseId={caseId} variant="narrow">
          <BadgePlayground
            stations={VISUAL_PLAYGROUND_STATIONS}
            trips={VISUAL_PLAYGROUND_TRIPS}
          />
        </Stage>
      );
    case 'changes-feed':
      return (
        <Stage caseId={caseId} variant="wide">
          <ChangesFeed
            changelog={VISUAL_CHANGELOG}
            regions={VISUAL_AGENCIES.regions}
            feeds={VISUAL_AGENCIES.feeds.map((f) => ({
              id: f.id,
              name: f.name,
              region: f.region,
            }))}
          />
        </Stage>
      );
    case 'agencies-directory':
      return (
        <Stage caseId={caseId} variant="wide">
          <AgenciesDirectory
            data={VISUAL_AGENCIES}
            initialNowMs={VISUAL_FIXED_NOW_MS}
            activeFeedIds={['bart']}
          />
        </Stage>
      );
    case 'explore-directory':
      return (
        <Stage caseId={caseId} variant="wide">
          <ExploreDirectory
            index={VISUAL_SITE_INDEX}
            totalStationCount={VISUAL_SITE_INDEX.stations.length}
          />
        </Stage>
      );
    case 'location-station-list':
      return (
        <Stage caseId={caseId} variant="wide">
          <LocationStationList
            city="Oakland"
            stations={VISUAL_OAKLAND_STATIONS}
          />
        </Stage>
      );
    case 'design-system-matrix':
      return (
        <Stage caseId={caseId} variant="wide">
          <DesignSystemMatrix />
        </Stage>
      );
    default:
      return (
        <main class="visual-gallery-index">
          <h1>WaitGrade Component Visual Harness</h1>
          <ul class="visual-gallery-list">
            {ALL_CASES.map((id) => (
              <li key={id}>
                <a class="link" href={`/?case=${id}`}>
                  {id}
                </a>
              </li>
            ))}
          </ul>
        </main>
      );
  }
}

const rootEl = document.getElementById('app');
if (rootEl) {
  const params = new URLSearchParams(window.location.search);
  const caseId = params.get('case') ?? '';
  const dropdown = params.get('dropdown') === '1';
  render(renderCase(caseId, dropdown), rootEl);
}
