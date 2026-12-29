import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {slugifyCity} from '../src/core/config-types.js';
import {computeBestByTier, pickBestGradeRow} from '../src/core/tiers.js';
import type {
  StationDestinationRow,
  StationHubSnapshot,
} from '../src/core/types.js';
import {filterStationSnapshotByService} from '../src/data/edge-station-filter.js';

function makeDestinationRow(
  overrides: Partial<StationDestinationRow> = {},
): StationDestinationRow {
  return {
    destSlug: 'dest-a',
    destName: 'Dest A',
    distanceKm: 12,
    tier: 'Urban',
    durMin: 15,
    operator: 'Metro',
    operatorSlug: 'metro',
    mode: 'METRO',
    routeLabel: 'Line 1',
    wdGrade: 'B',
    wdHEff: 6.0,
    weGrade: 'C',
    weHEff: 9.0,
    satHEff: 9.0,
    sunHEff: 9.0,
    wdCount: 120,
    weCount: 80,
    isPartWeek: false,
    ...overrides,
  };
}

describe('pickBestGradeRow & computeBestByTier parity with Rust tiers.rs (#179)', () => {
  it('returns null when every row is inactive (—/—)', () => {
    const inactiveA = makeDestinationRow({
      destSlug: 'inactive-a',
      wdGrade: '—',
      weGrade: '—',
      wdHEff: null,
      weHEff: null,
      wdCount: 0,
      weCount: 0,
    });
    const inactiveB = makeDestinationRow({
      destSlug: 'inactive-b',
      wdGrade: '—',
      weGrade: '—',
      wdHEff: null,
      weHEff: null,
      wdCount: 0,
      weCount: 0,
    });

    expect(pickBestGradeRow([])).toBeNull();
    expect(pickBestGradeRow([inactiveA])).toBeNull();
    expect(pickBestGradeRow([inactiveA, inactiveB])).toBeNull();

    const best = computeBestByTier([
      inactiveA,
      {...inactiveB, tier: 'Regional'},
    ]);
    expect(best.Urban).toBeNull();
    expect(best.Regional).toBeNull();
    expect(best['Inter-City']).toBeNull();
    expect(best['Long-Distance']).toBeNull();
  });

  it('falls back to weekend-only rows and ignores inactive —/— rows', () => {
    const inactive = makeDestinationRow({
      destSlug: 'inactive',
      operatorSlug: 'alpha',
      wdGrade: '—',
      weGrade: '—',
      wdHEff: null,
      weHEff: null,
      wdCount: 0,
      weCount: 0,
    });
    const wkndOnly = makeDestinationRow({
      destSlug: 'weekend-only',
      destName: 'Weekend Terminal',
      operatorSlug: 'zeta',
      wdGrade: '—',
      weGrade: 'F',
      wdHEff: null,
      weHEff: 35.9,
      wdCount: 0,
      weCount: 33,
      isPartWeek: true,
    });

    expect(pickBestGradeRow([inactive, wkndOnly])).toEqual(wkndOnly);

    const best = computeBestByTier([inactive, wkndOnly]);
    expect(best.Urban?.destination).toBe('Weekend Terminal');
    expect(best.Urban?.wdGrade).toBe('—');
    expect(best.Urban?.weGrade).toBe('F');
    expect(best.Urban?.weHEff).toBe(35.9);
  });

  it('prefers any weekday-operating row over a weekend-only row', () => {
    const wdLow = makeDestinationRow({
      destSlug: 'wd-low',
      wdGrade: 'F',
      wdHEff: 40,
      weGrade: '—',
      weHEff: null,
    });
    const wkndHigh = makeDestinationRow({
      destSlug: 'wknd-high',
      wdGrade: '—',
      wdHEff: null,
      weGrade: 'A★',
      weHEff: 2.0,
    });

    expect(pickBestGradeRow([wkndHigh, wdLow])).toEqual(wdLow);
  });

  it('breaks ties deterministically matching Rust compute_best_by_tier', () => {
    const byWeGrade = makeDestinationRow({
      destSlug: 'we-b',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
    });
    const worseWeGrade = makeDestinationRow({
      destSlug: 'we-c',
      wdGrade: 'B',
      weGrade: 'C',
      wdHEff: 4.5,
      weHEff: 9.0,
    });
    expect(pickBestGradeRow([worseWeGrade, byWeGrade])).toEqual(byWeGrade);

    const lowerWdHEff = makeDestinationRow({
      destSlug: 'wd-h-low',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 4.9,
      weHEff: 6.0,
    });
    const higherWdHEff = makeDestinationRow({
      destSlug: 'wd-h-high',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.1,
      weHEff: 5.0,
    });
    expect(pickBestGradeRow([higherWdHEff, lowerWdHEff])).toEqual(lowerWdHEff);

    const higherWdCount = makeDestinationRow({
      destSlug: 'z-dest',
      operatorSlug: 'op',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 200,
    });
    const lowerWdCount = makeDestinationRow({
      destSlug: 'a-dest',
      operatorSlug: 'op',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 100,
    });
    expect(pickBestGradeRow([lowerWdCount, higherWdCount])).toEqual(
      higherWdCount,
    );

    const lexFirstOp = makeDestinationRow({
      destSlug: 'z-dest',
      operatorSlug: 'alpha',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 100,
    });
    const lexSecondOp = makeDestinationRow({
      destSlug: 'a-dest',
      operatorSlug: 'beta',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 100,
    });
    expect(pickBestGradeRow([lexSecondOp, lexFirstOp])).toEqual(lexFirstOp);

    const lexFirstDest = makeDestinationRow({
      destSlug: 'alpha-dest',
      operatorSlug: 'same-op',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 100,
    });
    const lexSecondDest = makeDestinationRow({
      destSlug: 'beta-dest',
      operatorSlug: 'same-op',
      wdGrade: 'B',
      weGrade: 'B',
      wdHEff: 5.0,
      weHEff: 5.0,
      wdCount: 100,
    });
    expect(pickBestGradeRow([lexSecondDest, lexFirstDest])).toEqual(
      lexFirstDest,
    );
  });

  it('filterStationSnapshotByService returns null for an inactive —/— tier', () => {
    const hub: StationHubSnapshot = {
      code: 'TEST',
      slug: 'test-station',
      name: 'Test Station',
      city: 'Testville',
      citySlug: 'testville',
      location: 'Testville, CA',
      services: [
        {slug: 'active-op', name: 'Active Op', mode: 'METRO'},
        {slug: 'inactive-op', name: 'Inactive Op', mode: 'RAIL'},
      ],
      sampleDates: {
        'Active Op': '2026-04-08',
        'Inactive Op': '2026-04-08',
      },
      bestByTier: {
        Urban: null,
        Regional: null,
        'Inter-City': null,
        'Long-Distance': null,
      },
      destinations: [
        makeDestinationRow({
          destSlug: 'active-dest',
          operator: 'Active Op',
          operatorSlug: 'active-op',
          tier: 'Urban',
          wdGrade: 'B',
          weGrade: 'C',
        }),
        makeDestinationRow({
          destSlug: 'inactive-dest',
          operator: 'Inactive Op',
          operatorSlug: 'inactive-op',
          mode: 'RAIL',
          tier: 'Urban',
          wdGrade: '—',
          weGrade: '—',
          wdHEff: null,
          weHEff: null,
          wdCount: 0,
          weCount: 0,
        }),
      ],
    };

    const filtered = filterStationSnapshotByService(hub, 'inactive-op');
    expect(filtered.destinations).toHaveLength(1);
    expect(filtered.bestByTier.Urban).toBeNull();
    expect(filtered.bestByTier.Regional).toBeNull();
    expect(filtered.bestByTier['Inter-City']).toBeNull();
    expect(filtered.bestByTier['Long-Distance']).toBeNull();
  });
});

