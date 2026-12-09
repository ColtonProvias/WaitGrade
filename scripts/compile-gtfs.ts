import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {
  GtfsFeed,
  haversineKm,
  makePiecewiseDepartures,
  type RepresentativeDatesMap,
} from '../src/core/gtfs-parser.js';
import {computeHEff, roundTo} from '../src/core/headway.js';
import {buildOdSummary, evaluateMultiTierPair} from '../src/core/pareto.js';
import {
  buildScheduleShard,
  evaluateStationHubFromShards,
  type RouteTierInfo,
} from '../src/core/schedule-shard.js';
import {
  TIER_ORDER,
  displayGradeRank,
  pickWorseDay,
  tierForDistance,
} from '../src/core/tiers.js';
import type {
  DistanceTier,
  FeedScheduleShard,
  Itinerary,
  LineStripSnapshot,
  ModeCode,
  OdDayEvaluation,
  RegionId,
  ServiceTierDefinition,
  ServiceTierEvaluation,
  SiteIndex,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
  TierWinner,
  TripComparison,
  TripSnapshot,
} from '../src/core/types.js';

const DEFAULT_FEEDS_DIR =
  process.env.WAITGRADE_FEEDS_DIR ??
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/386cb2e8-de10-443e-b1a3-c62e606e57f4/scratch/feeds';

interface StopMergeConfig {
  target: string;
  aliases: string[];
  name?: string;
}

interface FeedConfigEntry {
  id: string;
  file: string;
  url?: string;
  name: string;
  mode: ModeCode;
  region?: RegionId;
  railOnly: boolean;
  excludeRouteTypes?: string[];
  mergeTransfers?: boolean;
  mergeDirectionalStops?: boolean;
  stopMerges?: StopMergeConfig[];
  autoIndexRail?: boolean;
  defaultAllowTransfers: boolean;
  locationHint?: string;
  routeTiers?: Array<ServiceTierDefinition & {routeIds: string[]}>;
}

interface CrosswalkMergeConfig {
  slug: string;
  name: string;
  location: string;
  region?: RegionId;
  feedStops: Record<string, string | string[]>;
}

interface LineConfigEntry {
  agency: string;
  agencyName: string;
  lineId: string;
  name: string;
  feed: string;
  mode: ModeCode;
  tier: DistanceTier;
  tFastMin: number;
  excludedStopIds: string[];
  mainlineAnchorId: string;
  startAnchorId: string;
  majorStopIds: string[];
  transfersMap: Record<string, string>;
  slugMap: Record<string, string>;
}

interface FeedsConfig {
  targetDate: string;
  feeds: FeedConfigEntry[];
  crosswalkMerges?: CrosswalkMergeConfig[];
  lines: LineConfigEntry[];
}

interface StationDestConfig {
  destSlug: string;
  feed: string;
  origStopId: string;
  destStopId: string;
  operator: string;
  operatorSlug: string;
  mode: ModeCode;
  allowTransfers: boolean;
  routeLabel?: string;
  note?: string;
}

interface StationConfig {
  slug: string;
  name: string;
  shortName?: string;
  location: string;
  services: Array<{
    slug: string;
    feed: string;
    stopId: string;
    name: string;
    mode: ModeCode;
  }>;
  lineLinks?: Array<{agency: string; lineId: string; label: string}>;
  destinations: StationDestConfig[];
}

interface MultiTierTripConfig {
  originSlug: string;
  destSlug: string;
  feed: string;
  origStopId: string;
  destStopId: string;
  operator: string;
  mode: ModeCode;
  tierDefs: Array<ServiceTierDefinition & {routeIds: string[]}>;
}

interface HubsConfig {
  stations: StationConfig[];
  multiTierTrips: MultiTierTripConfig[];
  stationOnlyNames: Record<string, string>;
}

function getArgFeedsDir(): string {
  const idx = process.argv.indexOf('--feeds-dir');
  if (idx !== -1 && process.argv[idx + 1]) {
    return resolve(process.argv[idx + 1]);
  }
  return resolve(DEFAULT_FEEDS_DIR);
}

function getTargetIsoDate(defaultDate: string): string {
  if (
    process.argv.includes('--auto-date') ||
    process.env.WAITGRADE_TARGET_DATE === 'auto'
  ) {
    return new Date().toISOString().slice(0, 10);
  }
  if (process.env.WAITGRADE_TARGET_DATE) {
    return process.env.WAITGRADE_TARGET_DATE.trim();
  }
  return defaultDate;
}

function titleCaseIfAllCaps(s: string): string {
  if (s.length <= 4 || s !== s.toUpperCase() || !/[A-Z]/.test(s)) {
    return s;
  }
  const keepUpper = new Set([
    'SFO',
    'NYC',
    'NY',
    'NJ',
    'NJT',
    'LIRR',
    'PATH',
    'BART',
    'MNR',
    'CTA',
    'VTA',
    'JFK',
    'EWR',
    'OTC',
    'CUS',
    'UN',
  ]);
  return s
    .split(/\s+/)
    .map((w) => {
      if (keepUpper.has(w)) {
        return w;
      }
      return w.replace(/[A-Za-z]+/g, (part) =>
        keepUpper.has(part.toUpperCase())
          ? part.toUpperCase()
          : part[0].toUpperCase() + part.slice(1).toLowerCase(),
      );
    })
    .join(' ');
}

function cleanAutoStationName(raw: string): string {
  let s = titleCaseIfAllCaps(raw.trim());
  s = s.replace(/\s+Amtrak\s+Station$/i, '');
  s = s.replace(/\s+Caltrain\s+Station$/i, '');
  if (
    !/(Union Station|Penn Station|Tokyo Station|Osaka Station|30th St Station|Grand Central Terminal|Millennium Station)$/i.test(
      s,
    )
  ) {
    s = s.replace(/\s+Station$/i, '');
  }
  return s.trim() || raw.trim();
}

function slugifyStationName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'station'
  );
}

function summarizeBestByTier(
  rows: readonly StationDestinationRow[],
): StationHubSnapshot['bestByTier'] {
  const best = {
    Urban: null,
    Regional: null,
    'Inter-City': null,
    'Long-Distance': null,
  } as Record<DistanceTier, TierWinner | null>;

  for (const tier of TIER_ORDER) {
    const eligible = rows.filter((r) => r.tier === tier && r.wdGrade !== '—');
    if (eligible.length === 0) {
      continue;
    }
    const sorted = [...eligible].sort((a, b) => {
      const gr = displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade);
      if (gr !== 0) {
        return gr;
      }
      const weGr = displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade);
      if (weGr !== 0) {
        return weGr;
      }
      const aw = a.wdHEff ?? Number.POSITIVE_INFINITY;
      const bw = b.wdHEff ?? Number.POSITIVE_INFINITY;
      if (aw !== bw) {
        return aw - bw;
      }
      return (
        (a.weHEff ?? Number.POSITIVE_INFINITY) -
        (b.weHEff ?? Number.POSITIVE_INFINITY)
      );
    });
    const w = sorted[0];
    best[tier] = {
      route: w.routeLabel ?? w.operator,
      destination: w.destName,
      mode: w.mode,
      wdGrade: w.wdGrade,
      wdHEff: w.wdHEff,
      weGrade: w.weGrade,
      weHEff: w.weHEff,
    };
  }
  return best;
}

