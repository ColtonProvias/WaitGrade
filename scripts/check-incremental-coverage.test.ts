import {describe, expect, it} from 'vitest';
import {
  evaluateIncrementalCoverage,
  hasCoverageScopedChanges,
  isCoverageScopedFile,
  parseCoverageCliArgs,
  parseLcov,
  parseUnifiedDiffAddedLines,
} from './check-incremental-coverage.js';

describe('isCoverageScopedFile', () => {
  it('includes production src and scripts TypeScript files', () => {
    expect(isCoverageScopedFile('src/core/units.ts')).toBe(true);
    expect(isCoverageScopedFile('src/islands/GradeCard.tsx')).toBe(true);
    expect(isCoverageScopedFile('scripts/check-incremental-coverage.ts')).toBe(
      true,
    );
  });

  it('excludes test, declaration, generated, wasm, and non-scoped files', () => {
    expect(isCoverageScopedFile('src/core/units.test.ts')).toBe(false);
    expect(isCoverageScopedFile('scripts/check-test-placement.spec.tsx')).toBe(
      false,
    );
    expect(isCoverageScopedFile('src/env.d.ts')).toBe(false);
    expect(isCoverageScopedFile('src/core/generated/dto.ts')).toBe(false);
    expect(isCoverageScopedFile('src/core/wasm/index.ts')).toBe(false);
    expect(isCoverageScopedFile('tests/helper.ts')).toBe(false);
    expect(isCoverageScopedFile('e2e/a11y.spec.ts')).toBe(false);
  });
});

describe('parseLcov', () => {
  it('parses DA records, strips rootDir, and sums duplicate SF blocks', () => {
    const lcovText = [
      'TN:',
      'SF:/repo/src/core/units.ts',
      'DA:10,1',
      'DA:11,0',
      'end_of_record',
      'SF:/repo/src/core/units.ts',
      'DA:10,2',
      'DA:11,3',
      'end_of_record',
    ].join('\n');

    const result = parseLcov(lcovText, '/repo');
    const hits = result.get('src/core/units.ts')?.hitsByLine;

    expect(hits?.get(10)).toBe(3);
    expect(hits?.get(11)).toBe(3);
  });

  it('normalizes Windows paths and skips malformed DA lines', () => {
    const lcovText = [
      'SF:C:\\repo\\scripts\\tool.ts',
      'DA:bad,1',
      'DA:5,2',
      'end_of_record',
    ].join('\n');

    const result = parseLcov(lcovText, 'C:/repo');
    const hits = result.get('scripts/tool.ts')?.hitsByLine;

    expect(hits?.size).toBe(1);
    expect(hits?.get(5)).toBe(2);
  });
});

describe('parseUnifiedDiffAddedLines', () => {
  it('extracts added and modified line ranges and skips deletions', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -10,0 +11,3 @@',
      '+line11',
      '+line12',
      '+line13',
      '@@ -20 +23 @@',
      '-old',
      '+new',
      '@@ -30,2 +33,0 @@',
      '-del1',
      '-del2',
      'diff --git a/src/deleted.ts b/src/deleted.ts',
      '--- a/src/deleted.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-gone1',
      '-gone2',
    ].join('\n');

    const added = parseUnifiedDiffAddedLines(diff);

    expect([...(added.get('src/a.ts') ?? [])]).toEqual([11, 12, 13, 23]);
    expect(added.has('src/deleted.ts')).toBe(false);
  });
});

