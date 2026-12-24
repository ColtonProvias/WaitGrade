import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

/**
 * Spec versions in production code must come from `SPEC_VERSION` (TypeScript or Rust)
 * so a version bump can't leave stale copies behind. Tests, docs, and comments are out
 * of scope: tests pin versions on purpose, and docs describe history.
 */
const ALLOWED_FILES = new Set([
  'src/core/constants.ts', // TypeScript SPEC_VERSION
  'crates/waitgrade-core/src/transfer_policy.rs', // Rust SPEC_VERSION
  'scripts/feed-state.ts', // parses feed-state.json written by older spec versions
  'scripts/r2-diff.ts', // reads snapshot manifests written by older spec versions
]);

const SCANNED_FILE =
  /^(src|scripts|crates\/[^/]+\/src|tools\/[^/]+\/src)\/.+\.(ts|tsx|astro|mjs|rs)$/;
const LITERAL_PATTERNS = [
  /\b(spec_?version)["']?\s*[:=]+\s*["'`]0\.\d+["'`]/i,
  /Spec v0\.\d+/,
];
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

function findLiterals(file: string, content: string): string[] {
  return content
    .split('\n')
    .flatMap((line, i) =>
      !COMMENT_LINE.test(line) && LITERAL_PATTERNS.some((p) => p.test(line))
        ? [`${file}:${i + 1}: ${line.trim()}`]
        : [],
    );
}

describe('spec version literal matcher', () => {
  it.each([
    "  specVersion: '0.4',",
    'spec_version: "0.4".to_string(),',
    'if (parsed.specVersion === "0.3") {',
    '  : `Per WaitGrade Spec v0.4 scheduled timetable evaluation`',
  ])('flags %s', (line) => {
    expect(findLiterals('x.ts', line)).toHaveLength(1);
  });

  it.each([
    '  specVersion: SPEC_VERSION,',
    '`<rect x="4.5" rx="0.7" fill="white"/>`',
    ' * Single source of truth for WaitGrade Spec v0.4 numeric constants.',
    '// Spec v0.4 transfer policy',
    "const ratio = '0.4';",
  ])('ignores %s', (line) => {
    expect(findLiterals('x.ts', line)).toEqual([]);
  });
});

describe('production code', () => {
  it('has no hardcoded spec versions outside the allowed files', () => {
    const files = execFileSync('git', ['ls-files'], {encoding: 'utf8'})
      .split('\n')
      .filter((f) => SCANNED_FILE.test(f) && !ALLOWED_FILES.has(f));
    expect(files.length).toBeGreaterThan(100);
    const found = files.flatMap((f) =>
      findLiterals(f, readFileSync(f, 'utf8')),
    );
    expect(found).toEqual([]);
  });
});
