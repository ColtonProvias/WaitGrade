import {describe, expect, it, vi} from 'vitest';
import {
  EDGE_CACHE_CONTROL,
  REGION_IDS,
  REGIONS,
  SPEC_HEADER_NAME,
  SPEC_VERSION,
} from '../src/core/constants.js';
import {formatClockHhmm} from '../src/core/headway.js';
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
import {
  applyEdgePageHeaders,
  missingBadgeResponse,
  uncachedJsonResponse,
} from '../src/data/edge-http.js';
import {filterStationSnapshotByService} from '../src/data/edge.js';
import {parseBadgeQuery} from '../src/design-system/badge.js';
import {inferFeedIdFromName} from '../src/design-system/service-lines.js';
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
    expect(SPEC_VERSION).toBe('0.3');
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
    expect(shouldCondenseDaily('A★', 'A★')).toBe(true);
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
    expect(svg).toContain('#FFFFFF');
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
      wdSub: undefined,
      weSub: undefined,
    });
  });

  it('preserves agency precedence in inferFeedIdFromName', () => {
    expect(inferFeedIdFromName('MDOT MARC Commuter Rail')).toBe('marc');
    expect(inferFeedIdFromName('Maryland Transit Light RailLink LRT')).toBe(
      'mdot-lrt',
    );
    expect(inferFeedIdFromName('MDOT MTA Metro Subway')).toBe('mdot-metro');
    expect(inferFeedIdFromName('Montréal exo Trains')).toBe('exo-trains');
    expect(inferFeedIdFromName('Montreal REM')).toBe('rem');
    expect(inferFeedIdFromName('STM Metro')).toBe('stm');
    expect(inferFeedIdFromName('MTA NYCT Subway')).toBe('mta-subway');
    expect(inferFeedIdFromName('SEPTA Regional Rail')).toBe('septa-rail');
    expect(inferFeedIdFromName('SEPTA Broad St Metro')).toBe('septa-metro');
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
