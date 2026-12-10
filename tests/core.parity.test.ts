import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {GtfsFeed, makePiecewiseDepartures} from '../src/core/gtfs-parser.js';
import {
  computeHEff,
  computeWeekdayPeriods,
  computeWindowHEff,
} from '../src/core/headway.js';
import {
  buildOdSummary,
  evaluateMultiTierPair,
  filterAndScoreItineraries,
} from '../src/core/pareto.js';
import {
  formatDisplayGrade,
  gradeForHEff,
  normGrade,
  tierForDistance,
} from '../src/core/tiers.js';
import {hubTransferPenaltyMin} from '../src/design-system/service-lines.js';
import {
  buildScheduleShard,
  evaluatePairFromShard,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import type {
  DisplayGrade,
  DistanceTier,
  FeedScheduleShard,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const FIXTURES_DIR = join(REPO_ROOT, 'tests', 'fixtures');
const LIVE_FEEDS_DIR = process.env.WAITGRADE_FEEDS_DIR ?? '';
const GOLDEN_RESULTS_PATH = process.env.WAITGRADE_GOLDEN_JSON ?? '';
const DATA_V1_ROOT = join(REPO_ROOT, 'public', 'data', 'v1');

interface FrozenCorridorFeedRef {
  feedId: string;
  origStopId: string | string[];
  destStopId: string | string[];
}

interface FrozenGtfsCorridor {
  originSlug: string;
  destSlug: string;
  originCode: string;
  destCode: string;
  originName: string;
  destName: string;
  feeds: FrozenCorridorFeedRef[];
  distanceKm: number;
  tier: DistanceTier;
  operators: string[];
  combined: {
    weekdayCount: number;
    weekdayGrade: DisplayGrade;
    weekdayHEff: number | null;
    saturdayCount: number;
    sundayCount: number;
    weekendGrade: DisplayGrade;
    weekendHEff: number | null;
    directWeekdayGrade: DisplayGrade;
    directWeekdayHEff: number | null;
    is247Weekday: boolean;
    is247Weekend: boolean;
  };
}

interface FrozenCuratedCorridor {
  originSlug: string;
  destSlug: string;
  distanceKm: number;
  tier: DistanceTier;
  weekdayGrade: DisplayGrade;
  weekdayHEff: number | null;
  weekendGrade: DisplayGrade;
  weekendHEff: number | null;
  condenseDaily: boolean;
  tiers: Array<{
    slug: string;
    name: string;
    weekdayGrade: DisplayGrade;
    weekdayHEff: number | null;
  }>;
}

interface FrozenGoldenBundle {
  specVersion: string;
  gtfsCorridors: FrozenGtfsCorridor[];
  curatedCorridors: FrozenCuratedCorridor[];
}

describe('WaitGrade core specification & synthetic unit tests', () => {
  it('passes all 5 Python reference synthetic tests', () => {
    // 1. Uniform 15m from 06:00 to 00:00
    const deps1 = [0];
    for (let m = 360; m < 1440; m += 15) {
      deps1.push(m);
    }
    const r1 = computeHEff(deps1, 0, 'Urban');
    expect(r1.hEff).toBeCloseTo(15.0, 3);
    expect(r1.grade).toBe('D');

    // 2. Uniform 15m from 06:00 to 20:00 (14h span)
    const deps2: number[] = [];
    for (let m = 360; m <= 1200; m += 15) {
      deps2.push(m);
    }
    const r2 = computeHEff(deps2, 0, 'Urban');
    expect(r2.hEff).toBeCloseTo(65.0, 3);
    expect(r2.grade).toBe('F');

    // 3. 24/7 5m daytime + 20m owl
    const deps3: number[] = [];
    for (let m = 360; m < 1440; m += 5) {
      deps3.push(m);
    }
    for (let m = 0; m < 360; m += 20) {
      deps3.push(m);
    }
    const r3 = computeHEff(deps3, 0, 'Urban');
    expect(r3.hEff).toBeCloseTo(5.0, 3);
    expect(r3.is247).toBe(true);
    expect(r3.displayGrade).toBe('B★');

    // 4. Caltrain-like 15m for 6h + 30m for 12h
    const deps4 = [0];
    for (let m = 360; m < 720; m += 15) {
      deps4.push(m);
    }
    for (let m = 720; m < 1440; m += 30) {
      deps4.push(m);
    }
    const r4 = computeHEff(deps4, 0, 'Regional');
    expect(r4.hEff).toBeCloseTo(25.0, 3);
    expect(r4.grade).toBe('D');

    // 5. n=0 and n=1 edge cases
    const r5a = computeHEff([], 20, 'Urban');
    expect(r5a.hEff).toBeNull();
    expect(r5a.grade).toBe('F');
    expect(r5a.displayGrade).toBe('—');

    const r5b = computeHEff([480], 20, 'Urban');
    expect(r5b.hEff).toBeCloseTo(1060.0, 3);
    expect(r5b.grade).toBe('F');
  });

  it('matches /about 70-train clockface vs. bunched proof and 1-hour intuition', () => {
    const even70 = Array.from({length: 70}, (_, i) => 360 + 15 * i);
    const clust70 = [
      ...Array.from({length: 30}, (_, i) => 360 + 6 * i),
      ...Array.from({length: 6}, (_, i) => 600 + 60 * i),
      ...Array.from({length: 30}, (_, i) => 960 + 6 * i),
      ...Array.from({length: 4}, (_, i) => 1200 + 60 * i),
    ];

    const resEven = computeHEff(even70, 30, 'Regional');
    const resClust = computeHEff(clust70, 30, 'Regional');
    expect(resEven.wMin).toBe(1050);
    expect(resEven.sumSqMin2).toBe(15750);
    expect(resEven.hEff).toBeCloseTo(15.0, 3);
    expect(resEven.grade).toBe('B');

    expect(resClust.sumSqMin2).toBe(44100);
    expect(resClust.hEff).toBeCloseTo(42.0, 3);
    expect(resClust.grade).toBe('F');
  });

  it('enforces Pareto overtake filter, 1-transfer duration cap, and distance cutoffs', () => {
    expect(tierForDistance(19.9)).toBe('Urban');
    expect(tierForDistance(20.0)).toBe('Regional');
    expect(tierForDistance(99.9)).toBe('Regional');
    expect(tierForDistance(100.0)).toBe('Inter-City');
    expect(tierForDistance(550.0)).toBe('Inter-City');
    expect(tierForDistance(550.1)).toBe('Long-Distance');

    expect(gradeForHEff(4.0, 'Urban')).toBe('A');
    expect(gradeForHEff(4.1, 'Urban')).toBe('B');
    expect(formatDisplayGrade('B', true, 100)).toBe('B★');
    expect(formatDisplayGrade('F', false, 0)).toBe('—');
    expect(normGrade('NONE')).toBe('—');

    // Slow train overtaken by later departure arriving earlier is dropped
    const {metrics} = filterAndScoreItineraries(
      [
        {depMin: 400, arrMin: 460, isDirect: true, tripId: 'slow_overtaken'},
        {depMin: 410, arrMin: 455, isDirect: true, tripId: 'fast_express'},
        // Transfer exceeding max(1.25 * 45, 45 + 10) = 56.25m is dropped
        {depMin: 480, arrMin: 550, isDirect: false, tripId: 'slow_xfer'},
      ],
      'Regional',
    );
    expect(metrics.countRaw).toBe(1);
    expect(metrics.directKept).toBe(1);
    expect(metrics.overtakenDropped).toBe(1);
    expect(metrics.durCapDropped).toBe(1);
  });

  it('grades multi-tier combined pool independently of distinct fare tiers', () => {
    const expressDeps = makePiecewiseDepartures([6, 0], [21, 0], [[1440, 10]]);
    const localDeps = makePiecewiseDepartures([6, 5], [21, 5], [[1440, 40]]);
    const cands = [
      ...expressDeps.map((d, i) => ({
        depMin: d,
        arrMin: d + 150,
        isDirect: true,
        tripId: `e${i}`,
        serviceTier: 'express',
      })),
      ...localDeps.map((d, i) => ({
        depMin: d,
        arrMin: d + 230,
        isDirect: true,
        tripId: `l${i}`,
        serviceTier: 'local',
      })),
    ];
    const res = evaluateMultiTierPair({
      tier: 'Inter-City',
      wdCandidates: cands,
      satCandidates: cands,
      sunCandidates: cands,
      tierDefs: [
        {slug: 'express', name: 'Express', tagline: 'Surcharge'},
        {slug: 'local', name: 'Local', tagline: 'Budget'},
      ],
    });
    expect(res.combined.summary.weekdayGrade).toBe('A');
    expect(res.tiers[0].summary.weekdayGrade).toBe('A');
    // Budget local tier stays visible as C instead of being erased by overtaking expresses
    expect(res.tiers[1].summary.weekdayGrade).toBe('C');
    expect(res.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(0);
    expect(res.combined.weekdayPeriods?.midday.count).toBeGreaterThan(0);
    expect(res.combined.weekdayPeriods?.pmPeak.count).toBeGreaterThan(0);
  });

  it('computes hub-size transfer penalties, weekday period breakdowns, and generalized arrival dominance', () => {
    expect(hubTransferPenaltyMin(1)).toBe(4);
    expect(hubTransferPenaltyMin(2)).toBe(4);
    expect(hubTransferPenaltyMin(3)).toBe(5);
    expect(hubTransferPenaltyMin(4)).toBe(5);
    expect(hubTransferPenaltyMin(5)).toBe(7);
    expect(hubTransferPenaltyMin(7)).toBe(7);
    expect(hubTransferPenaltyMin(8)).toBe(9);

    for (const phase of [0, 3, 7]) {
      const deps247 = Array.from({length: 144}, (_, k) => k * 10 + phase);
      const periods = computeWeekdayPeriods(deps247, 'Urban');
      expect(periods.amPeak).toEqual({hEff: 10.0, grade: 'C', count: 12});
      expect(periods.midday).toEqual({hEff: 10.0, grade: 'C', count: 30});
      expect(periods.pmPeak).toEqual({hEff: 10.0, grade: 'C', count: 12});
    }
    const deps4m = Array.from({length: 360}, (_, k) => k * 4 + 1);
    const periods4m = computeWeekdayPeriods(deps4m, 'Urban');
    expect(periods4m.amPeak.grade).toBe('A');
    expect(periods4m.midday.grade).toBe('A');
    expect(periods4m.pmPeak.grade).toBe('A');

    expect(computeWindowHEff([30, 60], 600, 900, 'Urban')).toEqual({
      hEff: null,
      grade: '—',
      count: 0,
    });

    // Exact effArr tie prefers direct ride over transfer
    const tie = filterAndScoreItineraries(
      [
        {depMin: 600, arrMin: 620, isDirect: true, tripId: 'dir'},
        {
          depMin: 600,
          arrMin: 615,
          isDirect: false,
          tripId: 'xfer_tie',
          transferPenaltyMin: 5,
        },
      ],
      'Urban',
    );
    expect(tie.metrics.directKept).toBe(1);
    expect(tie.metrics.transferKept).toBe(0);
    expect(tie.metrics.minDurMin).toBe(20);

    // Strictly lower effArr beats direct while reporting physical clock duration
    const beat = filterAndScoreItineraries(
      [
        {depMin: 600, arrMin: 625, isDirect: true, tripId: 'dir_slow'},
        {
          depMin: 600,
          arrMin: 616,
          isDirect: false,
          tripId: 'xfer_fast',
          transferPenaltyMin: 5,
        },
      ],
      'Urban',
    );
    expect(beat.metrics.directKept).toBe(0);
    expect(beat.metrics.transferKept).toBe(1);
    expect(beat.metrics.minDurMin).toBe(16);
    expect(beat.metrics.medianDurMin).toBe(16);
    expect(beat.metrics.tFastMin).toBe(16);
  });

  it('parses offline mini_gtfs.zip fixture with parent stations, transfers, >=24:00 trips, and bus exclusion', () => {
    const zipBytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'mini_gtfs.zip')),
    );
    const feed = new GtfsFeed('Mini Fixture', zipBytes, {railOnly: true});
    // Excluded R_BUS trip must not be loaded
    expect(feed.trips.has('BUS_1')).toBe(false);
    // Child ALPHA_N maps to parent ALPHA
    expect(feed.stopToCanon.get('ALPHA_N')).toBe('ALPHA');

    const rep = feed.pickRepresentativeDates('2026-12-09');
    expect(rep.weekday.date).toBe('2026-12-09');
    expect(rep.weekday.tripCount).toBeGreaterThan(50);

    // Direct + Pareto overtake (EXP_FAST 08:05->08:15 overtakes WD local 08:00->08:18)
    const directRes = feed.summarizeOd('ALPHA', 'GAMMA_NB', rep, {
      allowTransfers: false,
    });
    expect(
      directRes.weekday.directOnly.overtakenDropped,
    ).toBeGreaterThanOrEqual(1);
    expect(directRes.weekday.directOnly.countRaw).toBeGreaterThanOrEqual(50);
    expect(directRes.summary.weekdayGrade).toBe('F');

    // Shard build + 1-transfer ALPHA -> BETA_A/BETA_B -> DELTA
    const shard = buildScheduleShard({
      feedId: 'mini',
      name: 'Mini Fixture',
      defaultMode: 'RAIL',
      allowTransfers: true,
      feed,
      repDates: rep,
      stopSlugById: new Map([
        ['ALPHA', 'alpha'],
        ['BETA_A', 'beta-a'],
        ['BETA_B', 'beta-b'],
        ['GAMMA_NB', 'gamma-nb'],
        ['GAMMA_SB', 'gamma-sb'],
        ['DELTA', 'delta'],
      ]),
    });
    const pair = assertDefined(
      evaluatePairFromShard(shard, 'ALPHA', 'GAMMA_NB'),
      'ALPHA -> GAMMA_NB',
    );
    expect(pair.weekday.evalDirectOnly.countRaw).toBe(
      directRes.weekday.directOnly.countRaw,
    );
  });

  it('matches frozen Caltrain fixture shard & 20 golden O-D corridor specifications offline', () => {
    const golden = JSON.parse(
      readFileSync(join(FIXTURES_DIR, 'golden_corridors.json'), 'utf-8'),
    ) as FrozenGoldenBundle;
    expect(golden.gtfsCorridors.length).toBe(20);
    expect(golden.curatedCorridors.length).toBe(2);

    const caltrainShard = JSON.parse(
      readFileSync(join(FIXTURES_DIR, 'caltrain.schedule.json'), 'utf-8'),
    ) as FeedScheduleShard;

    for (const ref of golden.gtfsCorridors.filter((c) =>
      c.feeds.every((f) => f.feedId === 'caltrain'),
    )) {
      const trip = assertDefined(
        evaluateTripAcrossShards({
          originCode: ref.originCode,
          originSlug: ref.originSlug,
          originName: ref.originName,
          destCode: ref.destCode,
          destSlug: ref.destSlug,
          destName: ref.destName,
          shardEntries: ref.feeds.map((f) => ({
            shard: caltrainShard,
            origStopId: f.origStopId,
            destStopId: f.destStopId,
          })),
        }),
        `${ref.originSlug} -> ${ref.destSlug}`,
      );
      expect(trip.tier).toBe(ref.tier);
      expect(Math.abs(trip.distanceKm - ref.distanceKm)).toBeLessThanOrEqual(
        0.1,
      );
      expect(trip.combined.summary.weekdayGrade).toBe(
        ref.combined.weekdayGrade,
      );
      expect(trip.combined.summary.weekendGrade).toBe(
        ref.combined.weekendGrade,
      );
      if (ref.combined.weekdayHEff !== null) {
        expect(
          Math.abs(
            (trip.combined.summary.weekdayHEff ?? 0) - ref.combined.weekdayHEff,
          ),
        ).toBeLessThanOrEqual(0.1);
      } else {
        expect(trip.combined.summary.weekdayHEff).toBeNull();
      }
    }

    // When compiled shards exist locally, check all 20 frozen corridors within <= 0.1 min
    if (existsSync(join(DATA_V1_ROOT, 'feeds', 'mta-subway.schedule.json'))) {
      const shardCache = new Map<string, FeedScheduleShard>();
      const getShard = (feedId: string) => {
        let s = shardCache.get(feedId);
        if (!s) {
          s = JSON.parse(
            readFileSync(
              join(DATA_V1_ROOT, 'feeds', `${feedId}.schedule.json`),
              'utf-8',
            ),
          ) as FeedScheduleShard;
          shardCache.set(feedId, s);
        }
        return s;
      };
      for (const ref of golden.gtfsCorridors) {
        const trip = assertDefined(
          evaluateTripAcrossShards({
            originCode: ref.originCode,
            originSlug: ref.originSlug,
            originName: ref.originName,
            destCode: ref.destCode,
            destSlug: ref.destSlug,
            destName: ref.destName,
            shardEntries: ref.feeds.map((f) => ({
              shard: getShard(f.feedId),
              origStopId: f.origStopId,
              destStopId: f.destStopId,
            })),
          }),
          `frozen ${ref.originSlug} -> ${ref.destSlug}`,
        );
        expect(trip.tier).toBe(ref.tier);
        expect(Math.abs(trip.distanceKm - ref.distanceKm)).toBeLessThanOrEqual(
          0.1,
        );
        expect(trip.combined.summary.weekdayGrade).toBe(
          ref.combined.weekdayGrade,
        );
        expect(trip.combined.summary.weekendGrade).toBe(
          ref.combined.weekendGrade,
        );
        if (ref.combined.weekdayHEff !== null) {
          expect(
            Math.abs(
              (trip.combined.summary.weekdayHEff ?? 0) -
                ref.combined.weekdayHEff,
            ),
          ).toBeLessThanOrEqual(0.1);
        } else {
          expect(trip.combined.summary.weekdayHEff).toBeNull();
        }
        if (ref.combined.weekendHEff !== null) {
          expect(
            Math.abs(
              (trip.combined.summary.weekendHEff ?? 0) -
                ref.combined.weekendHEff,
            ),
          ).toBeLessThanOrEqual(0.1);
        } else {
          expect(trip.combined.summary.weekendHEff).toBeNull();
        }
      }
    }
  });
});