describe('slugifyCity Latin diacritic folding parity with Rust tiers.rs (#180)', () => {
  it('folds non-NFD-decomposing Latin characters across real-world cities', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['Gießen, Germany', 'giessen-germany'],
      ['København, Denmark', 'kobenhavn-denmark'],
      ['Næstved, Denmark', 'naestved-denmark'],
      ["Cœur d'Alene, ID", 'coeur-dalene-id'],
      ['Đakovo, Croatia', 'dakovo-croatia'],
      ['Łódź, Poland', 'lodz-poland'],
      ['Muğla, Turkey', 'mugla-turkey'],
      ['İstanbul, Turkey', 'istanbul-turkey'],
      ['Diyarbakır, Turkey', 'diyarbakir-turkey'],
      ['GROẞSTADT', 'grossstadt'],
    ];

    for (const [input, expected] of cases) {
      expect(slugifyCity(input), `slugifyCity(${JSON.stringify(input)})`).toBe(
        expected,
      );
    }
  });

  it('matches every character arm in Rust fold_latin_diacritic', () => {
    const tiersRsPath = resolve(
      process.cwd(),
      'crates/waitgrade-core/src/tiers.rs',
    );
    const source = readFileSync(tiersRsPath, 'utf8');
    const fnMatch = source.match(
      /fn\s+fold_latin_diacritic\s*\([^)]*\)\s*->\s*Option<&'static str>\s*\{([\s\S]*?)\n\}/,
    );
    expect(
      fnMatch,
      'fold_latin_diacritic function must exist in tiers.rs',
    ).not.toBeNull();

    const body = fnMatch?.[1] ?? '';
    const armRe = /((?:'[^']+'\s*\|\s*)*'[^']+')\s*=>\s*"([^"]+)"/g;
    let totalChars = 0;

    for (const arm of body.matchAll(armRe)) {
      const pattern = arm[1] ?? '';
      const expected = arm[2] ?? '';
      for (const charMatch of pattern.matchAll(/'([^']+)'/g)) {
        const ch = charMatch[1] ?? '';
        const codePoint = `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
        expect(
          slugifyCity(ch),
          `slugifyCity(${JSON.stringify(ch)} / ${codePoint})`,
        ).toBe(expected);
        totalChars += 1;
      }
    }

    expect(totalChars).toBeGreaterThan(100);
  });
});
