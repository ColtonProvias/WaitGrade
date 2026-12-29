import {describe, expect, it} from 'vitest';
import {REGION_META} from '../src/core/constants.js';
import {
  computeGradeDistribution,
  rankGradeWithDash,
} from '../src/core/scorecard.js';
import {TIER_ORDER, pickBestGradeRow} from '../src/core/tiers.js';
import type {GradeDistribution, StationHubSnapshot} from '../src/core/types.js';
import {GRADE_META, baseGradeKey} from '../src/design-system/tokens.js';
import {
  VISUAL_AGENCIES,
  VISUAL_AGENCY_REPORTS,
  VISUAL_CHANGELOG,
  VISUAL_LINE_REPORTS,
  VISUAL_SITE_INDEX,
  VISUAL_STATIONS,
  VISUAL_TRIPS,
} from './visual/fixtures.js';

function sumGradeDistribution(dist: GradeDistribution): number {
  return dist.A + dist.B + dist.C + dist.D + dist.F + dist.dash;
}

function summarizeStationGrades(hub: StationHubSnapshot): {
  wdGrade: string;
  weGrade: string;
} {
  const winners = TIER_ORDER.map((tier) => hub.bestByTier[tier]).filter(
    (winner): winner is NonNullable<typeof winner> => winner !== null,
  );
  const topWinner = pickBestGradeRow(winners);
  if (topWinner) {
    return {wdGrade: topWinner.wdGrade, weGrade: topWinner.weGrade};
  }
  const topRow = pickBestGradeRow(hub.destinations);
  if (topRow) {
    return {wdGrade: topRow.wdGrade, weGrade: topRow.weGrade};
  }
  return {wdGrade: '—', weGrade: '—'};
}

function collectStrings(value: unknown, path: string): Array<[string, string]> {
  if (typeof value === 'string') {
    return [[path, value]];
  }
  if (Array.isArray(value)) {
    const out: Array<[string, string]> = [];
    for (let i = 0; i < value.length; i++) {
      out.push(...collectStrings(value[i], `${path}[${i}]`));
    }
    return out;
  }
  if (value !== null && typeof value === 'object') {
    const out: Array<[string, string]> = [];
    for (const [k, v] of Object.entries(value)) {
      out.push(...collectStrings(v, `${path}.${k}`));
    }
    return out;
  }
  return [];
}