describe('evaluateIncrementalCoverage', () => {
  it('passes without warning when incremental coverage meets 90% target', () => {
    const added = new Map([
      ['src/a.ts', new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
    ]);
    const lcov = new Map([
      [
        'src/a.ts',
        {
          hitsByLine: new Map([
            [1, 1],
            [2, 1],
            [3, 1],
            [4, 1],
            [5, 1],
            [6, 1],
            [7, 1],
            [8, 1],
            [9, 1],
            [10, 0],
          ]),
        },
      ],
    ]);

    const result = evaluateIncrementalCoverage(added, lcov);

    expect(result.passed).toBe(true);
    expect(result.belowTarget).toBe(false);
    expect(result.percent).toBe(90);
    expect(result.absolutePercent).toBe(90);
    expect(result.files[0]?.uncoveredLines).toEqual([10]);
  });

  it('passes with belowTarget flag when coverage is between 80% and 90%', () => {
    const added = new Map([['src/a.ts', new Set([1, 2, 3, 4, 5, 6, 7])]]);
    const lcov = new Map([
      [
        'src/a.ts',
        {
          hitsByLine: new Map([
            [1, 1],
            [2, 1],
            [3, 1],
            [4, 1],
            [5, 1],
            [6, 1],
            [7, 0],
          ]),
        },
      ],
    ]);

    const result = evaluateIncrementalCoverage(added, lcov);

    expect(result.passed).toBe(true);
    expect(result.belowTarget).toBe(true);
    expect(result.coveredLines).toBe(6);
    expect(result.totalExecutableLines).toBe(7);
  });

  it('fails with uncovered line numbers when coverage is below 80%', () => {
    const added = new Map([['src/a.ts', new Set([1, 2, 3, 4, 5])]]);
    const lcov = new Map([
      [
        'src/a.ts',
        {
          hitsByLine: new Map([
            [1, 1],
            [2, 0],
            [3, 1],
            [4, 0],
            [5, 1],
          ]),
        },
      ],
    ]);

    const result = evaluateIncrementalCoverage(added, lcov);

    expect(result.passed).toBe(false);
    expect(result.belowTarget).toBe(false);
    expect(result.percent).toBe(60);
    expect(result.files[0]?.uncoveredLines).toEqual([2, 4]);
  });

  it('returns 100% when added lines contain no executable statements', () => {
    const added = new Map([['src/types.ts', new Set([1, 2, 3])]]);
    const lcov = new Map([['src/types.ts', {hitsByLine: new Map([[10, 1]])}]]);

    const result = evaluateIncrementalCoverage(added, lcov);

    expect(result.passed).toBe(true);
    expect(result.belowTarget).toBe(false);
    expect(result.percent).toBe(100);
    expect(result.totalExecutableLines).toBe(0);
    expect(result.files).toEqual([]);
  });
});

describe('hasCoverageScopedChanges', () => {
  it('returns false for pure infra and config changes', () => {
    const needed = hasCoverageScopedChanges([
      'infra/cloudflare/rules.tf',
      'config/feeds/bart.cue',
    ]);

    expect(needed).toBe(false);
  });

  it('returns false for pure docs and e2e changes', () => {
    const needed = hasCoverageScopedChanges([
      'docs/adr/0021.md',
      'e2e/verify_site.py',
    ]);

    expect(needed).toBe(false);
  });

  it('returns true when a src or scripts TypeScript source file changes', () => {
    const needed = hasCoverageScopedChanges([
      'config/feeds/bart.cue',
      'scripts/check-incremental-coverage.ts',
    ]);

    expect(needed).toBe(true);
  });
});

describe('parseCoverageCliArgs', () => {
  it('uses defaults when no flags are provided', () => {
    const args = parseCoverageCliArgs([]);

    expect(args).toEqual({
      baseRef: null,
      lcovPath: 'coverage/lcov.info',
      minPercent: 80,
      targetPercent: 90,
      checkNeeded: false,
    });
  });

  it('parses base-ref, lcov, min, target, and check-needed flags', () => {
    const args = parseCoverageCliArgs([
      '--base-ref',
      'origin/main',
      '--lcov=custom/lcov.info',
      '--min',
      '85',
      '--target=95',
      '--check-needed',
    ]);

    expect(args).toEqual({
      baseRef: 'origin/main',
      lcovPath: 'custom/lcov.info',
      minPercent: 85,
      targetPercent: 95,
      checkNeeded: true,
    });
  });
});
