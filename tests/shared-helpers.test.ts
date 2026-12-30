import {describe, expect, it, vi} from 'vitest';
import {
  EDGE_CACHE_CONTROL,
  EDGE_CDN_CACHE_CONTROL,
  EDGE_PAGE_CACHE_CONTROL,
  EDGE_REDIRECT_CACHE_CONTROL,
  EDGE_SVG_CSP,
  REGION_IDS,
  REGIONS,
  ROBOTS_NOINDEX_FOLLOW,
  ROBOTS_NOINDEX_NOFOLLOW,
  SPEC_HEADER_NAME,
  SPEC_VERSION,
} from '../src/core/constants.js';
import {
  computeWeekendPeriods,
  formatClockHhmm,
  summarizePeriodTiming,
} from '../src/core/headway.js';
import {
  compareGradePairs,
  computeBestByTier,
  pickBestGradeRow,
  shouldCondenseDaily,
} from '../src/core/tiers.js';
import type {
  SiteIndex,
  StationDestinationRow,
  StationHubSnapshot,
} from '../src/core/types.js';
import {riderScheduleBarSvg} from '../src/design-system/schedule-bar.js';
import {
  convenienceHeadline,
  formatPeriodMeta,
  modeNounsForModes,
} from '../src/design-system/tokens.js';
import {
  applyEdgePageHeaders,
  applySnapshotPageHeaders,
  cachedEdgeResponse,
  canonicalRedirectResponse,
  missingBadgeResponse,
  unavailableBadgeResponse,
  uncachedJsonResponse,
} from '../src/http/edge-http.js';
import {resolveStationInIndex} from '../src/data/edge-aliases.js';
import {
  filterStationSnapshotByService,
  hasStationService,
  selectReachableFeeds,
} from '../src/data/edge.js';
import {parseBadgeQuery} from '../src/design-system/badge.js';
import {toLookupStationOption} from '../src/islands/client-index.js';
import {
  modeFilterShortLabel,
  normalizeModeFilterKey,
  stationMatchesModeFilter,
} from '../src/islands/mode-filter.js';
import {
  runWithConcurrency,
  sha256Hex,
  takeArg,
} from '../scripts/lib/cli-utils.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

function makeDestinationRow(
  overrides: Partial<StationDestinationRow>,
): StationDestinationRow {
  return {
    destSlug: 'dest-a',
    destName: 'Dest A',
    distanceKm: 5,
    tier: 'Urban',
    durMin: 12,
    operator: 'BART',
    operatorSlug: 'bart',
    mode: 'METRO',
    wdGrade: 'B',
    wdHEff: 6.5,
    weGrade: 'C',
    weHEff: 9.0,
    wdCount: 120,
    weCount: 80,
    isPartWeek: false,
    ...overrides,
  };
}

describe('core constants & headway helpers', () => {
  it('aligns REGIONS and REGION_IDS monotonically without duplicates', () => {
    expect(SPEC_VERSION).toBe('0.4');
    expect(SPEC_HEADER_NAME).toBe('X-WaitGrade-Spec');
    expect(EDGE_CACHE_CONTROL).toContain('public');
    expect(REGION_IDS).toEqual(REGIONS.map((r) => r.id));
    expect(new Set(REGION_IDS).size).toBe(REGION_IDS.length);
  });

  it('formats wrapped 24-hour clock strings via formatClockHhmm', () => {
    expect(formatClockHhmm(0)).toBe('00:00');
    expect(formatClockHhmm(90)).toBe('01:30');
    expect(formatClockHhmm(1440)).toBe('00:00');
    expect(formatClockHhmm(-30)).toBe('23:30');
    expect(formatClockHhmm(1439.6)).toBe('00:00');
  });
});