interface GoldenOdRow {
  feed: string;
  origin_id: string;
  destination_id: string;
  distance_km: number;
  tier: string;
  weekday: {
    with_transfers: {
      h_eff: number;
      grade: string;
      is_24_7: boolean;
      count_raw: number;
    };
  };
  saturday: {
    with_transfers: {
      h_eff: number;
      grade: string;
      is_24_7: boolean;
      count_raw: number;
    };
  };
  sunday: {
    with_transfers: {
      h_eff: number;
      grade: string;
      is_24_7: boolean;
      count_raw: number;
    };
  };
  summary: {
    weekday_grade: string;
    weekday_h_eff: number;
    weekend_grade: string;
    weekend_h_eff: number;
    direct_weekday_grade: string;
    direct_weekday_h_eff: number;
  };
}

const hasLiveFeeds =
  Boolean(LIVE_FEEDS_DIR) &&
  Boolean(GOLDEN_RESULTS_PATH) &&
  existsSync(join(LIVE_FEEDS_DIR, 'bart.zip')) &&
  existsSync(join(LIVE_FEEDS_DIR, 'caltrain.zip')) &&
  existsSync(join(LIVE_FEEDS_DIR, 'amtrak.zip')) &&
  existsSync(GOLDEN_RESULTS_PATH);