function toDayEvalFromDepartures(
  deps: readonly number[],
  durMin: number,
  tier: DistanceTier,
): OdDayEvaluation {
  const m = computeHEff(deps, durMin, tier);
  return {
    ...m,
    minDurMin: m.countRaw > 0 ? durMin : null,
    medianDurMin: m.countRaw > 0 ? durMin : null,
    directKept: m.countRaw,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function buildCuratedShinkansenPair(params: {
  originSlug: string;
  originName: string;
  destSlug: string;
  destName: string;
}): TripSnapshot {
  const distKm = 515.4;
  const tier = tierForDistance(distKm);

  const nozomiWdDeps = makePiecewiseDepartures(
    [6, 0],
    [21, 24],
    [
      [450, 10.0],
      [570, 6.0],
      [960, 9.0],
      [1170, 6.0],
      [1290, 9.0],
    ],
  );
  const nozomiWkDeps = makePiecewiseDepartures(
    [6, 0],
    [21, 24],
    [
      [480, 10.0],
      [1140, 8.0],
      [1290, 9.0],
    ],
  );
  const hikariWdDeps = makePiecewiseDepartures(
    [6, 3],
    [21, 23],
    [[1440, 28.0]],
  );
  const hikariWkDeps = makePiecewiseDepartures(
    [6, 3],
    [21, 23],
    [[1440, 28.0]],
  );
  const kodamaWdDeps = makePiecewiseDepartures([6, 6], [21, 6], [[1440, 42.0]]);
  const kodamaWkDeps = makePiecewiseDepartures([6, 6], [21, 6], [[1440, 42.0]]);

  const buildItins = (
    nozDeps: number[],
    hikDeps: number[],
    kodDeps: number[],
    dayTag: string,
  ): Itinerary[] => {
    const out: Itinerary[] = [];
    nozDeps.forEach((d, i) =>
      out.push({
        depMin: d,
        arrMin: d + 150,
        isDirect: true,
        tripId: `noz_${dayTag}_${i}`,
        serviceTier: 'nozomi',
      }),
    );
    hikDeps.forEach((d, i) =>
      out.push({
        depMin: d,
        arrMin: d + 175,
        isDirect: true,
        tripId: `hik_${dayTag}_${i}`,
        serviceTier: 'hikari',
      }),
    );
    kodDeps.forEach((d, i) =>
      out.push({
        depMin: d,
        arrMin: d + 230,
        isDirect: true,
        tripId: `kod_${dayTag}_${i}`,
        serviceTier: 'kodama',
      }),
    );
    return out;
  };

  const wdCands = buildItins(nozomiWdDeps, hikariWdDeps, kodamaWdDeps, 'wd');
  const wkCands = buildItins(nozomiWkDeps, hikariWkDeps, kodamaWkDeps, 'wk');

  const multi = evaluateMultiTierPair({
    tier,
    wdCandidates: wdCands,
    satCandidates: wkCands,
    sunCandidates: wkCands,
    combinedMeta: {
      slug: 'combined',
      name: 'Any train',
      tagline: 'Combined · fastest available',
    },
    tierDefs: [
      {slug: 'nozomi', name: 'Nozomi', tagline: 'Fastest · surcharge'},
      {slug: 'hikari', name: 'Hikari', tagline: 'JR Pass · ~28m wait'},
      {slug: 'kodama', name: 'Kodama', tagline: 'Budget · all stops'},
    ],
  });

  return {
    originSlug: params.originSlug,
    originName: params.originName,
    destSlug: params.destSlug,
    destName: params.destName,
    distanceKm: distKm,
    distanceSource: 'curated_tokaido',
    tier,
    operators: ['Tokaido Shinkansen (JR Central)'],
    modes: ['HSR'],
    fastestDurMin: multi.combined.weekday.minDurMin,
    medianDurMin: multi.combined.weekday.medianDurMin,
    combined: multi.combined,
    tiers: multi.tiers,
    directOnlySummary: multi.directOnlySummary,
    dates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    source: 'CURATED BENCHMARK',
  };
}

function buildShinOsakaCuratedStation(
  tokyoTrip: TripSnapshot,
): StationHubSnapshot {
  const rows: StationDestinationRow[] = [];

  const addCurated = (params: {
    destSlug: string;
    destName: string;
    distKm: number;
    tFast: number;
    mode: ModeCode;
    route: string;
    note: string;
    wdDeps: number[];
    wkDeps: number[];
    dirWdDeps?: number[];
  }) => {
    const tier = tierForDistance(params.distKm);
    const wdDay = toDayEvalFromDepartures(params.wdDeps, params.tFast, tier);
    const wkDay = toDayEvalFromDepartures(params.wkDeps, params.tFast, tier);
    const summary = buildOdSummary(wdDay, wkDay, wkDay);
    const dirDay = params.dirWdDeps
      ? toDayEvalFromDepartures(params.dirWdDeps, params.tFast, tier)
      : undefined;
    rows.push({
      destSlug: params.destSlug,
      destName: params.destName,
      distanceKm: roundTo(params.distKm, 1),
      tier,
      durMin: Math.round(params.tFast),
      operator: 'JR / Osaka Metro',
      operatorSlug: params.mode.toLowerCase(),
      mode: params.mode,
      routeLabel: params.route,
      note: params.note,
      wdGrade: summary.weekdayGrade,
      wdHEff: summary.weekdayHEff,
      weGrade: summary.weekendGrade,
      weHEff: summary.weekendHEff,
      wdCount: wdDay.countRaw,
      weCount: wkDay.countRaw,
      isPartWeek: false,
      directWdGrade: dirDay ? dirDay.displayGrade : undefined,
      directWdHEff:
        dirDay && dirDay.hEff !== null ? roundTo(dirDay.hEff, 1) : undefined,
    });
  };

  addCurated({
    destSlug: 'osaka-station',
    destName: 'Osaka Station',
    distKm: 3.8,
    tFast: 4.0,
    mode: 'RAIL',
    route: 'JR Kyoto Line (Combined)',
    note: 'Special Rapid + Rapid + Local all stop',
    wdDeps: makePiecewiseDepartures(
      [5, 0],
      [24, 15],
      [
        [420, 6.0],
        [540, 2.5],
        [1020, 3.75],
        [1200, 3.0],
        [1380, 5.0],
        [1460, 8.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [5, 0],
      [24, 15],
      [
        [450, 7.5],
        [540, 4.0],
        [1200, 3.75],
        [1380, 5.5],
        [1460, 8.0],
      ],
    ),
  });

  addCurated({
    destSlug: 'umeda-namba',
    destName: 'Umeda · Namba',
    distKm: 7.0,
    tFast: 14.0,
    mode: 'METRO',
    route: 'Osaka Metro Midosuji Line',
    note: 'Subway spine · 2–4m peak / 4–4.5m base',
    wdDeps: makePiecewiseDepartures(
      [5, 10],
      [23, 55],
      [
        [420, 5.5],
        [570, 2.25],
        [1020, 3.75],
        [1200, 2.5],
        [1380, 4.5],
        [1440, 7.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [5, 10],
      [23, 55],
      [
        [450, 7.5],
        [1260, 4.5],
        [1380, 6.0],
        [1440, 8.0],
      ],
    ),
  });

  addCurated({
    destSlug: 'kyoto-station',
    destName: 'Kyoto Station',
    distKm: 39.0,
    tFast: 24.0,
    mode: 'RAIL',
    route: 'JR Special Rapid + Rapid',
    note: '15m Shin-Kaisoku + 15m Kaisoku staggered',
    wdDeps: makePiecewiseDepartures(
      [5, 20],
      [23, 50],
      [
        [420, 15.0],
        [570, 7.5],
        [1260, 7.5],
        [1380, 10.0],
        [1440, 15.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [5, 20],
      [23, 50],
      [
        [450, 15.0],
        [1260, 7.5],
        [1380, 12.0],
        [1440, 15.0],
      ],
    ),
  });

  addCurated({
    destSlug: 'kyuhoji',
    destName: 'Kyuhoji',
    distKm: 20.2,
    tFast: 32.0,
    mode: 'RAIL',
    route: 'JR Osaka Higashi Line',
    note: 'Steady 15m daytime suburban orbital',
    wdDeps: makePiecewiseDepartures(
      [5, 30],
      [23, 35],
      [
        [420, 20.0],
        [540, 12.0],
        [1020, 15.0],
        [1200, 12.0],
        [1380, 15.0],
        [1440, 20.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [5, 30],
      [23, 35],
      [
        [450, 20.0],
        [1260, 15.0],
        [1440, 20.0],
      ],
    ),
  });

  const harukaDeps: number[] = [];
  for (let m = 5 * 60 + 45; m <= 22 * 60 + 15; m += 30) {
    harukaDeps.push(m);
  }
  addCurated({
    destSlug: 'kansai-airport',
    destName: 'Kansai Airport (KIX)',
    distKm: 57.4,
    tFast: 50.0,
    mode: 'RAIL',
    route: 'JR Haruka Express',
    note: '30m clockface · ends 22:15 (late gap penalty)',
    wdDeps: harukaDeps,
    wkDeps: harukaDeps,
  });

  rows.push({
    destSlug: 'tokyo',
    destName: 'Nagoya · Tokyo',
    distanceKm: 515.4,
    tier: 'Inter-City',
    durMin: 150,
    operator: 'Tokaido Shinkansen',
    operatorSlug: 'shinkansen',
    mode: 'HSR',
    routeLabel: 'Tokaido Shinkansen',
    note: 'Any train · Nozomi / Hikari / Kodama tiers',
    wdGrade: tokyoTrip.combined.summary.weekdayGrade,
    wdHEff: tokyoTrip.combined.summary.weekdayHEff,
    weGrade: tokyoTrip.combined.summary.weekendGrade,
    weHEff: tokyoTrip.combined.summary.weekendHEff,
    wdCount: tokyoTrip.combined.weekday.countRaw,
    weCount: tokyoTrip.combined.sunday.countRaw,
    isPartWeek: false,
  });

  addCurated({
    destSlug: 'hiroshima',
    destName: 'Okayama · Hiroshima',
    distKm: 306.0,
    tFast: 82.0,
    mode: 'HSR',
    route: 'Sanyo Shinkansen',
    note: 'Nozomi + Mizuho + Sakura trunk',
    wdDeps: makePiecewiseDepartures(
      [6, 0],
      [22, 0],
      [
        [450, 15.0],
        [570, 10.0],
        [990, 12.0],
        [1170, 10.0],
        [1320, 15.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [6, 0],
      [22, 0],
      [
        [480, 15.0],
        [1170, 12.0],
        [1320, 15.0],
      ],
    ),
  });

  const odaDir = [
    378, 447, 507, 567, 627, 687, 747, 807, 867, 927, 987, 1047, 1107, 1167,
    1227, 1266,
  ];
  const odaXfer = makePiecewiseDepartures(
    [6, 0],
    [21, 10],
    [
      [480, 30.0],
      [1290, 28.0],
    ],
  );
  addCurated({
    destSlug: 'odawara',
    destName: 'Odawara',
    distKm: 439.0,
    tFast: 135.0,
    mode: 'HSR',
    route: 'Tokaido Shinkansen',
    note: 'Nozomi → Kodama cross-platform transfer',
    wdDeps: odaXfer,
    wkDeps: odaXfer,
    dirWdDeps: odaDir,
  });

  addCurated({
    destSlug: 'hakata',
    destName: 'Hakata (Fukuoka)',
    distKm: 553.7,
    tFast: 148.0,
    mode: 'HSR',
    route: 'Sanyo Shinkansen',
    note: 'Nozomi + Mizuho + Sakura · ~2h 28m',
    wdDeps: makePiecewiseDepartures(
      [6, 0],
      [21, 30],
      [
        [450, 20.0],
        [600, 15.0],
        [1020, 18.0],
        [1200, 15.0],
        [1300, 20.0],
      ],
    ),
    wkDeps: makePiecewiseDepartures(
      [6, 0],
      [21, 30],
      [
        [480, 20.0],
        [1170, 18.0],
        [1300, 20.0],
      ],
    ),
  });

  const kagDeps = makePiecewiseDepartures(
    [6, 0],
    [19, 55],
    [
      [540, 35.0],
      [1080, 40.0],
      [1200, 45.0],
    ],
  );
  addCurated({
    destSlug: 'kagoshima',
    destName: 'Kumamoto · Kagoshima',
    distKm: 672.0,
    tFast: 225.0,
    mode: 'HSR',
    route: 'Sanyo–Kyushu Shinkansen',
    note: 'Through Mizuho + Sakura · ~3h 45m',
    wdDeps: kagDeps,
    wkDeps: kagDeps,
  });

  return {
    slug: 'shin-osaka',
    name: 'Shin-Osaka',
    shortName: 'SHIN-OSAKA',
    location: 'Osaka, Japan · Tokaido/Sanyo Shinkansen, JR & Metro Hub',
    services: [
      {slug: 'shinkansen', name: 'Shinkansen', mode: 'HSR'},
      {slug: 'jr-west', name: 'JR West', mode: 'RAIL'},
      {slug: 'osaka-metro', name: 'Osaka Metro', mode: 'METRO'},
    ],
    sampleDates: {Curated: '2026-12-09'},
    bestByTier: summarizeBestByTier(rows),
    destinations: rows,
  };
}

function normalizeDirectionalLabel(s: string): string {
  return s
    .replace(/^Metro\s+/i, '')
    .replace(
      /\s*\/\s*(Downtown|Downtn|Outbound|Outbd|Inbound|Inbd|Bayview|Caltrain|Balboa Park)$/i,
      '',
    )
    .replace(/\s+(Outbound|Outbd|Inbound|Inbd|Arrive)$/i, '')
    .replace(/\s+Station$/i, '')
    .trim()
    .toLowerCase();
}

function applyFeedNormalization(feed: GtfsFeed, cfg: FeedConfigEntry): void {
  const tripCounts = new Map<string, number>();
  const activeStops = new Set<string>();
  for (const stops of feed.tripStops.values()) {
    const seen = new Set<string>();
    for (const s of stops) {
      activeStops.add(s.canonId);
      if (!seen.has(s.canonId)) {
        seen.add(s.canonId);
        tripCounts.set(s.canonId, (tripCounts.get(s.canonId) ?? 0) + 1);
      }
    }
  }

  const explicitTargets = new Set<string>();
  if (cfg.stopMerges && cfg.stopMerges.length > 0) {
    const remap = new Map<string, string>();
    const names = new Map<string, string>();
    for (const rule of cfg.stopMerges) {
      explicitTargets.add(rule.target);
      for (const alias of rule.aliases) {
        if (alias !== rule.target) {
          remap.set(alias, rule.target);
        }
      }
      if (rule.name) {
        names.set(rule.target, rule.name);
      }
    }
    feed.applyStopCanonicalMap(remap, names);
  }

  if (cfg.mergeTransfers && feed.transfers.length > 0) {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) {
        return x;
      }
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) {
        parent.set(rb, ra);
      }
    };

    for (const cid of feed.canonicalMeta.keys()) {
      parent.set(cid, cid);
    }
    for (const tr of feed.transfers) {
      const a = feed.stopToCanon.get(tr.fromStopId) ?? tr.fromStopId;
      const b = feed.stopToCanon.get(tr.toStopId) ?? tr.toStopId;
      if (a !== b && feed.canonicalMeta.has(a) && feed.canonicalMeta.has(b)) {
        union(a, b);
      }
    }

    const comps = new Map<string, string[]>();
    for (const cid of feed.canonicalMeta.keys()) {
      const root = find(cid);
      let list = comps.get(root);
      if (!list) {
        list = [];
        comps.set(root, list);
      }
      list.push(cid);
    }

    const trRemap = new Map<string, string>();
    for (const members of comps.values()) {
      if (members.length <= 1) {
        continue;
      }
      members.sort((a, b) => {
        const aExp = explicitTargets.has(a) ? 1 : 0;
        const bExp = explicitTargets.has(b) ? 1 : 0;
        if (aExp !== bExp) {
          return bExp - aExp;
        }
        const diff = (tripCounts.get(b) ?? 0) - (tripCounts.get(a) ?? 0);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      const rep = members[0];
      for (const m of members) {
        if (m !== rep) {
          trRemap.set(m, rep);
        }
      }
    }
    if (trRemap.size > 0) {
      feed.applyStopCanonicalMap(trRemap);
    }
  }

  if (cfg.mergeDirectionalStops) {
    const groups: Array<{
      norm: string;
      lat: number;
      lon: number;
      ids: string[];
    }> = [];
    for (const cid of Array.from(activeStops).sort()) {
      const meta = feed.canonicalMeta.get(cid);
      if (!meta) {
        continue;
      }
      const nk = normalizeDirectionalLabel(meta.name);
      if (!nk) {
        continue;
      }
      let match:
        {norm: string; lat: number; lon: number; ids: string[]} | undefined;
      for (const g of groups) {
        if (
          g.norm === nk &&
          haversineKm(g.lat, g.lon, meta.lat, meta.lon) < 0.22
        ) {
          match = g;
          break;
        }
      }
      if (!match) {
        match = {norm: nk, lat: meta.lat, lon: meta.lon, ids: []};
        groups.push(match);
      }
      match.ids.push(cid);
    }

    const dirRemap = new Map<string, string>();
    for (const g of groups) {
      if (g.ids.length <= 1) {
        continue;
      }
      g.ids.sort((a, b) => {
        const aExp = explicitTargets.has(a) ? 1 : 0;
        const bExp = explicitTargets.has(b) ? 1 : 0;
        if (aExp !== bExp) {
          return bExp - aExp;
        }
        const diff = (tripCounts.get(b) ?? 0) - (tripCounts.get(a) ?? 0);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      const rep = g.ids[0];
      for (const m of g.ids) {
        if (m !== rep) {
          dirRemap.set(m, rep);
        }
      }
    }
    if (dirRemap.size > 0) {
      feed.applyStopCanonicalMap(dirRemap);
    }
  }
}

function main() {
  const tStart = Date.now();
  const repoRoot = resolve(import.meta.dirname, '..');
  const feedsDir = getArgFeedsDir();
  const outRoot = join(repoRoot, 'public', 'data', 'v1');

  const feedsConfig: FeedsConfig = JSON.parse(
    readFileSync(join(repoRoot, 'scripts', 'feeds.config.json'), 'utf-8'),
  );
  const hubsConfig: HubsConfig = JSON.parse(
    readFileSync(join(repoRoot, 'scripts', 'hubs.config.json'), 'utf-8'),
  );

  const targetDate = getTargetIsoDate(feedsConfig.targetDate);
  console.log(`[compile-gtfs] Target reference date: ${targetDate}`);

  // Load configured GTFS zips
  const loadedFeeds = new Map<
    string,
    {feed: GtfsFeed; repDates: RepresentativeDatesMap; cfg: FeedConfigEntry}
  >();
  for (const cfg of feedsConfig.feeds) {
    const zipPath = join(feedsDir, cfg.file);
    const bytes = new Uint8Array(readFileSync(zipPath));
    const feed = new GtfsFeed(cfg.name, bytes, {
      railOnly: cfg.railOnly,
      excludeRouteTypes: cfg.excludeRouteTypes,
    });
    applyFeedNormalization(feed, cfg);
    const repDates = feed.pickRepresentativeDates(targetDate);
    loadedFeeds.set(cfg.id, {feed, repDates, cfg});
    console.log(
      `[feed] ${cfg.name}: ${feed.trips.size} trips | WD=${repDates.weekday.date} (${repDates.weekday.tripCount}) | Sat=${repDates.saturday.date} | Sun=${repDates.sunday.date}`,
    );
  }

  rmSync(outRoot, {recursive: true, force: true});
  mkdirSync(join(outRoot, 'stations'), {recursive: true});
  mkdirSync(join(outRoot, 'trips'), {recursive: true});
  mkdirSync(join(outRoot, 'lines'), {recursive: true});
  mkdirSync(join(outRoot, 'feeds'), {recursive: true});

  const stationNameLookup = new Map<string, string>(
    Object.entries(hubsConfig.stationOnlyNames),
  );
  for (const st of hubsConfig.stations) {
    stationNameLookup.set(st.slug, st.name);
  }

  const tripSnapshots = new Map<string, TripSnapshot>();
  const stationSnapshots: StationHubSnapshot[] = [];

  // 1. Evaluate all stations & O-D destinations
  for (const stCfg of hubsConfig.stations) {
    const destRows: StationDestinationRow[] = [];
    const sampleDates: Record<string, string> = {};
    for (const svc of stCfg.services) {
      const fEntry = loadedFeeds.get(svc.feed);
      if (fEntry) {
        sampleDates[svc.name] = fEntry.repDates.weekday.date;
      }
    }

    for (const destCfg of stCfg.destinations) {
      const fEntry = loadedFeeds.get(destCfg.feed);
      if (!fEntry) {
        throw new Error(`Unknown feed id: ${destCfg.feed}`);
      }

      const od = fEntry.feed.summarizeOd(
        destCfg.origStopId,
        destCfg.destStopId,
        fEntry.repDates,
        {
          allowTransfers: destCfg.allowTransfers,
        },
      );
      const destName =
        stationNameLookup.get(destCfg.destSlug) ?? od.destination;
      const wd = od.weekday.withTransfers;
      const sat = od.saturday.withTransfers;
      const sun = od.sunday.withTransfers;
      const wk = pickWorseDay(sat, sun);
      const isPartWeek =
        wd.countRaw === 0 || sat.countRaw === 0 || sun.countRaw === 0;

      destRows.push({
        destSlug: destCfg.destSlug,
        destName,
        distanceKm: roundTo(od.distanceKm, 1),
        tier: od.tier,
        durMin:
          wd.minDurMin !== null
            ? Math.round(wd.minDurMin)
            : wk.minDurMin !== null
              ? Math.round(wk.minDurMin)
              : null,
        operator: destCfg.operator,
        operatorSlug: destCfg.operatorSlug,
        mode: destCfg.mode,
        routeLabel: destCfg.routeLabel ?? destCfg.operator,
        note: destCfg.note,
        wdGrade: od.summary.weekdayGrade,
        wdHEff: od.summary.weekdayHEff,
        weGrade: od.summary.weekendGrade,
        weHEff: od.summary.weekendHEff,
        wdCount: wd.countRaw,
        weCount:
          Math.min(sat.countRaw, sun.countRaw) === 0
            ? Math.max(sat.countRaw, sun.countRaw)
            : wk.countRaw,
        isPartWeek,
        directWdGrade:
          od.summary.directWeekdayGrade !== od.summary.weekdayGrade
            ? od.summary.directWeekdayGrade
            : undefined,
        directWdHEff:
          od.summary.directWeekdayGrade !== od.summary.weekdayGrade
            ? od.summary.directWeekdayHEff
            : undefined,
      });

      const tripKey = `${stCfg.slug}__${destCfg.destSlug}`;
      if (!tripSnapshots.has(tripKey)) {
        const combinedEval: ServiceTierEvaluation = {
          slug: 'combined',
          name: 'Any train',
          tagline: destCfg.allowTransfers
            ? `${destCfg.operator} · direct + timed transfer`
            : `${destCfg.operator} · direct service`,
          summary: od.summary,
          weekday: wd,
          saturday: sat,
          sunday: sun,
        };
        tripSnapshots.set(tripKey, {
          originSlug: stCfg.slug,
          originName: stCfg.name,
          destSlug: destCfg.destSlug,
          destName,
          distanceKm: roundTo(od.distanceKm, 1),
          distanceSource: od.distanceSource,
          tier: od.tier,
          operators: [destCfg.operator],
          modes: [destCfg.mode],
          fastestDurMin: wd.minDurMin ?? wk.minDurMin,
          medianDurMin: wd.medianDurMin ?? wk.medianDurMin,
          combined: combinedEval,
          tiers: [],
          directOnlySummary: buildOdSummary(
            od.weekday.directOnly,
            od.saturday.directOnly,
            od.sunday.directOnly,
          ),
          dates: {
            weekday: od.weekday.date,
            saturday: od.saturday.date,
            sunday: od.sunday.date,
          },
          source: 'LIVE GTFS',
        });
      }
    }

    // Include curated ACE Rail row on San Jose Diridon
    if (stCfg.slug === 'san-jose-diridon') {
      const aceDeps = [15 * 60 + 35, 16 * 60 + 35, 17 * 60 + 35, 18 * 60 + 35];
      const aceWd = toDayEvalFromDepartures(aceDeps, 132, 'Inter-City');
      const aceWk = toDayEvalFromDepartures([], 132, 'Inter-City');
      const aceSum = buildOdSummary(aceWd, aceWk, aceWk);
      destRows.push({
        destSlug: 'fremont-stockton',
        destName: 'Fremont · Stockton',
        distanceKm: 117.0,
        tier: 'Inter-City',
        durMin: 132,
        operator: 'ACE Rail',
        operatorSlug: 'ace',
        mode: 'RAIL',
        routeLabel: 'ACE Rail (Eastbound)',
        note: '4 PM-peak WD trips · 0 WE',
        wdGrade: aceSum.weekdayGrade,
        wdHEff: aceSum.weekdayHEff,
        weGrade: aceSum.weekendGrade,
        weHEff: aceSum.weekendHEff,
        wdCount: aceWd.countRaw,
        weCount: 0,
        isPartWeek: true,
      });
    }

    const stationSnap: StationHubSnapshot = {
      slug: stCfg.slug,
      name: stCfg.name,
      shortName: stCfg.shortName,
      location: stCfg.location,
      services: stCfg.services.map((s) => ({
        slug: s.slug,
        name: s.name,
        mode: s.mode,
      })),
      sampleDates,
      bestByTier: summarizeBestByTier(destRows),
      destinations: destRows,
      lineLinks: stCfg.lineLinks,
    };
    stationSnapshots.push(stationSnap);
  }

  // 2. Multi-tier GTFS trips (e.g., NEC Acela vs Northeast Regional vs Keystone)
  for (const mt of hubsConfig.multiTierTrips) {
    const fEntry = loadedFeeds.get(mt.feed);
    if (!fEntry) {
      continue;
    }
    const key = `${mt.originSlug}__${mt.destSlug}`;
    const existing = tripSnapshots.get(key);
    const originName = stationNameLookup.get(mt.originSlug) ?? mt.origStopId;
    const destName = stationNameLookup.get(mt.destSlug) ?? mt.destStopId;

    const comb = fEntry.feed.summarizeOd(
      mt.origStopId,
      mt.destStopId,
      fEntry.repDates,
      {
        allowTransfers: false,
      },
    );

    const tierEvals: ServiceTierEvaluation[] = [];
    for (const tDef of mt.tierDefs) {
      const odTier = fEntry.feed.summarizeOd(
        mt.origStopId,
        mt.destStopId,
        fEntry.repDates,
        {
          allowTransfers: false,
          routeIds: new Set(tDef.routeIds),
        },
      );
      tierEvals.push({
        slug: tDef.slug,
        name: tDef.name,
        tagline: tDef.tagline,
        badgeNote: tDef.badgeNote,
        summary: odTier.summary,
        weekday: odTier.weekday.withTransfers,
        saturday: odTier.saturday.withTransfers,
        sunday: odTier.sunday.withTransfers,
      });
    }

    const combinedEval: ServiceTierEvaluation = {
      slug: 'combined',
      name: 'Any train',
      tagline: 'Combined · all rail tiers',
      summary: comb.summary,
      weekday: comb.weekday.withTransfers,
      saturday: comb.saturday.withTransfers,
      sunday: comb.sunday.withTransfers,
    };

    tripSnapshots.set(key, {
      originSlug: mt.originSlug,
      originName,
      destSlug: mt.destSlug,
      destName,
      distanceKm: roundTo(comb.distanceKm, 1),
      distanceSource: comb.distanceSource,
      tier: comb.tier,
      operators: [mt.operator],
      modes: [mt.mode],
      fastestDurMin: comb.weekday.withTransfers.minDurMin,
      medianDurMin: comb.weekday.withTransfers.medianDurMin,
      combined: combinedEval,
      tiers: tierEvals,
      directOnlySummary: existing?.directOnlySummary ?? combinedEval.summary,
      dates: {
        weekday: comb.weekday.date,
        saturday: comb.saturday.date,
        sunday: comb.sunday.date,
      },
      source: 'LIVE GTFS',
    });
  }

  // 3. Curated Tokyo <-> Shin-Osaka Multi-Tier Trips + Tokyo & Shin-Osaka Hubs
  const tokyoToShinOsaka = buildCuratedShinkansenPair({
    originSlug: 'tokyo',
    originName: 'Tokyo Station',
    destSlug: 'shin-osaka',
    destName: 'Shin-Osaka',
  });
  const shinOsakaToTokyo = buildCuratedShinkansenPair({
    originSlug: 'shin-osaka',
    originName: 'Shin-Osaka',
    destSlug: 'tokyo',
    destName: 'Tokyo Station',
  });
  tripSnapshots.set('tokyo__shin-osaka', tokyoToShinOsaka);
  tripSnapshots.set('shin-osaka__tokyo', shinOsakaToTokyo);

  const shinOsakaStation = buildShinOsakaCuratedStation(shinOsakaToTokyo);
  const tokyoStation: StationHubSnapshot = {
    slug: 'tokyo',
    name: 'Tokyo Station',
    shortName: 'TOKYO',
    location: 'Tokyo, Japan · Tokaido Shinkansen Terminus',
    services: [{slug: 'shinkansen', name: 'Tokaido Shinkansen', mode: 'HSR'}],
    sampleDates: {Curated: '2026-12-09'},
    bestByTier: {
      Urban: null,
      Regional: null,
      'Inter-City': {
        route: 'Tokaido Shinkansen',
        destination: 'Shin-Osaka',
        mode: 'HSR',
        wdGrade: tokyoToShinOsaka.combined.summary.weekdayGrade,
        wdHEff: tokyoToShinOsaka.combined.summary.weekdayHEff,
        weGrade: tokyoToShinOsaka.combined.summary.weekendGrade,
        weHEff: tokyoToShinOsaka.combined.summary.weekendHEff,
      },
      'Long-Distance': null,
    },
    destinations: [
      {
        destSlug: 'shin-osaka',
        destName: 'Shin-Osaka',
        distanceKm: 515.4,
        tier: 'Inter-City',
        durMin: 150,
        operator: 'Tokaido Shinkansen',
        operatorSlug: 'shinkansen',
        mode: 'HSR',
        routeLabel: 'Any train · Nozomi / Hikari / Kodama tiers',
        note: 'Compare combined convenience vs. Nozomi / Hikari / Kodama beneath',
        wdGrade: tokyoToShinOsaka.combined.summary.weekdayGrade,
        wdHEff: tokyoToShinOsaka.combined.summary.weekdayHEff,
        weGrade: tokyoToShinOsaka.combined.summary.weekendGrade,
        weHEff: tokyoToShinOsaka.combined.summary.weekendHEff,
        wdCount: tokyoToShinOsaka.combined.weekday.countRaw,
        weCount: tokyoToShinOsaka.combined.sunday.countRaw,
        isPartWeek: false,
      },
    ],
  };
  stationSnapshots.push(shinOsakaStation, tokyoStation);

  // Attach contextual comparisons on featured trip cards
  const addComparison = (tripSlug: string, targets: string[]) => {
    const t = tripSnapshots.get(tripSlug);
    if (!t) {
      return;
    }
    const comps: TripComparison[] = [];
    for (const k of targets) {
      const other = tripSnapshots.get(k);
      if (!other) {
        continue;
      }
      comps.push({
        label: `${other.originName} → ${other.destName}`,
        meta: `${other.operators[0]} · ${other.tier}`,
        tripSlug: `${other.originSlug}/${other.destSlug}`,
        wdGrade: other.combined.summary.weekdayGrade,
        weGrade: other.combined.summary.weekendGrade,
        wdHEff: other.combined.summary.weekdayHEff,
        weHEff: other.combined.summary.weekendHEff,
      });
    }
    t.comparisons = comps;
  };
  addComparison('sf-embarcadero__daly-city', [
    'millbrae__sf-embarcadero',
    'millbrae__palo-alto',
    'millbrae__broadway',
  ]);
  addComparison('millbrae__palo-alto', [
    'millbrae__sf-embarcadero',
    'sf-embarcadero__daly-city',
    'millbrae__broadway',
  ]);
  addComparison('tokyo__shin-osaka', [
    'ny-moynihan__philadelphia-30th',
    'ny-moynihan__washington-union',
    'los-angeles-union__san-diego',
  ]);
  addComparison('times-sq-42-st__14-st-union-sq', [
    'grand-central__times-sq-42-st',
    'world-trade-center__newark',
    'sf-embarcadero__daly-city',
  ]);
  addComparison('grand-central__stamford', [
    'ny-moynihan__newark',
    'ny-moynihan__jamaica',
    'chicago-union__naperville',
  ]);
  addComparison('clark-lake__ohare', [
    'clark-lake__midway',
    'times-sq-42-st__14-st-union-sq',
    'sf-embarcadero__sfo-airport',
  ]);
  addComparison('chicago-union__naperville', [
    'chicago-union__milwaukee',
    'chicago-union__st-louis',
    'millbrae__palo-alto',
  ]);

  // 4. Line Strips (Caltrain Mainline)
  const lineSnapshots: LineStripSnapshot[] = [];
  for (const lineCfg of feedsConfig.lines) {
    const fEntry = loadedFeeds.get(lineCfg.feed);
    if (!fEntry) {
      continue;
    }
    const evalRes = fEntry.feed.evaluateLineStrip({
      repDates: fEntry.repDates,
      tier: lineCfg.tier,
      tFastMin: lineCfg.tFastMin,
      excludedStopIds: new Set(lineCfg.excludedStopIds),
      mainlineAnchorId: lineCfg.mainlineAnchorId,
      majorStopIds: new Set(lineCfg.majorStopIds),
      transfersMap: lineCfg.transfersMap,
      slugMap: lineCfg.slugMap,
      startAnchorId: lineCfg.startAnchorId,
    });
    const lineSnap: LineStripSnapshot = {
      agency: lineCfg.agency,
      agencyName: lineCfg.agencyName,
      lineId: lineCfg.lineId,
      name: lineCfg.name,
      mode: lineCfg.mode,
      tier: lineCfg.tier,
      tFastMin: lineCfg.tFastMin,
      dates: {
        weekday: fEntry.repDates.weekday.date,
        saturday: fEntry.repDates.saturday.date,
        sunday: fEntry.repDates.sunday.date,
      },
      mainlineSummary: evalRes.mainlineSummary,
      fullSummary: evalRes.fullSummary,
      stations: evalRes.stations,
    };
    lineSnapshots.push(lineSnap);
  }

  // 5. Full-network station auto-indexing, intermodal crosswalks & compact schedule shards
  interface RegistryEntry {
    slug: string;
    name: string;
    location: string;
    region?: RegionId;
    services: Set<string>;
    modes: Set<ModeCode>;
    feedStops: Record<string, string | string[]>;
    isFeatured: boolean;
    destinationCount: number;
    lineLinks?: Array<{agency: string; lineId: string; label: string}>;
  }

  const FEED_REGION: Record<string, RegionId> = Object.fromEntries(
    feedsConfig.feeds.map((f) => [f.id, f.region ?? 'national']),
  );

  function inferRegion(
    feedIds: readonly string[],
    slug: string,
    explicit?: RegionId,
  ): RegionId {
    if (explicit) {
      return explicit;
    }
    if (slug === 'tokyo' || slug === 'shin-osaka') {
      return 'international';
    }
    const set = new Set(feedIds);
    if (
      set.has('bart') ||
      set.has('caltrain') ||
      set.has('vta') ||
      set.has('muni') ||
      set.has('smart')
    ) {
      return 'bay-area';
    }
    if (
      set.has('mta-subway') ||
      set.has('lirr') ||
      set.has('mnr') ||
      set.has('njt-rail') ||
      set.has('path')
    ) {
      return 'nyc';
    }
    if (set.has('cta') || set.has('metra')) {
      return 'chicago';
    }
    for (const fid of feedIds) {
      if (FEED_REGION[fid] && FEED_REGION[fid] !== 'national') {
        return FEED_REGION[fid];
      }
    }
    return 'national';
  }

  const registry = new Map<string, RegistryEntry>();
  const feedStopToSlug = new Map<string, string>(); // `${feedId}:${stopId}` -> slug
  const featuredSnapshotMap = new Map<string, StationHubSnapshot>();
  for (const st of stationSnapshots) {
    featuredSnapshotMap.set(st.slug, st);
  }

  const assignFeedStop = (
    entry: RegistryEntry,
    feedId: string,
    stopIdOrIds: string | readonly string[],
  ) => {
    const incoming =
      typeof stopIdOrIds === 'string' ? [stopIdOrIds] : [...stopIdOrIds];
    const existingRaw = entry.feedStops[feedId];
    const existingList = !existingRaw
      ? []
      : typeof existingRaw === 'string'
        ? [existingRaw]
        : existingRaw;
    const merged = Array.from(new Set([...existingList, ...incoming]));
    if (merged.length === 1) {
      entry.feedStops[feedId] = merged[0];
    } else if (merged.length > 1) {
      entry.feedStops[feedId] = merged;
    }
    for (const sid of merged) {
      feedStopToSlug.set(`${feedId}:${sid}`, entry.slug);
    }
  };

  // A. Register all featured hubs first
  for (const stCfg of hubsConfig.stations) {
    const snap = featuredSnapshotMap.get(stCfg.slug);
    const entry: RegistryEntry = {
      slug: stCfg.slug,
      name: stCfg.name,
      location: stCfg.location,
      services: new Set(stCfg.services.map((s) => s.name)),
      modes: new Set(stCfg.services.map((s) => s.mode)),
      feedStops: {},
      isFeatured: true,
      destinationCount: snap?.destinations.length ?? stCfg.destinations.length,
      lineLinks: stCfg.lineLinks,
    };
    for (const svc of stCfg.services) {
      assignFeedStop(entry, svc.feed, svc.stopId);
    }
    entry.region = inferRegion(Object.keys(entry.feedStops), entry.slug);
    registry.set(stCfg.slug, entry);
  }
  for (const cur of [shinOsakaStation, tokyoStation]) {
    registry.set(cur.slug, {
      slug: cur.slug,
      name: cur.name,
      location: cur.location,
      region: 'international',
      services: new Set(cur.services.map((s) => s.name)),
      modes: new Set(cur.services.map((s) => s.mode)),
      feedStops: {},
      isFeatured: true,
      destinationCount: cur.destinations.length,
    });
  }

  // Reserve explicit station-only VTA rail stops so their slugs remain canonical
  const reserveFeedStop = (
    slug: string,
    name: string,
    location: string,
    feedId: string,
    stopId: string,
    mode: ModeCode,
    serviceName: string,
  ) => {
    const existing = registry.get(slug);
    if (existing) {
      existing.services.add(serviceName);
      existing.modes.add(mode);
      assignFeedStop(existing, feedId, stopId);
      return;
    }
    const created: RegistryEntry = {
      slug,
      name,
      location,
      region: inferRegion([feedId], slug),
      services: new Set([serviceName]),
      modes: new Set([mode]),
      feedStops: {},
      isFeatured: false,
      destinationCount: 0,
    };
    assignFeedStop(created, feedId, stopId);
    registry.set(slug, created);
  };

  reserveFeedStop(
    'winchester',
    'Winchester',
    'Campbell, CA · VTA Green Line',
    'vta',
    'PS_WINC',
    'LRT',
    'VTA',
  );
  reserveFeedStop(
    'old-ironsides',
    'Old Ironsides',
    'Santa Clara, CA · VTA Orange & Green Line',
    'vta',
    'PS_OLDI',
    'LRT',
    'VTA',
  );

  // B. Apply cross-agency crosswalk merges
  for (const merge of feedsConfig.crosswalkMerges ?? []) {
    let entry = registry.get(merge.slug);
    if (!entry) {
      entry = {
        slug: merge.slug,
        name: merge.name,
        location: merge.location,
        region: merge.region,
        services: new Set<string>(),
        modes: new Set<ModeCode>(),
        feedStops: {},
        isFeatured: false,
        destinationCount: 0,
      };
      registry.set(merge.slug, entry);
    } else {
      entry.location = merge.location;
      if (merge.region) {
        entry.region = merge.region;
      }
    }
    for (const [fId, rawIds] of Object.entries(merge.feedStops)) {
      const fEntry = loadedFeeds.get(fId);
      if (!fEntry) {
        continue;
      }
      const list = Array.isArray(rawIds) ? rawIds : [rawIds];
      const validIds = list.filter((sId) => fEntry.feed.canonicalMeta.has(sId));
      if (validIds.length === 0) {
        continue;
      }
      entry.services.add(fEntry.cfg.name);
      entry.modes.add(fEntry.cfg.mode);
      assignFeedStop(entry, fId, validIds);
    }
    if (!entry.region) {
      entry.region = inferRegion(
        Object.keys(entry.feedStops),
        entry.slug,
        merge.region,
      );
    }
  }

  // C. Auto-discover every remaining active rail/metro stop across feeds
  for (const cfg of feedsConfig.feeds) {
    const fEntry = loadedFeeds.get(cfg.id);
    if (!fEntry) {
      continue;
    }
    const {feed, repDates} = fEntry;
    const excluded = new Set([...(cfg.excludeRouteTypes ?? []), '3']);
    const activeSvcs = new Set<string>([
      ...repDates.weekday.services,
      ...repDates.saturday.services,
      ...repDates.sunday.services,
    ]);
    const counts = new Map<string, number>();

    for (const [tid, t] of feed.trips.entries()) {
      if (!activeSvcs.has(t.serviceId)) {
        continue;
      }
      const rm = feed.routes.get(t.routeId);
      if (rm && excluded.has(rm.routeType.trim())) {
        continue;
      }
      const rawStops = feed.tripStops.get(tid);
      if (!rawStops || rawStops.length < 2) {
        continue;
      }
      const seen = new Set<string>();
      for (const st of rawStops) {
        if (seen.has(st.canonId)) {
          continue;
        }
        seen.add(st.canonId);
        counts.set(st.canonId, (counts.get(st.canonId) ?? 0) + 1);
      }
    }

    if (!cfg.autoIndexRail) {
      continue;
    }

    // Sort active stops busiest-first so primary stations claim clean un-suffixed slugs
    const activeStops = Array.from(counts.entries()).sort(
      (a, b) => b[1] - a[1],
    );
    for (const [cid] of activeStops) {
      if (feedStopToSlug.has(`${cfg.id}:${cid}`)) {
        continue;
      }
      const meta = feed.canonicalMeta.get(cid);
      if (!meta) {
        continue;
      }
      const cleanName = cleanAutoStationName(meta.name);
      const baseSlug = slugifyStationName(cleanName);
      let finalSlug = baseSlug;
      if (registry.has(finalSlug)) {
        const cleanId = cid.toLowerCase().replace(/[^a-z0-9]+/g, '');
        finalSlug = `${baseSlug}-${cleanId || cfg.id}`;
        let n = 2;
        while (registry.has(finalSlug)) {
          finalSlug = `${baseSlug}-${cleanId || cfg.id}-${n++}`;
        }
      }

      registry.set(finalSlug, {
        slug: finalSlug,
        name: cleanName,
        location: cfg.locationHint ?? cfg.name,
        region: inferRegion([cfg.id], finalSlug, cfg.region),
        services: new Set([cfg.name]),
        modes: new Set([cfg.mode]),
        feedStops: {[cfg.id]: cid},
        isFeatured: false,
        destinationCount: 0,
      });
      feedStopToSlug.set(`${cfg.id}:${cid}`, finalSlug);
    }
  }

  // D. Build compact pattern-deduplicated FeedScheduleShards for all 13 agencies
  const feedShards = new Map<string, FeedScheduleShard>();
  const feedMeta: SiteIndex['feedMeta'] = {};

  for (const cfg of feedsConfig.feeds) {
    const fEntry = loadedFeeds.get(cfg.id);
    if (!fEntry) {
      continue;
    }

    const stopSlugById = new Map<string, string>();
    const stopNameById = new Map<string, string>();
    for (const entry of registry.values()) {
      const rawIds = entry.feedStops[cfg.id];
      if (!rawIds) {
        continue;
      }
      const ids = Array.isArray(rawIds) ? rawIds : [rawIds];
      for (const stopId of ids) {
        stopSlugById.set(stopId, entry.slug);
        stopNameById.set(stopId, entry.name);
      }
    }

    const tierByRouteId = new Map<string, RouteTierInfo>();
    for (const rt of cfg.routeTiers ?? []) {
      for (const rid of rt.routeIds) {
        tierByRouteId.set(rid, {
          slug: rt.slug,
          name: rt.name,
          tagline: rt.tagline,
        });
      }
    }

    const shard = buildScheduleShard({
      feedId: cfg.id,
      name: cfg.name,
      defaultMode: cfg.mode,
      allowTransfers: cfg.defaultAllowTransfers,
      feed: fEntry.feed,
      repDates: fEntry.repDates,
      stopSlugById,
      stopNameById,
      excludeRouteTypes: Array.from(
        new Set([...(cfg.excludeRouteTypes ?? []), '3']),
      ),
      routeTierClassifier:
        tierByRouteId.size > 0
          ? (r) => tierByRouteId.get(r.routeId) ?? null
          : undefined,
    });
    feedShards.set(cfg.id, shard);
    feedMeta[cfg.id] = {
      name: cfg.name,
      dates: shard.dates,
      stopCount: shard.stops.length,
      tripCount:
        shard.weekday.length + shard.saturday.length + shard.sunday.length,
    };
  }

  // E. Count reachable destinations quickly via pattern sequences for all non-featured stations
  const shardStopLookup = new WeakMap<FeedScheduleShard, Map<string, number>>();
  const getShardStopLookup = (sh: FeedScheduleShard): Map<string, number> => {
    let m = shardStopLookup.get(sh);
    if (!m) {
      m = new Map<string, number>();
      for (let i = 0; i < sh.stops.length; i++) {
        m.set(sh.stops[i].id, i);
      }
      shardStopLookup.set(sh, m);
    }
    return m;
  };

  for (const entry of registry.values()) {
    if (entry.isFeatured) {
      continue;
    }
    const reached = new Set<string>();
    for (const [fId, rawIds] of Object.entries(entry.feedStops)) {
      const sh = feedShards.get(fId);
      if (!sh) {
        continue;
      }
      const stopMap = getShardStopLookup(sh);
      const ids = Array.isArray(rawIds) ? rawIds : [rawIds];
      const origSet = new Set<number>();
      for (const sId of ids) {
        const idx = stopMap.get(sId);
        if (idx !== undefined) {
          origSet.add(idx);
        }
      }
      if (origSet.size === 0) {
        continue;
      }
      for (const pat of sh.patterns) {
        for (let p = 0; p < pat.length; p++) {
          if (!origSet.has(pat[p])) {
            continue;
          }
          for (let j = p + 1; j < pat.length; j++) {
            const dIdx = pat[j];
            if (!origSet.has(dIdx) && sh.stops[dIdx]) {
              reached.add(sh.stops[dIdx].slug);
            }
          }
          break;
        }
      }
    }
    entry.destinationCount = reached.size;
  }

  // E2. Auto-enrich featured GTFS hubs with all reachable destinations from schedule shards (preserving curated rows first)
  const stationImportance = new Map<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >();
  for (const r of registry.values()) {
    stationImportance.set(r.slug, {
      isFeatured: r.isFeatured,
      serviceCount: r.services.size,
    });
  }

  for (const snap of stationSnapshots) {
    if (
      snap.slug === 'broadway' ||
      snap.slug === 'tokyo' ||
      snap.slug === 'shin-osaka'
    ) {
      continue;
    }
    const regEntry = registry.get(snap.slug);
    if (!regEntry) {
      continue;
    }

    const shardEntries: Array<{
      shard: FeedScheduleShard;
      stopId: string | readonly string[];
    }> = [];
    for (const [fId, stopId] of Object.entries(regEntry.feedStops)) {
      const sh = feedShards.get(fId);
      if (sh) {
        shardEntries.push({shard: sh, stopId});
      }
    }
    if (shardEntries.length === 0) {
      continue;
    }

    const dynamicHub = evaluateStationHubFromShards({
      slug: snap.slug,
      name: snap.name,
      location: snap.location,
      shardEntries,
      stationImportance,
      transferUpgradeLimit: 12,
    });

    const seenPairs = new Set(
      snap.destinations.map(
        (d) => `${d.destSlug}::${d.operatorSlug.toLowerCase()}`,
      ),
    );
    for (const row of dynamicHub.destinations) {
      if (row.destSlug === snap.slug) {
        continue;
      }
      const key = `${row.destSlug}::${row.operatorSlug.toLowerCase()}`;
      if (seenPairs.has(key)) {
        continue;
      }
      seenPairs.add(key);
      snap.destinations.push(row);
    }
    snap.bestByTier = summarizeBestByTier(snap.destinations);
    regEntry.destinationCount = snap.destinations.length;

    const lines: StationServiceLine[] = dynamicHub.serviceLines
      ? [...dynamicHub.serviceLines]
      : [];
    const coveredOps = new Set(lines.map((l) => l.operatorSlug.toLowerCase()));
    const extraByOp = new Map<string, StationDestinationRow[]>();
    for (const row of snap.destinations) {
      const opKey = row.operatorSlug.toLowerCase();
      if (coveredOps.has(opKey)) {
        continue;
      }
      let list = extraByOp.get(opKey);
      if (!list) {
        list = [];
        extraByOp.set(opKey, list);
      }
      list.push(row);
    }
    for (const [opKey, rows] of extraByOp.entries()) {
      if (rows.length === 0) {
        continue;
      }
      const first = rows[0];
      lines.push({
        id: `${opKey}__main`,
        operatorSlug: first.operatorSlug,
        operator: first.operator,
        mode: first.mode,
        shortName: first.operator,
        color: '#0F766E',
        textColor: '#FFFFFF',
        wdTrips: rows.reduce((acc, r) => acc + r.wdCount, 0),
        branches: [
          {
            directionLabel:
              rows
                .map((r) => r.destName)
                .slice(0, 2)
                .join(' / ') || first.operator,
            destSlugs: rows.map((r) => r.destSlug),
          },
        ],
      });
    }
    snap.serviceLines = lines;
  }

  // F. Write all compact JSON shards & snapshots
  let maxFileBytes = 0;
  let totalBytes = 0;
  let fileCount = 0;
  const writeJson = (relPath: string, data: unknown, maxBytes = 150 * 1024) => {
    const full = join(outRoot, relPath);
    const jsonStr = JSON.stringify(data);
    const size = Buffer.byteLength(jsonStr, 'utf-8');
    if (size > maxBytes) {
      throw new Error(
        `Shard ${relPath} exceeds ${(maxBytes / 1024).toFixed(0)} KB cap (${size} bytes)`,
      );
    }
    writeFileSync(full, jsonStr);
    fileCount++;
    totalBytes += size;
    if (size > maxFileBytes) {
      maxFileBytes = size;
    }
  };

  for (const st of stationSnapshots) {
    writeJson(`stations/${st.slug}.json`, st, 300 * 1024);
  }
  for (const [key, trip] of tripSnapshots.entries()) {
    writeJson(`trips/${key}.json`, trip);
  }
  for (const line of lineSnapshots) {
    writeJson(`lines/${line.agency}__${line.lineId}.json`, line);
  }
  for (const [fId, shard] of feedShards.entries()) {
    writeJson(`feeds/${fId}.schedule.json`, shard, 2000 * 1024);
  }

  const sjDiridon = stationSnapshots.find((s) => s.slug === 'san-jose-diridon');
  const millbrae = stationSnapshots.find((s) => s.slug === 'millbrae');
  writeJson(
    'studio.json',
    {
      generatedAt: new Date().toISOString(),
      specVersion: '0.1',
      presets: {
        millbrae,
        sanJoseDiridon: sjDiridon,
        shinOsaka: shinOsakaStation,
        caltrainMainline: lineSnapshots[0] ?? null,
      },
    },
    250 * 1024,
  );

  const sortedRegistry = Array.from(registry.values()).sort((a, b) => {
    if (a.isFeatured !== b.isFeatured) {
      return a.isFeatured ? -1 : 1;
    }
    const rankRegion = (r?: RegionId) =>
      r === 'nyc' || r === 'chicago' || r === 'bay-area'
        ? 0
        : r === 'international'
          ? 1
          : 2;
    const rr = rankRegion(a.region) - rankRegion(b.region);
    if (rr !== 0) {
      return rr;
    }
    return a.name.localeCompare(b.name);
  });

  const inferTripRegion = (t: TripSnapshot): RegionId => {
    if (
      t.originSlug === 'tokyo' ||
      t.originSlug === 'shin-osaka' ||
      t.destSlug === 'tokyo' ||
      t.destSlug === 'shin-osaka'
    ) {
      return 'international';
    }
    if (
      t.operators.some((o) =>
        /NYC Subway|LIRR|Metro-North|NJ Transit|PATH/i.test(o),
      )
    ) {
      return 'nyc';
    }
    if (t.operators.some((o) => /CTA|Metra/i.test(o))) {
      return 'chicago';
    }
    if (t.operators.some((o) => /BART|Caltrain|VTA|Muni|SMART|ACE/i.test(o))) {
      return 'bay-area';
    }
    const oReg = registry.get(t.originSlug)?.region;
    const dReg = registry.get(t.destSlug)?.region;
    if (oReg && oReg === dReg && oReg !== 'national') {
      return oReg;
    }
    return 'national';
  };

  const index: SiteIndex = {
    generatedAt: new Date().toISOString(),
    specVersion: '0.1',
    feedMeta,
    stations: sortedRegistry.map((r) => ({
      slug: r.slug,
      name: r.name,
      location: r.location,
      region: r.region ?? inferRegion(Object.keys(r.feedStops), r.slug),
      services: Array.from(r.services),
      modes: Array.from(r.modes),
      destinationCount: r.destinationCount,
      feeds:
        Object.keys(r.feedStops).length > 0
          ? Object.keys(r.feedStops)
          : ['curated'],
      ...(Object.keys(r.feedStops).length > 0 ? {feedStops: r.feedStops} : {}),
      isFeatured: r.isFeatured,
    })),
    featuredTrips: Array.from(tripSnapshots.entries()).map(([key, t]) => ({
      tripSlug: key.replace('__', '/'),
      originSlug: t.originSlug,
      originName: t.originName,
      destSlug: t.destSlug,
      destName: t.destName,
      distanceKm: t.distanceKm,
      tier: t.tier,
      region: inferTripRegion(t),
      wdGrade: t.combined.summary.weekdayGrade,
      weGrade: t.combined.summary.weekendGrade,
      operators: t.operators,
      hasTiers: t.tiers.length > 0,
    })),
    lines: lineSnapshots.map((l) => ({
      agency: l.agency,
      lineId: l.lineId,
      name: l.name,
      stationCount: l.stations.length,
    })),
  };
  writeJson('index.json', index, 900 * 1024);

  console.log(
    `Compiled ${fileCount} JSON files (${index.stations.length} stations, ${feedShards.size} schedule shards) into ${basename(outRoot)}/ (${(totalBytes / 1024).toFixed(1)} KB total, max ${(maxFileBytes / 1024).toFixed(1)} KB) in ${((Date.now() - tStart) / 1000).toFixed(2)}s`,
  );
  console.log(
    `Tokyo->Shin-Osaka tiers: Combined=${tokyoToShinOsaka.combined.summary.weekdayGrade} (${tokyoToShinOsaka.combined.summary.weekdayHEff}m) | ` +
      tokyoToShinOsaka.tiers
        .map(
          (t) =>
            `${t.name}=${t.summary.weekdayGrade}(${t.summary.weekdayHEff}m)`,
        )
        .join(', '),
  );
}

main();