describe('tier comparison, condensing, and winner helpers', () => {
  it('orders grade pairs cleanly and picks best operating row', () => {
    const a = makeDestinationRow({
      destSlug: 'best',
      wdGrade: 'A',
      weGrade: 'B',
      wdHEff: 3.5,
    });
    const b = makeDestinationRow({
      destSlug: 'mid',
      wdGrade: 'A',
      weGrade: 'B',
      wdHEff: 4.0,
    });
    const c = makeDestinationRow({
      destSlug: 'worse',
      wdGrade: 'C',
      weGrade: 'A',
      wdHEff: 2.0,
    });

    expect(compareGradePairs(a, b)).toBeLessThan(0);
    expect(compareGradePairs(b, c)).toBeLessThan(0);
    expect(pickBestGradeRow([c, b, a])).toEqual(a);
    expect(pickBestGradeRow([])).toBeNull();
  });

  it('condenses only when weekday equals weekend and neither is dash', () => {
    expect(shouldCondenseDaily('B', 'B')).toBe(true);
    expect(shouldCondenseDaily('A', 'A', true, true)).toBe(true);
    expect(shouldCondenseDaily('A', 'A', true, false)).toBe(false);
    expect(shouldCondenseDaily('—', '—')).toBe(false);
    expect(shouldCondenseDaily('A', 'B')).toBe(false);
  });

  it('computes per-tier winners with weekend-only fallback when no weekday service operates', () => {
    const urbanWd = makeDestinationRow({
      tier: 'Urban',
      destName: 'Downtown',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.5,
    });
    const regionalWkndOnly = makeDestinationRow({
      tier: 'Regional',
      destName: 'Beach',
      wdGrade: '—',
      wdHEff: null,
      weGrade: 'C',
      weHEff: 18.0,
    });
    const best = computeBestByTier([urbanWd, regionalWkndOnly]);
    expect(best.Urban?.destination).toBe('Downtown');
    expect(best.Regional?.destination).toBe('Beach');
    expect(best.Regional?.weGrade).toBe('C');
    expect(best['Inter-City']).toBeNull();
  });
});

