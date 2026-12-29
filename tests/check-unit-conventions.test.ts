import {describe, expect, it} from 'vitest';
import {checkTextForUnitViolations} from '../scripts/check-unit-conventions.js';

describe('checkTextForUnitViolations', () => {
  it('flags shorthand m-for-minutes patterns in source code', () => {
    // Arrange
    const sample = [
      'const a = "5m";',
      'const b = "≤15m";',
      'const c = "1h05m";',
      'const d = `${val}m`;',
      'const e = "30m+";',
    ].join('\n');

    // Act
    const violations = checkTextForUnitViolations(sample, 'src/example.ts');

    // Assert
    expect(violations.filter((v) => v.rule === 'shorthand-m')).toHaveLength(5);
  });

  it('flags shorthand h-for-hours patterns in source code', () => {
    // Arrange
    const sample = ['const a = "(18h)";', 'const b = "1.5h window";'].join(
      '\n',
    );

    // Act
    const violations = checkTextForUnitViolations(sample, 'src/example.ts');

    // Assert
    expect(violations).toHaveLength(2);
    expect(violations.every((v) => v.rule === 'shorthand-h')).toBe(true);
  });

  it('flags unspaced comparison operators before SI units', () => {
    // Arrange
    const sample = [
      'const a = ">15 min";',
      'const b = "≤10 min";',
      'const c = ">10–15 min";',
    ].join('\n');

    // Act
    const violations = checkTextForUnitViolations(sample, 'src/example.ts');

    // Assert
    expect(violations).toHaveLength(3);
    expect(violations.every((v) => v.rule === 'unspaced-op')).toBe(true);
  });

  it('flags cryptic eff. abbreviations in code strings', () => {
    // Arrange
    const sample = 'const label = "10 min eff.";';

    // Act
    const violations = checkTextForUnitViolations(sample, 'src/example.ts');

    // Assert
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('eff-abbrev');
  });

  it('ignores comments, CSS/rem units, font blobs, and proper SI min/hr units', () => {
    // Arrange
    const sample = [
      '// example 5m 18h eff. avg wait comment',
      '/* block 15m avg wait */',
      '/** JSDoc hEff / 2 */',
      'const ok = "14 min · 18 hr · 1 hr 5 min · > 15 min · 420 m · 12 km";',
      '<span class="mono">15.0 min</span>',
      'const css = "1.5rem 2em";',
      'const url = "https://example.com/5m"; // unit-lint-ignore',
    ].join('\n');

    // Act
    const violations = checkTextForUnitViolations(sample, 'src/clean.ts');
    const fontViolations = checkTextForUnitViolations(
      'const b = "9m";',
      'src/design-system/og-font-data.ts',
    );

    // Assert
    expect(violations).toEqual([]);
    expect(fontViolations).toEqual([]);
  });

  it('flags avg wait, avgWait, camelCase AvgWait compounds, and hEff / 2 outside the allowlist', () => {
    // Arrange
    const sample = [
      'const label = "avg wait";',
      'const avgWait = 4;',
      'function formatDeltaAvgWait() { return 0; }',
      'const half = hEff / 2;',
      'const halfCap = HEff / 2;',
    ].join('\n');

    // Act
    const flagged = checkTextForUnitViolations(sample, 'src/islands/Card.tsx');
    const allowed = checkTextForUnitViolations(
      sample,
      'src/islands/TripMathDialog.tsx',
    );
    const methodologyAllowed = checkTextForUnitViolations(
      sample,
      'src/pages/methodology.astro',
    );

    // Assert
    expect(flagged).toHaveLength(5);
    expect(flagged.every((v) => v.rule === 'avg-wait')).toBe(true);
    expect(allowed).toEqual([]);
    expect(methodologyAllowed).toEqual([]);
  });
});
