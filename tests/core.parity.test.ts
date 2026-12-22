import {existsSync, readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  computeHEff,
  computeWeekdayPeriods,
  computeWindowHEff,
} from '../src/core/headway.js';
import {computeEquitySpread, rankGradeWithDash} from '../src/core/scorecard.js';
import {
  formatDisplayGrade,
  formatWeekendGrade,
  gradeForHEff,
  isWeekendCliff,
  normGrade,
  pickWorseDay,
  tierForDistance,
} from '../src/core/tiers.js';
import type {
  AgenciesDirectoryData,
  AgencyReportSnapshot,
  DisplayGrade,
  DistanceTier,
  LineReportSnapshot,
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {
  WasmShardEvaluator,
  normalizeStopIdList,
} from '../src/core/wasm-evaluator.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const FIXTURES_DIR = join(REPO_ROOT, 'tests', 'fixtures');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');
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

  it('enforces distance cutoffs, tier bounds, and display grade normalization', () => {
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
  });

  it('computes weekday period breakdowns and window headway safely', () => {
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
  });

  it('matches frozen Caltrain fixture shard & 20 golden O-D corridor specifications offline', async () => {
    const golden = JSON.parse(
      readFileSync(join(FIXTURES_DIR, 'golden_corridors.json'), 'utf-8'),
    ) as FrozenGoldenBundle;
    expect(golden.gtfsCorridors.length).toBe(20);
    expect(golden.curatedCorridors.length).toBe(2);

    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(readFileSync(WASM_PATH)),
    );
    evaluator.loadShard(
      'caltrain',
      new Uint8Array(
        readFileSync(join(FIXTURES_DIR, 'caltrain.schedule.capnp.bin')),
      ),
    );

    for (const ref of golden.gtfsCorridors.filter((c) =>
      c.feeds.every((f) => f.feedId === 'caltrain'),
    )) {
      const trip = assertDefined(
        evaluator.evaluateTrip({
          originCode: ref.originCode,
          originSlug: ref.originSlug,
          originName: ref.originName,
          destCode: ref.destCode,
          destSlug: ref.destSlug,
          destName: ref.destName,
          shardEntries: ref.feeds.map((f) => ({
            feedId: f.feedId,
            origStopIds: normalizeStopIdList(f.origStopId),
            destStopIds: normalizeStopIdList(f.destStopId),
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

    // When compiled live shards exist locally, check structural invariants and WASM-vs-compiled-JSON parity
    if (
      existsSync(join(DATA_V1_ROOT, 'feeds', 'mta-subway.schedule.capnp.bin'))
    ) {
      const liveEval = await WasmShardEvaluator.fromBytes(
        new Uint8Array(readFileSync(WASM_PATH)),
      );
      for (const ref of golden.gtfsCorridors) {
        for (const f of ref.feeds) {
          if (!liveEval.hasShard(f.feedId)) {
            liveEval.loadShard(
              f.feedId,
              new Uint8Array(
                readFileSync(
                  join(DATA_V1_ROOT, 'feeds', `${f.feedId}.schedule.capnp.bin`),
                ),
              ),
            );
          }
        }
        const trip = assertDefined(
          liveEval.evaluateTrip({
            originCode: ref.originCode,
            originSlug: ref.originSlug,
            originName: ref.originName,
            destCode: ref.destCode,
            destSlug: ref.destSlug,
            destName: ref.destName,
            shardEntries: ref.feeds.map((f) => ({
              feedId: f.feedId,
              origStopIds: normalizeStopIdList(f.origStopId),
              destStopIds: normalizeStopIdList(f.destStopId),
            })),
          }),
          `live ${ref.originSlug} -> ${ref.destSlug}`,
        );
        expect(trip.tier).toBe(ref.tier);
        expect(Math.abs(trip.distanceKm - ref.distanceKm)).toBeLessThanOrEqual(
          0.5,
        );
        if (ref.combined.weekdayCount > 0) {
          expect(trip.combined.weekday.countRaw).toBeGreaterThan(0);
          expect(trip.combined.summary.weekdayHEff).not.toBeNull();
        }
        if (ref.combined.saturdayCount + ref.combined.sundayCount > 0) {
          expect(
            trip.combined.saturday.countRaw + trip.combined.sunday.countRaw,
          ).toBeGreaterThan(0);
          expect(trip.combined.summary.weekendHEff).not.toBeNull();
        }
        const tripJsonPath = join(
          DATA_V1_ROOT,
          'trips',
          `${ref.originSlug}__${ref.destSlug}.json`,
        );
        if (existsSync(tripJsonPath)) {
          const compiled = JSON.parse(
            readFileSync(tripJsonPath, 'utf-8'),
          ) as TripSnapshot;
          if (compiled.transferSummary === undefined) {
            expect(trip.combined.summary.weekdayGrade).toBe(
              compiled.combined.summary.weekdayGrade,
            );
            expect(trip.combined.summary.weekendGrade).toBe(
              compiled.combined.summary.weekendGrade,
            );
            expect(trip.combined.summary.weekdayHEff).toBe(
              compiled.combined.summary.weekdayHEff,
            );
            expect(trip.combined.summary.weekendHEff).toBe(
              compiled.combined.summary.weekendHEff,
            );
          }
        }
      }
    }
  });
});

function assertDefined<T>(val: T | null | undefined, label = 'value'): T {
  if (val === null || val === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return val;
}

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
        if (s.city === 'United States') {
          expect(s.citySlug).toBe('');
        } else {
          expect(s.citySlug).toMatch(/^[a-z0-9]{5}$/);
          expect(s.citySlug).not.toBe('usamr');
        }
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
                join(DATA_V1_ROOT, 'feeds', `${feedId}.schedule.capnp.bin`),
              ),
            ).toBe(true);
            expect(
              existsSync(
                join(DATA_V1_ROOT, 'feeds', `${feedId}.schedule.json`),
              ),
            ).toBe(false);
          }
        }
      }
      for (const t of index.featuredTrips) {
        const file = `${t.originSlug}__${t.destSlug}.json`;
        expect(existsSync(join(DATA_V1_ROOT, 'trips', file))).toBe(true);
      }
    });

    it('unites BART & Caltrain on Millbrae and separates tiers on Shinkansen & NEC', async () => {
      const {resolveStationInIndex} =
        await import('../src/data/edge-aliases.js');
      const index = JSON.parse(
        readFileSync(join(DATA_V1_ROOT, 'index.json'), 'utf-8'),
      ) as SiteIndex;
      const slugOf = (alias: string): string => {
        const hit = resolveStationInIndex(index, alias);
        expect(hit, `missing station ${alias}`).not.toBeNull();
        return hit ? hit.slug : alias;
      };

      const millbrae = JSON.parse(
        readFileSync(
          join(DATA_V1_ROOT, 'stations', `${slugOf('ussfo-mlbr')}.json`),
          'utf-8',
        ),
      ) as StationHubSnapshot;
      expect(millbrae.code).toBe('USSFO-MLBR');
      expect(millbrae.citySlug).toBe('usmlb');
      expect(millbrae.sourceKind).toBe('gtfs');
      expect(millbrae.services.map((s) => s.slug)).toEqual([
        'bart',
        'caltrain',
      ]);
      expect(
        millbrae.destinations.some(
          (d) => d.operator === 'BART' && d.destSlug === slugOf('ussfo-embr'),
        ),
      ).toBe(true);
      expect(
        millbrae.destinations.some(
          (d) =>
            d.operator === 'Caltrain' && d.destSlug === slugOf('ussjc-pao'),
        ),
      ).toBe(true);

      const broadwayRow = millbrae.destinations.find(
        (d) => d.destSlug === slugOf('ussfo-bway'),
      );
      expect(broadwayRow?.wdGrade).toBe('—');
      expect(broadwayRow?.weGrade).toBe('F');

      const tokyoTrip = JSON.parse(
        readFileSync(
          join(
            DATA_V1_ROOT,
            'trips',
            `${slugOf('jptyo-tyo')}__${slugOf('jposa-sos')}.json`,
          ),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(tokyoTrip.sourceKind).toBe('curated-estimate');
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
          join(
            DATA_V1_ROOT,
            'trips',
            `${slugOf('jpkyo-kyo')}__${slugOf('jptyo-tyo')}.json`,
          ),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(kyotoTokyoTrip.sourceKind).toBe('curated-estimate');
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
          join(
            DATA_V1_ROOT,
            'trips',
            `${slugOf('usnyc-nyp')}__${slugOf('usphl-phl')}.json`,
          ),
          'utf-8',
        ),
      ) as TripSnapshot;
      expect(nypPhl.sourceKind).toBe('gtfs');
      expect(nypPhl.combined.name).toBe('Best route');
      expect(nypPhl.combined.summary.weekdayGrade).toMatch(/^[A-F]★?$/);
      expect(nypPhl.combined.summary.weekendGrade).toMatch(/^[A-F]★?$/);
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
    const sat = computeHEff(satDeps, 20, 'Regional');
    const sun = computeHEff(sunDeps, 20, 'Regional');
    expect(sat.is247).toBe(true);
    expect(sat.displayGrade.includes('★')).toBe(true);
    expect(sun.is247).toBe(false);

    const wkMixed = pickWorseDay(sat, sun);
    const summary = formatWeekendGrade(
      wkMixed.grade,
      sat.is247,
      sun.is247,
      wkMixed.countRaw,
    );
    expect(summary.is247Weekend).toBe(false);
    expect(summary.displayGrade.includes('★')).toBe(false);

    const wkBoth = pickWorseDay(sat, sat);
    const both247 = formatWeekendGrade(
      wkBoth.grade,
      sat.is247,
      sat.is247,
      wkBoth.countRaw,
    );
    expect(both247.is247Weekend).toBe(true);
    expect(both247.displayGrade.includes('★')).toBe(true);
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

describe('Report card grading & equity parity', () => {
  it('enforces isWeekendCliff parity across 24/7 markers and no-service drops', () => {
    expect(isWeekendCliff('B★', 'C')).toBe(false);
    expect(isWeekendCliff('C', 'D★')).toBe(false);
    expect(isWeekendCliff('A', 'C')).toBe(true);
    expect(isWeekendCliff('B★', 'D')).toBe(true);
    expect(isWeekendCliff('C*', 'F')).toBe(true);
    expect(isWeekendCliff('D', '—')).toBe(true);
    expect(isWeekendCliff('F', '—')).toBe(true);
    expect(isWeekendCliff('—', 'F')).toBe(false);
    expect(isWeekendCliff('—', '—')).toBe(false);
  });

  it('ranks no-service strictly below F and computes Hubs-to-Floor equitySpread', () => {
    expect(rankGradeWithDash('—')).toBe(-1);
    expect(rankGradeWithDash('F')).toBe(0);
    expect(rankGradeWithDash('D')).toBe(1);
    expect(rankGradeWithDash('C')).toBe(2);
    expect(rankGradeWithDash('B★')).toBe(3);
    expect(rankGradeWithDash('A')).toBe(4);
    expect(rankGradeWithDash('—')).toBeLessThan(rankGradeWithDash('F'));

    expect(computeEquitySpread('A', 'B', 'C', 'D')).toBe(2);
    expect(computeEquitySpread('C', 'D', 'C', '—')).toBe(2);
    expect(computeEquitySpread('D', 'D', 'B', 'B')).toBe(0);
    expect(computeEquitySpread('—', 'F', 'B', '—')).toBe(1);
  });
});

describe.skipIf(
  !existsSync(join(DATA_V1_ROOT, 'agencies', 'caltrain.json')) ||
    !existsSync(join(DATA_V1_ROOT, 'agencies.json')),
)('Compiled agency & line report card snapshot parity', () => {
  it('emits bounded JSON report cards for all 47 GTFS feeds and zero curated feeds', () => {
    const agencies = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'agencies.json'), 'utf-8'),
    ) as AgenciesDirectoryData;

    for (const curated of agencies.curated) {
      expect(
        existsSync(join(DATA_V1_ROOT, 'agencies', `${curated.id}.json`)),
      ).toBe(false);
    }

    for (const feed of agencies.feeds) {
      const agencyPath = join(DATA_V1_ROOT, 'agencies', `${feed.id}.json`);
      expect(existsSync(agencyPath)).toBe(true);
      expect(statSync(agencyPath).size).toBeLessThanOrEqual(150 * 1024);

      const report = JSON.parse(
        readFileSync(agencyPath, 'utf-8'),
      ) as AgencyReportSnapshot;
      expect(report.feedId).toBe(feed.id);
      expect(report.lineCount).toBe(report.lines.length);

      for (const lineSummary of report.lines) {
        const linePath = join(
          DATA_V1_ROOT,
          'lines',
          feed.id,
          `${lineSummary.lineSlug}.json`,
        );
        expect(existsSync(linePath)).toBe(true);
        expect(statSync(linePath).size).toBeLessThanOrEqual(120 * 1024);
      }
    }
  });

  it('validates Caltrain mainline stop spine, exclusion rules, and Hubs >= Floor invariant', () => {
    const mainline = JSON.parse(
      readFileSync(
        join(DATA_V1_ROOT, 'lines', 'caltrain', 'mainline.json'),
        'utf-8',
      ),
    ) as LineReportSnapshot;
    expect(mainline.feedId).toBe('caltrain');
    expect(mainline.lineSlug).toBe('mainline');
    expect(mainline.stops.map((s) => s.order)).toEqual(
      mainline.stops.map((_, idx) => idx),
    );
    const stopSlugSet = new Set(mainline.stops.map((s) => s.stopSlug));
    for (const dir of mainline.directions) {
      for (const slug of dir.stopSlugs) {
        expect(stopSlugSet.has(slug)).toBe(true);
      }
    }
    expect(rankGradeWithDash(mainline.hubsWdGrade)).toBeGreaterThanOrEqual(
      rankGradeWithDash(mainline.floorWdGrade),
    );
    const index = JSON.parse(
      readFileSync(join(DATA_V1_ROOT, 'index.json'), 'utf-8'),
    ) as SiteIndex;
    const bwaySlug =
      index.stations.find(
        (s) => s.slug === 'ussfo-bway' || s.aliases?.includes('ussfo-bway'),
      )?.slug ?? 'ussfo-bway';
    const gilroySlug =
      index.stations.find(
        (s) => s.slug === 'ussjc-gilroy' || s.aliases?.includes('ussjc-gilroy'),
      )?.slug ?? 'ussjc-gilroy';
    const broadway = mainline.stops.find((s) => s.stopSlug === bwaySlug);
    expect(broadway?.wdGrade).toBe('—');
    expect(broadway?.excludedFromWdFloor).toBe(true);
    expect(broadway?.isPartWeek).toBe(true);
    const gilroy = mainline.stops.find((s) => s.stopSlug === gilroySlug);
    if (gilroy) {
      expect(gilroy.weGrade).toBe('—');
      expect(gilroy.isPartWeek).toBe(true);
    }
  });
});