describe('visual fixtures parity and label hygiene', () => {
  it('matches directory totals and region station counts against VISUAL_SITE_INDEX', () => {
    const expectedMetroCount = VISUAL_AGENCIES.regions.filter(
      (r) => r.feedCount > 0 && r.id !== 'national' && r.id !== 'japan',
    ).length;
    expect(VISUAL_AGENCIES.totals.metroCount).toBe(expectedMetroCount);
    expect(VISUAL_AGENCIES.totals.metroCount).toBe(2);
    expect(VISUAL_AGENCIES.totals.feedCount).toBe(VISUAL_AGENCIES.feeds.length);
    expect(VISUAL_AGENCIES.totals.curatedCount).toBe(
      VISUAL_AGENCIES.curated.length,
    );
    expect(VISUAL_AGENCIES.totals.stationCount).toBe(
      VISUAL_SITE_INDEX.stations.length,
    );

    const regionStationSum = VISUAL_AGENCIES.regions.reduce(
      (sum, r) => sum + r.stationCount,
      0,
    );
    expect(regionStationSum).toBe(VISUAL_AGENCIES.totals.stationCount);
    expect(regionStationSum).toBe(VISUAL_SITE_INDEX.stations.length);

    const regionIds = new Set(VISUAL_AGENCIES.regions.map((r) => r.id));
    for (const st of VISUAL_SITE_INDEX.stations) {
      expect(st.region).toBeDefined();
      if (st.region) {
        expect(regionIds.has(st.region)).toBe(true);
      }
    }
    for (const feed of VISUAL_AGENCIES.feeds) {
      expect(regionIds.has(feed.region)).toBe(true);
    }
    for (const cur of VISUAL_AGENCIES.curated) {
      expect(regionIds.has(cur.region)).toBe(true);
    }

    for (const region of VISUAL_AGENCIES.regions) {
      const meta = REGION_META[region.id];
      expect(region.label).toBe(meta.label);
      expect(region.country).toBe(meta.country);
      expect(region.order).toBe(meta.order);
      expect(region.stationCount).toBe(
        VISUAL_SITE_INDEX.stations.filter((s) => s.region === region.id).length,
      );
      expect(region.feedCount).toBe(
        VISUAL_AGENCIES.feeds.filter((f) => f.region === region.id).length,
      );
      expect(region.curatedCount).toBe(
        VISUAL_AGENCIES.curated.filter((c) => c.region === region.id).length,
      );
    }
  });

  it('keeps feed and tokaido-shinkansen curated grade distributions aligned with station counts', () => {
    for (const feed of VISUAL_AGENCIES.feeds) {
      expect(sumGradeDistribution(feed.gradeDistribution)).toBe(
        feed.stationCount,
      );
    }
    for (const cur of VISUAL_AGENCIES.curated) {
      expect(sumGradeDistribution(cur.gradeDistribution)).toBe(
        cur.stationCount,
      );
    }

    const shinkansenCurated = VISUAL_AGENCIES.curated.find(
      (c) => c.id === 'tokaido-shinkansen',
    );
    const shinkansenMeta = VISUAL_SITE_INDEX.curatedMeta?.find(
      (m) => m.id === 'tokaido-shinkansen',
    );
    const japanStations = VISUAL_SITE_INDEX.stations.filter(
      (s) => s.region === 'japan',
    );

    expect(shinkansenCurated).toBeDefined();
    expect(shinkansenMeta).toBeDefined();
    if (!shinkansenCurated || !shinkansenMeta) {
      return;
    }

    expect(shinkansenCurated.stationCount).toBe(japanStations.length);
    expect(shinkansenMeta.stationCount).toBe(japanStations.length);
    expect(shinkansenCurated.tripCount).toBe(shinkansenMeta.tripCount);
    expect(sumGradeDistribution(shinkansenCurated.gradeDistribution)).toBe(
      shinkansenCurated.stationCount,
    );

    const expectedDist: GradeDistribution = {
      A: 0,
      B: 0,
      C: 0,
      D: 0,
      F: 0,
      dash: 0,
    };
    for (const st of japanStations) {
      const base = baseGradeKey(st.wdGrade);
      if (base === '—') {
        expectedDist.dash += 1;
      } else {
        expectedDist[base] += 1;
      }
    }
    expect(shinkansenCurated.gradeDistribution).toEqual(expectedDist);
  });

  it('syncs VISUAL_SITE_INDEX station and trip grades with full snapshots', () => {
    for (const [slug, hub] of Object.entries(VISUAL_STATIONS)) {
      const idxEntry = VISUAL_SITE_INDEX.stations.find((s) => s.slug === slug);
      expect(idxEntry).toBeDefined();
      if (!idxEntry) {
        continue;
      }
      const expected = summarizeStationGrades(hub);
      expect(idxEntry.wdGrade).toBe(expected.wdGrade);
      expect(idxEntry.weGrade).toBe(expected.weGrade);
      expect(idxEntry.destinationCount).toBe(hub.destinations.length);
    }

    const mlbr = VISUAL_SITE_INDEX.stations.find(
      (s) => s.slug === 'ussfo-mlbr',
    );
    const snv = VISUAL_SITE_INDEX.stations.find((s) => s.slug === 'ussjc-snv');
    expect(mlbr?.wdGrade).toBe('B');
    expect(mlbr?.weGrade).toBe('D');
    expect(snv?.wdGrade).toBe('D');
    expect(snv?.weGrade).toBe('F');

    for (const featured of VISUAL_SITE_INDEX.featuredTrips) {
      const key = `${featured.originSlug}__${featured.destSlug}`;
      const fullTrip = VISUAL_TRIPS[key];
      expect(fullTrip).toBeDefined();
      if (!fullTrip) {
        continue;
      }
      expect(featured.wdGrade).toBe(fullTrip.combined.summary.weekdayGrade);
      expect(featured.weGrade).toBe(fullTrip.combined.summary.weekendGrade);
    }
  });

  it('keeps agency and line report fixtures aligned with VISUAL_AGENCIES and stop lists', () => {
    for (const [feedId, agencyReport] of Object.entries(
      VISUAL_AGENCY_REPORTS,
    )) {
      expect(agencyReport.feedId).toBe(feedId);
      expect(agencyReport.lineCount).toBe(agencyReport.lines.length);
      expect(sumGradeDistribution(agencyReport.stationDistribution)).toBe(
        agencyReport.stationCount,
      );

      const dirEntry = VISUAL_AGENCIES.feeds.find((f) => f.id === feedId);
      expect(dirEntry).toBeDefined();
      if (dirEntry) {
        expect(agencyReport.stationCount).toBe(dirEntry.stationCount);
        expect(agencyReport.stationDistribution).toEqual(
          dirEntry.gradeDistribution,
        );
      }

      for (const lineSummary of agencyReport.lines) {
        const lineKey = `${feedId}__${lineSummary.lineSlug}`;
        const lineReport = VISUAL_LINE_REPORTS[lineKey];
        expect(lineReport).toBeDefined();
        if (!lineReport) {
          continue;
        }
        expect(lineReport.feedId).toBe(feedId);
        expect(lineReport.lineSlug).toBe(lineSummary.lineSlug);
        expect(lineReport.stopCount).toBe(lineReport.stops.length);
        expect(lineReport.stopCount).toBe(lineSummary.stopCount);
        expect(lineReport.regularStopCount).toBe(
          lineReport.stops.filter((s) => !s.excludedFromFloor).length,
        );
        expect(lineReport.excludedStopCount).toBe(
          lineReport.stops.filter((s) => s.excludedFromFloor).length,
        );
        expect(lineReport.wdExcludedStopCount).toBe(
          lineReport.stops.filter((s) => s.excludedFromWdFloor).length,
        );
        expect(lineReport.partWeekStopCount).toBe(
          lineReport.stops.filter((s) => s.isPartWeek).length,
        );
        expect(lineSummary.isPartWeek).toBe(
          lineSummary.floorWdGrade === '—' ||
            lineSummary.floorWeGrade === '—' ||
            lineSummary.hubsWdGrade === '—' ||
            lineSummary.hubsWeGrade === '—' ||
            lineReport.partWeekStopCount > 0,
        );
        expect(lineReport.stationDistribution).toEqual(
          computeGradeDistribution(lineReport.stops.map((s) => s.wdGrade)),
        );
        expect(
          rankGradeWithDash(lineSummary.hubsWdGrade),
        ).toBeGreaterThanOrEqual(rankGradeWithDash(lineSummary.floorWdGrade));
        expect(
          rankGradeWithDash(lineSummary.hubsWeGrade),
        ).toBeGreaterThanOrEqual(rankGradeWithDash(lineSummary.floorWeGrade));
        expect(
          rankGradeWithDash(lineReport.hubsWdGrade),
        ).toBeGreaterThanOrEqual(rankGradeWithDash(lineReport.floorWdGrade));
        expect(
          rankGradeWithDash(lineReport.hubsWeGrade),
        ).toBeGreaterThanOrEqual(rankGradeWithDash(lineReport.floorWeGrade));

        const lineMaxWd = Math.max(
          0,
          ...lineReport.stops.map((s) =>
            Math.max(s.wdTripsDirA, s.wdTripsDirB),
          ),
        );
        const lineMaxSat = Math.max(
          0,
          ...lineReport.stops.map((s) => s.satTrips),
        );
        const lineMaxSun = Math.max(
          0,
          ...lineReport.stops.map((s) => s.sunTrips),
        );

        const stopSlugs = new Set(lineReport.stops.map((s) => s.stopSlug));
        for (let i = 0; i < lineReport.stops.length; i++) {
          const s = lineReport.stops[i];
          expect(s.order).toBe(i);
          if (s.isPartWeek) {
            expect(
              s.wdGrade === '—' ||
                s.weGrade === '—' ||
                s.satGrade === '—' ||
                s.sunGrade === '—',
            ).toBe(true);
          }
          if (s.excludedFromFloor || s.excludedFromWdFloor || s.isFloorStop) {
            const hasAnyDay =
              s.wdGrade !== '—' || s.satGrade !== '—' || s.sunGrade !== '—';
            const missingAnyDay =
              s.wdGrade === '—' || s.satGrade === '—' || s.sunGrade === '—';
            expect(s.isPartWeek).toBe(hasAnyDay && missingAnyDay);
          }
          const wdMax = Math.max(s.wdTripsDirA, s.wdTripsDirB);
          const wdLt5 = lineMaxWd === 0 || wdMax < 0.05 * lineMaxWd;
          const satLt5 = lineMaxSat === 0 || s.satTrips < 0.05 * lineMaxSat;
          const sunLt5 = lineMaxSun === 0 || s.sunTrips < 0.05 * lineMaxSun;
          expect(s.excludedFromFloor, `${lineKey}:${s.stopSlug} excl`).toBe(
            wdLt5 && satLt5 && sunLt5,
          );
          expect(s.excludedFromWdFloor, `${lineKey}:${s.stopSlug} wdExcl`).toBe(
            lineMaxWd > 0 && wdMax < 0.05 * lineMaxWd,
          );
        }
        for (const dir of lineReport.directions) {
          for (const slug of dir.stopSlugs) {
            expect(stopSlugs.has(slug)).toBe(true);
          }
        }
      }
    }
  });

  it('enforces constructive label hygiene in GRADE_META and all visual fixtures', () => {
    const bannedTerms = /\b(inconvenient|poor)\b/i;

    expect(GRADE_META.D.word).toBe('Limited');
    expect(GRADE_META.F.word).toBe('Infrequent');
    expect(GRADE_META['—'].word).toBe('No service');

    for (const [grade, token] of Object.entries(GRADE_META)) {
      expect(token.label, `GRADE_META[${grade}].label`).not.toMatch(
        bannedTerms,
      );
      expect(token.word, `GRADE_META[${grade}].word`).not.toMatch(bannedTerms);
      expect(token.feel, `GRADE_META[${grade}].feel`).not.toMatch(bannedTerms);
    }

    const fixtureBundles: Array<[string, unknown]> = [
      ['VISUAL_STATIONS', VISUAL_STATIONS],
      ['VISUAL_TRIPS', VISUAL_TRIPS],
      ['VISUAL_SITE_INDEX', VISUAL_SITE_INDEX],
      ['VISUAL_AGENCIES', VISUAL_AGENCIES],
      ['VISUAL_AGENCY_REPORTS', VISUAL_AGENCY_REPORTS],
      ['VISUAL_LINE_REPORTS', VISUAL_LINE_REPORTS],
      ['VISUAL_CHANGELOG', VISUAL_CHANGELOG],
    ];
    for (const [bundleName, payload] of fixtureBundles) {
      for (const [path, text] of collectStrings(payload, bundleName)) {
        expect(text, `Found banned label wording at ${path}`).not.toMatch(
          bannedTerms,
        );
      }
    }
  });
});