function parsePythonJson(path: string) {
  return JSON.parse(
    readFileSync(path, 'utf-8').replace(/:\s*-?Infinity\b/g, ': null'),
  );
}

function assertDefined<T>(val: T | null | undefined, label = 'value'): T {
  if (val === null || val === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return val;
}

describe.skipIf(!hasLiveFeeds)(
  'Live Dec 2026 GTFS Golden Parity vs. Python Reference',
  () => {
    const golden = hasLiveFeeds
      ? (parsePythonJson(GOLDEN_RESULTS_PATH) as {
          od_results: GoldenOdRow[];
          caltrain_strip: Array<{
            station_id: string;
            weekday_grade: string;
            weekday_h_eff: number | null;
            weekend_grade: string;
            weekend_h_eff: number | null;
            exclude_from_floor: boolean;
          }>;
        })
      : null;

    const loadFeed = (filename: string, name: string) =>
      new GtfsFeed(
        name,
        new Uint8Array(readFileSync(join(LIVE_FEEDS_DIR, filename))),
        {railOnly: true},
      );

    const bart = hasLiveFeeds ? loadFeed('bart.zip', 'BART') : null;
    const caltrain = hasLiveFeeds ? loadFeed('caltrain.zip', 'Caltrain') : null;
    const amtrak = hasLiveFeeds ? loadFeed('amtrak.zip', 'Amtrak') : null;

    const bartDates = bart?.pickRepresentativeDates('2026-12-09');
    const ctDates = caltrain?.pickRepresentativeDates('2026-12-09');
    const amtDates = amtrak?.pickRepresentativeDates('2026-12-09');

    it('matches all 20 O-D corridors in gtfs_results.json within <= 0.1 min', () => {
      expect(golden).not.toBeNull();
      const goldenData = assertDefined(golden, 'golden');
      const feedMap = {
        BART: [
          assertDefined(bart, 'bart'),
          assertDefined(bartDates, 'bartDates'),
        ],
        Caltrain: [
          assertDefined(caltrain, 'caltrain'),
          assertDefined(ctDates, 'ctDates'),
        ],
        Amtrak: [
          assertDefined(amtrak, 'amtrak'),
          assertDefined(amtDates, 'amtDates'),
        ],
      } as const;

      for (const ref of goldenData.od_results) {
        const [feed, rep] = feedMap[ref.feed as keyof typeof feedMap];
        const ts = feed.summarizeOd(ref.origin_id, ref.destination_id, rep, {
          allowTransfers: true,
        });

        expect(ts.tier).toBe(ref.tier);
        expect(Math.abs(ts.distanceKm - ref.distance_km)).toBeLessThanOrEqual(
          0.05,
        );

        const refWd = ref.weekday.with_transfers;
        const tsWd = ts.weekday.withTransfers;
        expect(tsWd.countRaw).toBe(refWd.count_raw);
        expect(tsWd.grade).toBe(refWd.grade);
        expect(tsWd.is247).toBe(refWd.is_24_7);
        if (refWd.count_raw > 0 && refWd.h_eff !== null) {
          expect(Math.abs((tsWd.hEff ?? 0) - refWd.h_eff)).toBeLessThanOrEqual(
            0.1,
          );
        } else {
          expect(tsWd.hEff).toBeNull();
        }

        if (ref.summary.weekend_h_eff !== null) {
          expect(ts.summary.weekendGrade).toBe(ref.summary.weekend_grade);
          expect(
            Math.abs((ts.summary.weekendHEff ?? 0) - ref.summary.weekend_h_eff),
          ).toBeLessThanOrEqual(0.1);
        } else {
          expect(ts.summary.weekendGrade).toBe('—');
          expect(ts.summary.weekendHEff).toBeNull();
        }

        if (ref.summary.direct_weekday_h_eff !== null) {
          expect(ts.summary.directWeekdayGrade).toBe(
            ref.summary.direct_weekday_grade,
          );
        } else {
          expect(ts.summary.directWeekdayGrade).toBe('—');
        }
      }
    });

    it('matches Millbrae BART + Caltrain multi-service corridors and Broadway zero-WD state', () => {
      const bartFeed = assertDefined(bart, 'bart');
      const bartRep = assertDefined(bartDates, 'bartDates');
      const caltrainFeed = assertDefined(caltrain, 'caltrain');
      const ctRep = assertDefined(ctDates, 'ctDates');

      const mlbrSfia = bartFeed.summarizeOd('MLBR', 'SFIA', bartRep, {
        allowTransfers: true,
      });
      expect(mlbrSfia.tier).toBe('Urban');
      expect(mlbrSfia.summary.weekdayGrade).toBe('F');
      expect(mlbrSfia.summary.weekendGrade).toBe('F');

      const mlbrEmbr = bartFeed.summarizeOd('MLBR', 'EMBR', bartRep, {
        allowTransfers: true,
      });
      expect(mlbrEmbr.tier).toBe('Regional');
      expect(mlbrEmbr.summary.weekdayGrade).toBe('C');
      expect(mlbrEmbr.summary.weekendGrade).toBe('D');

      const mlbrBroadway = caltrainFeed.summarizeOd(
        'place_MLBR',
        'broadway',
        ctRep,
        {allowTransfers: false},
      );
      expect(mlbrBroadway.weekday.withTransfers.countRaw).toBe(0);
      expect(mlbrBroadway.summary.weekdayGrade).toBe('—');
      expect(mlbrBroadway.summary.weekdayHEff).toBeNull();
      expect(mlbrBroadway.summary.weekendGrade).toBe('F');
      expect(
        Math.abs((mlbrBroadway.summary.weekendHEff ?? 0) - 38.0),
      ).toBeLessThanOrEqual(0.1);
    });

    it('matches the full Caltrain Strip Map from San Francisco to Gilroy', () => {
      const goldenData = assertDefined(golden, 'golden');
      const tsStrip = assertDefined(caltrain, 'caltrain').evaluateLineStrip({
        repDates: assertDefined(ctDates, 'ctDates'),
        tier: 'Regional',
        tFastMin: 37.0,
        excludedStopIds: new Set(['777402', '777403']),
        mainlineAnchorId: 'sj_diridon',
      });

      expect(tsStrip.stations.length).toBe(goldenData.caltrain_strip.length);
      for (let i = 0; i < tsStrip.stations.length; i++) {
        const a = tsStrip.stations[i];
        const b = goldenData.caltrain_strip[i];
        expect(a.stationId).toBe(b.station_id);
        expect(a.excludeFromFloor).toBe(b.exclude_from_floor);
        if (
          b.weekday_h_eff === null ||
          a.days.weekday.nbCount + a.days.weekday.sbCount === 0
        ) {
          expect(a.weekdayGrade).toBe('—');
        } else {
          expect(a.weekdayGrade).toBe(b.weekday_grade);
          expect(
            Math.abs((a.weekdayHEff ?? 0) - b.weekday_h_eff),
          ).toBeLessThanOrEqual(0.1);
        }
        if (b.weekend_h_eff === null) {
          expect(a.weekendGrade).toBe('—');
        } else {
          expect(a.weekendGrade).toBe(b.weekend_grade);
          expect(
            Math.abs((a.weekendHEff ?? 0) - b.weekend_h_eff),
          ).toBeLessThanOrEqual(0.1);
        }
      }
    });
  },
);

describe.skipIf(!existsSync(join(DATA_V1_ROOT, 'index.json')))(
  'Compiled public/data/v1 snapshot integrity & multi-tier verification',
  () => {
    it('resolves every index entry to a valid snapshot on disk', () => {
      const indexPath = join(DATA_V1_ROOT, 'index.json');
      expect(existsSync(indexPath)).toBe(true);
      const index = JSON.parse(readFileSync(indexPath, 'utf-8')) as SiteIndex;

      expect(index.specVersion).toBe('0.3');
      expect(index.stations.length).toBeGreaterThanOrEqual(600);
      expect(index.featuredTrips.length).toBeGreaterThanOrEqual(40);
      expect(
        index.featuredTrips.some((ft) => typeof ft.fastestDurMin === 'number'),
      ).toBe(true);

      for (const s of index.stations) {
        expect(s.code).toMatch(/^[A-Z]{2}[A-Z0-9]{3}-[A-Z0-9]+$/);
        expect(s.citySlug.length).toBeGreaterThan(0);
        expect(typeof s.weekdayTrips).toBe('number');
        if (s.isFeatured) {
          expect(
            existsSync(join(DATA_V1_ROOT, 'stations', `${s.slug}.json`)),
          ).toBe(true);
        } else {
          expect(s.feeds?.length ?? 0).toBeGreaterThan(0);
          for (const feedId of s.feeds ?? []) {
            expect(
              existsSync(
                join(DATA_V1_ROOT, 'feeds', `${feedId}.schedule.json`),
              ),
            ).toBe(true);
          }
        }
      }
      for (const t of index.featuredTrips) {
        const file = `${t.originSlug}__${t.destSlug}.json`;
        expect(existsSync(join(DATA_V1_ROOT, 'trips', file))).toBe(true);
      }
    });

    it('unites BART & Caltrain on /station/ussfo-mlbr and separates tiers on Shinkansen & NEC', () => {
      const millbrae = JSON.parse(
        readFileSync(
          join(DATA_V1_ROOT, 'stations', 'ussfo-mlbr.json'),
          'utf-8',
        ),
      ) as StationHubSnapshot;
      expect(millbrae.code).toBe('USSFO-MLBR');
      expect(millbrae.citySlug).toBe('millbrae-ca');
      expect(millbrae.services.map((s) => s.slug)).toEqual([
        'bart',
        'caltrain',
      ]);
      expect(
        millbrae.destinations.some(
          (d) => d.operator === 'BART' && d.destSlug === 'ussfo-embr',
        ),
      ).toBe(true);
      expect(
        millbrae.destinations.some(
          (d) => d.operator === 'Caltrain' && d.destSlug === 'ussjc-pao',
        ),
      ).toBe(true);

      const broadwayRow = millbrae.destinations.find(
        (d) => d.destSlug === 'ussfo-bway',
      );
      expect(broadwayRow?.wdGrade).toBe('—');
      expect(broadwayRow?.weGrade).toBe('F');

      const tokyoTrip = JSON.parse(
        readFileSync(
          join(DATA_V1_ROOT, 'trips', 'jptyo-tyo__jposa-sos.json'),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(tokyoTrip.combined.name).toBe('Best route');
      expect(tokyoTrip.combined.summary.weekdayGrade).toBe('A');
      expect(tokyoTrip.combined.summary.condenseDaily).toBe(true);
      expect(
        tokyoTrip.tiers.map((t) => [t.slug, t.summary.weekdayGrade]),
      ).toEqual([
        ['nozomi', 'A'],
        ['hikari', 'B'],
        ['kodama', 'C'],
      ]);

      const kyotoTokyoTrip = JSON.parse(
        readFileSync(
          join(DATA_V1_ROOT, 'trips', 'jpkyo-kyo__jptyo-tyo.json'),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(kyotoTokyoTrip.combined.name).toBe('Best route');
      expect(kyotoTokyoTrip.combined.summary.weekdayGrade).toBe('A');
      expect(
        kyotoTokyoTrip.tiers.map((t) => [t.slug, t.summary.weekdayGrade]),
      ).toEqual([
        ['nozomi', 'A'],
        ['hikari', 'B'],
        ['kodama', 'C'],
      ]);

      const nypPhl = JSON.parse(
        readFileSync(
          join(DATA_V1_ROOT, 'trips', 'usnyc-nyp__usphl-phl.json'),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(nypPhl.combined.name).toBe('Best route');
      expect(nypPhl.combined.summary.weekdayGrade).toBe('C');
      expect(nypPhl.combined.summary.weekendGrade).toBe('D');
      expect(nypPhl.tiers.some((t) => t.slug === 'acela')).toBe(true);
      expect(nypPhl.tiers.some((t) => t.slug === 'northeast-regional')).toBe(
        true,
      );
    });
  },
);

describe('Wave 1 core parity & grading math', () => {
  it('requires both Saturday and Sunday to be 24/7 before awarding weekend ★', () => {
    const satDeps = Array.from({length: 12}, (_, k) => k * 30);
    for (let m = 370; m < 1440; m += 10) {
      satDeps.push(m);
    }
    const sunDeps: number[] = [];
    for (let m = 360; m <= 1435; m += 7) {
      sunDeps.push(m);
    }
    const wd = computeHEff(satDeps, 20, 'Regional');
    const sat = computeHEff(satDeps, 20, 'Regional');
    const sun = computeHEff(sunDeps, 20, 'Regional');
    expect(sat.is247).toBe(true);
    expect(sat.displayGrade.includes('★')).toBe(true);
    expect(sun.is247).toBe(false);

    const wdEval = {
      ...wd,
      minDurMin: 20,
      medianDurMin: 20,
      directKept: satDeps.length,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
    };
    const satEval = {
      ...sat,
      minDurMin: 20,
      medianDurMin: 20,
      directKept: satDeps.length,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
    };
    const sunEval = {
      ...sun,
      minDurMin: 20,
      medianDurMin: 20,
      directKept: sunDeps.length,
      transferKept: 0,
      overtakenDropped: 0,
      durCapDropped: 0,
    };
    const summary = buildOdSummary(wdEval, satEval, sunEval);
    expect(summary.is247Weekend).toBe(false);
    expect(summary.weekendGrade.includes('★')).toBe(false);

    const both247 = buildOdSummary(wdEval, satEval, satEval);
    expect(both247.is247Weekend).toBe(true);
    expect(both247.weekendGrade.includes('★')).toBe(true);
  });

  it('handles repeating fractional departures safely across computeHEff epsilon bounds', () => {
    const depsRep = [100 / 3, 220 / 3, 700 / 3, 2200 / 3];
    const metrics = computeHEff(depsRep, 15, 'Urban');
    expect(metrics.hEff).not.toBeNull();
    expect(metrics.countActive).toBeGreaterThanOrEqual(2);
    expect(metrics.countActive).toBeLessThanOrEqual(depsRep.length);
  });

  it('evaluates weekdayPeriods.evening across [1140, 1380) alongside AM peak, midday, and PM peak', () => {
    const deps = [450, 480, 600, 720, 1020, 1050, 1150, 1210, 1270, 1330, 1390];
    const periods = computeWeekdayPeriods(deps, 'Urban');
    expect(periods.amPeak.count).toBe(2);
    expect(periods.midday.count).toBe(2);
    expect(periods.pmPeak.count).toBe(2);
    expect(periods.evening.count).toBe(4);
    expect(periods.evening.hEff).toBeCloseTo(60, 0);
  });
});