describe('edge HTTP & station service filtering', () => {
  it('applies edge page headers for 200 and 404 responses', () => {
    const okRes = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(okRes, true);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(okRes.headers.get('Cache-Control')).toBe(EDGE_CACHE_CONTROL);

    const missRes = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(missRes, false);
    expect(missRes.status).toBe(404);
    expect(missRes.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(missRes.headers.get('Cache-Control')).toBe('no-store');
  });

  it('builds uncached JSON responses and 404 missing SVG badge responses', async () => {
    const healthRes = uncachedJsonResponse({ok: true});
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('Cache-Control')).toBe('no-store');
    expect(healthRes.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(await healthRes.json()).toEqual({ok: true});

    const req = new Request('https://waitgrade.org/badge/station/missing.svg');
    const url = new URL(
      'https://waitgrade.org/badge/station/missing.svg?surface=dark&lockup=bottom',
    );
    const badgeRes = await missingBadgeResponse(req, url);
    expect(badgeRes.status).toBe(404);
    expect(badgeRes.headers.get('Cache-Control')).toBe('no-store');
    expect(badgeRes.headers.get('Content-Type')).toContain('image/svg+xml');
    const svg = await badgeRes.text();
    expect(svg).toContain('—');
    expect(svg).toContain('#F3F4F6');
  });

  it('filters a StationHubSnapshot cleanly by operator slug', () => {
    const hub: StationHubSnapshot = {
      code: 'MLBR',
      slug: 'millbrae',
      name: 'Millbrae',
      city: 'Millbrae',
      citySlug: 'millbrae',
      location: 'Millbrae, CA',
      services: [
        {slug: 'bart', name: 'BART', mode: 'METRO'},
        {slug: 'caltrain', name: 'Caltrain', mode: 'RAIL'},
      ],
      sampleDates: {
        BART: '2026-04-08',
        Caltrain: '2026-04-08',
      },
      bestByTier: {
        Urban: null,
        Regional: null,
        'Inter-City': null,
        'Long-Distance': null,
      },
      destinations: [
        makeDestinationRow({
          destSlug: 'sf-embarcadero',
          destName: 'Embarcadero',
          operator: 'BART',
          operatorSlug: 'bart',
          tier: 'Regional',
          wdGrade: 'B',
        }),
        makeDestinationRow({
          destSlug: 'palo-alto',
          destName: 'Palo Alto',
          operator: 'Caltrain',
          operatorSlug: 'caltrain',
          mode: 'RAIL',
          tier: 'Urban',
          wdGrade: 'C',
        }),
      ],
    };

    const filtered = filterStationSnapshotByService(hub, 'caltrain');
    expect(filtered.activeServiceFilter).toBe('caltrain');
    expect(filtered.services).toEqual([
      {slug: 'caltrain', name: 'Caltrain', mode: 'RAIL'},
    ]);
    expect(filtered.destinations).toHaveLength(1);
    expect(filtered.sampleDates).toEqual({Caltrain: '2026-04-08'});
    expect(filtered.bestByTier.Urban?.route).toBe('Caltrain');
    expect(filtered.bestByTier.Regional).toBeNull();
  });
});

describe('badge query parsing & service-line feed inference', () => {
  it('parses valid and fallback badge query parameters', () => {
    const parsed = parseBadgeQuery(
      new URL(
        'https://waitgrade.org/badge/custom.svg?lockup=stack_right&size=hero&surface=dark&condense=0&width=slim&wd_sub=5m&we_sub=12m',
      ),
    );
    expect(parsed).toEqual({
      lockup: 'stack_right',
      size: 'hero',
      surface: 'dark',
      condense: false,
      width: 'slim',
      labelMode: undefined,
      wd247: false,
      we247: false,
      wdSub: '5m',
      weSub: '12m',
    });

    const fallback = parseBadgeQuery(
      new URL('https://waitgrade.org/badge/custom.svg?lockup=bogus&size=huge'),
    );
    expect(fallback).toEqual({
      lockup: 'right',
      size: 'compact',
      surface: 'light',
      condense: true,
      width: 'fixed',
      labelMode: undefined,
      wd247: false,
      we247: false,
      wdSub: undefined,
      weSub: undefined,
    });
  });

  it('resolves station slugs via canonical slug/code or explicit CUE aliases without global -<suffix> fallback', () => {
    const idx: SiteIndex = {
      specVersion: '0.4',
      generatedAt: '2026-12-09T00:00:00Z',
      stations: [
        {
          code: 'USSFO-4THK',
          slug: 'ussfo-4thk',
          name: 'San Francisco 4th & King',
          city: 'San Francisco, CA',
          citySlug: 'ussfo',
          location: 'San Francisco, CA',
          services: ['Caltrain'],
          modes: ['RAIL'],
          destinationCount: 20,
          weekdayTrips: 90,
          isFeatured: true,
          aliases: ['sf', '4thk', 'san_francisco'],
          sourceKind: 'gtfs',
        },
        {
          code: 'USSJC-PAO',
          slug: 'ussjc-pao',
          name: 'Palo Alto',
          city: 'Palo Alto, CA',
          citySlug: 'palo-alto-ca',
          location: 'Palo Alto, CA',
          services: ['Caltrain'],
          modes: ['RAIL'],
          destinationCount: 20,
          weekdayTrips: 90,
          isFeatured: true,
          aliases: ['palo-alto'],
          sourceKind: 'gtfs',
        },
      ],
      featuredTrips: [],
    };
    expect(resolveStationInIndex(idx, 'ussfo-4thk')?.slug).toBe('ussfo-4thk');
    expect(resolveStationInIndex(idx, 'USSFO-4THK')?.slug).toBe('ussfo-4thk');
    expect(resolveStationInIndex(idx, 'sf')?.slug).toBe('ussfo-4thk');
    expect(resolveStationInIndex(idx, 'palo-alto')?.slug).toBe('ussjc-pao');
    expect(resolveStationInIndex(idx, '4thk')?.slug).toBe('ussfo-4thk');
    expect(resolveStationInIndex(idx, 'pao')).toBeNull();
    expect(resolveStationInIndex(idx, '4036')).toBeNull();
    expect(resolveStationInIndex(idx, 'broadway')).toBeNull();
  });
});

describe('island helpers & CLI utilities', () => {
  it('normalizes and matches transit modes including HSR under RAIL', () => {
    expect(normalizeModeFilterKey('HSR')).toBe('RAIL');
    expect(normalizeModeFilterKey('METRO')).toBe('METRO');
    expect(stationMatchesModeFilter(['HSR'], 'RAIL')).toBe(true);
    expect(stationMatchesModeFilter(['METRO', 'BUS'], 'RAIL')).toBe(false);
    expect(stationMatchesModeFilter(['BUS'], 'ALL')).toBe(true);
    expect(modeFilterShortLabel('METRO')).toBe('Subway');
    expect(modeFilterShortLabel('RAIL')).toBe('Rail');
  });

  it('projects SiteIndex station records into LookupStationOption cleanly', () => {
    const rawStation: SiteIndex['stations'][number] = {
      code: 'EMBR',
      slug: 'ussfo-embr',
      name: 'Embarcadero',
      city: 'San Francisco',
      citySlug: 'san-francisco',
      location: 'San Francisco, CA',
      region: 'bay-area',
      services: ['BART', 'Muni Metro'],
      modes: ['METRO', 'LRT'],
      destinationCount: 48,
      weekdayTrips: 600,
      feeds: ['bart', 'muni'],
      feedStops: {bart: 'EMBR'},
      aliases: ['embr'],
      isFeatured: true,
    };

    const option = toLookupStationOption(rawStation);
    expect(option).toEqual({
      code: 'EMBR',
      slug: 'ussfo-embr',
      name: 'Embarcadero',
      city: 'San Francisco',
      location: 'San Francisco, CA',
      feeds: ['bart', 'muni'],
      services: ['BART', 'Muni Metro'],
      aliases: ['embr'],
      isFeatured: true,
      weekdayTrips: 600,
    });
    expect('feedStops' in option).toBe(false);
  });

  it('supports takeArg, sha256Hex, and bounded runWithConcurrency', async () => {
    expect(takeArg(['--out', '/tmp/v1', '--remote'], '--out')).toBe('/tmp/v1');
    expect(takeArg(['--remote'], '--out')).toBeUndefined();
    expect(sha256Hex('waitgrade')).toBe(
      '19e61a37e12b59fea5bc0550b37c307d9d5fa89dd1adb7d9506e24364dc1654a',
    );

    const out: number[] = [];
    await runWithConcurrency([10, 20, 30, 40], 2, async (item, idx) => {
      out[idx] = item * 2;
    });
    expect(out).toEqual([20, 40, 60, 80]);
  });
});

describe('Wave 1 edge caching, security headers & reachable feeds', () => {
  it('isolates amtrak from local transit BFS unless needed and ranks bridges by feedMeta weight', () => {
    const graph: Record<string, string[]> = {
      bart: ['amtrak', 'caltrain'],
      caltrain: ['bart', 'amtrak', 'vta'],
      amtrak: ['bart', 'caltrain', 'mta-subway'],
      'mta-subway': ['amtrak', 'path'],
      path: ['mta-subway'],
      // Hub with 2 bridges of equal hop distance (sum=2): 'aaa-tiny' vs 'wmata-rail'
      origin: ['aaa-tiny', 'wmata-rail'],
      'aaa-tiny': ['origin', 'dest'],
      'wmata-rail': ['origin', 'dest'],
      dest: ['aaa-tiny', 'wmata-rail'],
    };
    const meta = {
      'aaa-tiny': {stopCount: 5, tripCount: 10},
      'wmata-rail': {stopCount: 98, tripCount: 2400},
      bart: {stopCount: 50, tripCount: 900},
      caltrain: {stopCount: 31, tripCount: 104},
      'mta-subway': {stopCount: 472, tripCount: 8000},
      amtrak: {stopCount: 500, tripCount: 300, region: 'national'},
    };

    // Cross-continental non-Amtrak local transit endpoints must NOT bridge through Amtrak
    expect(
      selectReachableFeeds(['bart'], ['mta-subway'], graph, 12, meta),
    ).toEqual([]);

    // Local multimodal pair uses non-Amtrak path without pulling in Amtrak
    expect(
      selectReachableFeeds(['bart'], ['caltrain'], graph, 12, meta),
    ).toEqual(['bart', 'caltrain']);

    // Genuine Amtrak endpoint falls back to Amtrak when no local path exists
    const amtrakPath = selectReachableFeeds(
      ['amtrak'],
      ['path'],
      graph,
      12,
      meta,
    );
    expect(amtrakPath).toEqual(
      expect.arrayContaining(['amtrak', 'mta-subway']),
    );

    // Bridge capacity tie-breaking chooses heavyweight 'wmata-rail' over alphabetical 'aaa-tiny'
    const weighted = selectReachableFeeds(['origin'], ['dest'], graph, 3, meta);
    expect(weighted).toContain('wmata-rail');
    expect(weighted).not.toContain('aaa-tiny');
  });

  it('emits CDN-Cache-Control, nosniff, SVG CSP, 503 unavailable headers, and 301 canonical redirects', async () => {
    const okRes = await cachedEdgeResponse(
      new Request('https://waitgrade.org/api/v1/stations'),
      '{"ok":true}',
      'application/json; charset=utf-8',
      200,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('Cache-Control')).toBe(EDGE_CACHE_CONTROL);
    expect(okRes.headers.get('CDN-Cache-Control')).toBe(EDGE_CDN_CACHE_CONTROL);
    expect(okRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const errRes = await cachedEdgeResponse(
      new Request('https://waitgrade.org/api/v1/stations'),
      '{"error":"down"}',
      'application/json; charset=utf-8',
      503,
    );
    expect(errRes.status).toBe(503);
    expect(errRes.headers.get('Cache-Control')).toBe('no-store');
    expect(errRes.headers.get('CDN-Cache-Control')).toBeNull();
    expect(errRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const unavailBadge = await unavailableBadgeResponse(
      new Request('https://waitgrade.org/badge/station/test.svg'),
      new URL('https://waitgrade.org/badge/station/test.svg'),
    );
    expect(unavailBadge.status).toBe(503);
    expect(unavailBadge.headers.get('Cache-Control')).toBe('no-store');
    expect(unavailBadge.headers.get('Content-Security-Policy')).toBe(
      EDGE_SVG_CSP,
    );

    const page503 = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(page503, false, true);
    expect(page503.status).toBe(503);
    expect(page503.headers.get('Cache-Control')).toBe('no-store');
    expect(page503.headers.get('CDN-Cache-Control')).toBeNull();
    expect(page503.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const redir = canonicalRedirectResponse('/station/usbrl-ctburlingame');
    expect(redir.status).toBe(301);
    expect(redir.headers.get('Location')).toBe('/station/usbrl-ctburlingame');
    expect(redir.headers.get('Cache-Control')).toBe(
      EDGE_REDIRECT_CACHE_CONTROL,
    );
    expect(redir.headers.get('CDN-Cache-Control')).toBe(EDGE_CDN_CACHE_CONTROL);
    expect(redir.headers.get(SPEC_HEADER_NAME)).toBe(SPEC_VERSION);
    expect(redir.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('validates hasStationService against station services and destination operators', () => {
    const hub: StationHubSnapshot = {
      code: 'MLBR',
      slug: 'ussfo-mlbr',
      name: 'Millbrae',
      city: 'Millbrae',
      citySlug: 'millbrae-ca',
      location: 'Millbrae, CA',
      services: [{slug: 'bart', name: 'BART', mode: 'METRO'}],
      sampleDates: {BART: '2026-12-09'},
      bestByTier: {
        Urban: null,
        Regional: null,
        'Inter-City': null,
        'Long-Distance': null,
      },
      destinations: [
        makeDestinationRow({operatorSlug: 'bart', operator: 'BART'}),
      ],
    };
    expect(hasStationService(hub, null)).toBe(true);
    expect(hasStationService(hub, 'all')).toBe(true);
    expect(hasStationService(hub, 'BART')).toBe(true);
    expect(hasStationService(hub, 'bogus')).toBe(false);
  });

  it('maps modes to rider nouns across trains, buses, ferries, and mixed departures', () => {
    expect(modeNounsForModes(['METRO']).plural).toBe('trains');
    expect(modeNounsForModes(['RAIL', 'LRT', 'HSR']).plural).toBe('trains');
    expect(modeNounsForModes(['BRT']).plural).toBe('buses');
    expect(modeNounsForModes(['bus']).plural).toBe('buses');
    expect(modeNounsForModes(['FERRY']).plural).toBe('ferries');
    expect(modeNounsForModes(['ferry']).plural).toBe('ferries');
    expect(modeNounsForModes(['METRO', 'BUS']).plural).toBe('departures');
    expect(modeNounsForModes([]).plural).toBe('departures');
  });

  it('summarizes early-ending, late-starting, continuous, sparse, and empty period windows', () => {
    // Early-ending evening (19:00–23:00): stops at 20:30 after 15m cadence
    const earlyEvening = summarizePeriodTiming(
      [1140, 1155, 1170, 1185, 1200, 1215, 1230],
      1140,
      1380,
    );
    expect(earlyEvening).toEqual({
      kind: 'ends-early',
      firstHhmm: '19:00',
      lastHhmm: '20:30',
    });

    // Late-starting weekend morning (06:00–09:00): starts at 07:30 on 15m cadence
    const lateMorning = summarizePeriodTiming(
      [450, 465, 480, 495, 510, 525],
      360,
      540,
    );
    expect(lateMorning).toEqual({
      kind: 'starts-late',
      firstHhmm: '07:30',
      lastHhmm: '08:45',
    });

    // Continuous 30m evening (19:00–23:00) spans window without boundary cutoff
    const continuousEvening = summarizePeriodTiming(
      [1155, 1185, 1215, 1245, 1275, 1305, 1335, 1365],
      1140,
      1380,
    );
    expect(continuousEvening).toEqual({
      kind: 'continuous',
      firstHhmm: '19:15',
      lastHhmm: '22:45',
    });

    // Genuine 2h sparse evening (19:30 and 21:30) remains continuous (interval matches boundary gap)
    const sparseEvening = summarizePeriodTiming([1170, 1290], 1140, 1380);
    expect(sparseEvening).toEqual({
      kind: 'continuous',
      firstHhmm: '19:30',
      lastHhmm: '21:30',
    });

    // Empty window returns null clock markers
    expect(summarizePeriodTiming([600, 720], 360, 540)).toEqual({
      kind: 'empty',
      firstHhmm: null,
      lastHhmm: null,
    });

    // Weekend periods expose Morning (06:00–09:00) alongside Daytime and Evening
    const weMorning = computeWeekendPeriods(
      [450, 480, 510, 600, 660, 1200],
      'Regional',
    );
    expect(weMorning.morning.count).toBe(3);
    expect(weMorning.morning.grade).not.toBe('—');

    // Once-daily trip (sorted.length === 1) must not trigger false ends-early/starts-late
    const onceDailyTiming = summarizePeriodTiming([445], 420, 540);
    expect(onceDailyTiming).toEqual({
      kind: 'continuous',
      firstHhmm: '07:25',
      lastHhmm: '07:25',
    });
    expect(
      formatPeriodMeta({hEff: 2210, count: 1}, onceDailyTiming, 'trains'),
    ).toBe('Departs at 07:25 · 1 trip');

    // Departures right outside a window boundary prevent false cutoffs
    // 16:38, 17:08, 17:38 followed by 18:38 right after 18:30 PM Peak
    expect(
      summarizePeriodTiming([938, 998, 1028, 1058, 1118], 990, 1110).kind,
    ).toBe('continuous');
    // 16:25 right before 16:30 PM Peak preceding 17:30, 18:00
    expect(
      summarizePeriodTiming([930, 985, 1050, 1080, 1145], 990, 1110).kind,
    ).toBe('continuous');
    // 06:10, 07:00, 09:00 right at AM Peak end
    expect(
      summarizePeriodTiming([300, 370, 420, 540, 560], 420, 540).kind,
    ).toBe('continuous');
    // Sparse 5-trip day [07:15, 09:50, 14:10, 17:20, 19:10]
    const fiveTripDay = [435, 590, 850, 1040, 1150];
    expect(summarizePeriodTiming(fiveTripDay, 420, 540).kind).toBe(
      'continuous',
    );
    expect(summarizePeriodTiming(fiveTripDay, 600, 900).kind).toBe(
      'continuous',
    );
    // Last train of day at 22:48 inside [18:00, 23:00) is not starts-late
    expect(summarizePeriodTiming([529, 1008, 1368], 1080, 1380).kind).toBe(
      'continuous',
    );

    // Single morning departure with continuing hourly service is still recognized as starts-late
    const satMorningStartsLate = summarizePeriodTiming(
      [539, 599, 659, 719],
      360,
      540,
    );
    expect(satMorningStartsLate).toEqual({
      kind: 'starts-late',
      firstHhmm: '08:59',
      lastHhmm: '08:59',
    });
    expect(
      formatPeriodMeta({hEff: 178, count: 1}, satMorningStartsLate, 'trains'),
    ).toBe('Starts at 08:59 · 1 trip');

    // Capped minEdgeGap preserves real evening cutoffs on 5h weekend windows (18:00–23:00)
    const shinkansenWeDeps: number[] = [];
    for (let m = 360; m <= 1279; m += 9) {
      shinkansenWeDeps.push(m);
    }
    expect(summarizePeriodTiming(shinkansenWeDeps, 1080, 1380)).toEqual({
      kind: 'ends-early',
      firstHhmm: '18:00',
      lastHhmm: '21:18',
    });
    const berryessaSunDeps = [
      403.7, 423.7, 443.7, 463.7, 483.7, 503.5, 523.5, 543.5, 563.5, 583.5,
      603.5, 623.5, 643.5, 663.5, 683.5, 703.5, 723.5, 743.5, 763.5, 783.5,
      803.5, 823.5, 843.5, 863.5, 883.5, 903.5, 923.5, 943.5, 963.5, 983.5,
      1003.5, 1023.5, 1043.5, 1063.5, 1083.5, 1103.5, 1123.5, 1143.5, 1163.5,
      1190.5, 1220.5, 1250.5, 1280.5, 1310.5,
    ];
    expect(summarizePeriodTiming(berryessaSunDeps, 1080, 1380)).toEqual({
      kind: 'ends-early',
      firstHhmm: '18:04',
      lastHhmm: '21:51',
    });
  });

  it('formats F 24/7 headlines, weekend windows, and mode-aware schedule bars', () => {
    expect(convenienceHeadline('F', 'F', ['BRT'], true, true)).toContain(
      '24/7',
    );
    expect(convenienceHeadline('F', 'F', ['BRT'], true, true)).not.toContain(
      'trains',
    );
    expect(convenienceHeadline('—', '—', ['BRT'])).toContain('buses');
    expect(convenienceHeadline('—', '—', ['FERRY'])).toContain('ferries');

    const we = computeWeekendPeriods([600, 660, 720, 1200], 'Regional');
    expect(we.morning).toEqual({hEff: null, grade: '—', count: 0});
    expect(we.midday.count).toBe(3);
    expect(we.evening.count).toBe(1);

    expect(riderScheduleBarSvg([], {modes: ['BRT']})).toContain(
      'NO BUSES TODAY',
    );
    expect(riderScheduleBarSvg([], {modes: ['FERRY']})).toContain(
      'NO FERRIES TODAY',
    );
    expect(normalizeModeFilterKey('rail')).toBe('RAIL');
    expect(normalizeModeFilterKey('hsr')).toBe('RAIL');
    expect(normalizeModeFilterKey('metro')).toBe('METRO');
    expect(normalizeModeFilterKey('Ferry')).toBe('FERRY');
  });

  it('applies X-Robots-Tag policy across API, badge, SSR, and snapshot 304 responses', async () => {
    const apiOk = await cachedEdgeResponse(
      new Request('https://waitgrade.org/api/v1/stations'),
      '{"ok":true}',
      'application/json; charset=utf-8',
      200,
    );
    expect(apiOk.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_NOFOLLOW);

    const apiOverride = await cachedEdgeResponse(
      new Request('https://waitgrade.org/api/v1/custom'),
      '{"ok":true}',
      'application/json; charset=utf-8',
      200,
      {'X-Robots-Tag': 'index, follow'},
    );
    expect(apiOverride.headers.get('X-Robots-Tag')).toBe('index, follow');

    const health = uncachedJsonResponse({ok: true});
    expect(health.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_NOFOLLOW);

    const featured = {status: 200, headers: new Headers()};
    featured.headers.set('X-Robots-Tag', 'stale');
    applyEdgePageHeaders(featured, true, false, {noindex: false});
    expect(featured.headers.get('X-Robots-Tag')).toBeNull();

    const nonFeatured = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(nonFeatured, true, false, {noindex: true});
    expect(nonFeatured.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);

    const miss = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(miss, false, false);
    expect(miss.status).toBe(404);
    expect(miss.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);

    const down = {status: 200, headers: new Headers()};
    applyEdgePageHeaders(down, false, true);
    expect(down.status).toBe(503);
    expect(down.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);

    const tripSeed = JSON.stringify({
      k: 'trip',
      g: '2026-12-09',
      o: 'a',
      d: 'b',
    });
    const tripRes = {status: 200, headers: new Headers()};
    const first = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/trip/a/b'),
      tripRes,
      true,
      false,
      tripSeed,
      {noindex: true},
    );
    expect(first).toBeNull();
    expect(tripRes.headers.get('Cache-Control')).toBe(EDGE_PAGE_CACHE_CONTROL);
    expect(tripRes.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);
    const tripEtag = tripRes.headers.get('ETag');
    expect(tripEtag).toBeTruthy();

    const trip304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/trip/a/b', {
        headers: {'If-None-Match': tripEtag as string},
      }),
      {status: 200, headers: new Headers()},
      true,
      false,
      tripSeed,
      {noindex: true},
    );
    expect(trip304?.status).toBe(304);
    expect(trip304?.headers.get('X-Robots-Tag')).toBe(ROBOTS_NOINDEX_FOLLOW);
    expect(trip304?.headers.get('X-Frame-Options')).toBe('DENY');

    const agencySeed = JSON.stringify({
      k: 'agency',
      g: '2026-12-09',
      f: 'caltrain',
    });
    const agencyRes = {status: 200, headers: new Headers()};
    await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/agency/caltrain'),
      agencyRes,
      true,
      false,
      agencySeed,
    );
    expect(agencyRes.headers.get('Cache-Control')).toBe(
      EDGE_PAGE_CACHE_CONTROL,
    );
    expect(agencyRes.headers.get('X-Robots-Tag')).toBeNull();
    const agencyEtag = agencyRes.headers.get('ETag');
    expect(agencyEtag).toBeTruthy();

    const agency304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/agency/caltrain', {
        headers: {'If-None-Match': agencyEtag as string},
      }),
      {status: 200, headers: new Headers()},
      true,
      false,
      agencySeed,
    );
    expect(agency304?.status).toBe(304);
    expect(agency304?.headers.get('X-Robots-Tag')).toBeNull();

    const lineSeed = JSON.stringify({
      k: 'line',
      g: '2026-12-09',
      f: 'caltrain',
      l: 'mainline',
    });
    const lineRes = {status: 200, headers: new Headers()};
    await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/line/caltrain/mainline'),
      lineRes,
      true,
      false,
      lineSeed,
    );
    expect(lineRes.headers.get('Cache-Control')).toBe(EDGE_PAGE_CACHE_CONTROL);
    expect(lineRes.headers.get('X-Robots-Tag')).toBeNull();
    const lineEtag = lineRes.headers.get('ETag');
    expect(lineEtag).toBeTruthy();

    const line304 = await applySnapshotPageHeaders(
      new Request('https://waitgrade.org/line/caltrain/mainline', {
        headers: {'If-None-Match': lineEtag as string},
      }),
      {status: 200, headers: new Headers()},
      true,
      false,
      lineSeed,
    );
    expect(line304?.status).toBe(304);
  });
});
