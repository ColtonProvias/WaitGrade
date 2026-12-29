import {normGrade} from './tiers.js';

/** Canonical base grade key (`'A'`–`'F'` or `'—'`) after stripping any `'★'` marker. */
export type BaseGradeKey = 'A' | 'B' | 'C' | 'D' | 'F' | '—';

/** Single-word rider-facing labels keyed by normalized base WaitGrade letter. */
export const GRADE_WORDS: Record<BaseGradeKey, string> = {
  A: 'Great',
  B: 'Good',
  C: 'Solid',
  D: 'Limited',
  F: 'Infrequent',
  '—': 'No service',
};

/**
 * Strips any `'★'` marker and normalizes `g` via {@link normGrade} to return its base
 * grade key (`'A'`–`'F'` or `'—'`). Unrecognized or empty inputs return `'—'`.
 */
export function baseGradeKey(g: string | null | undefined): BaseGradeKey {
  const ng = normGrade(g);
  const base = ng.replace('★', '');
  if (
    base === 'A' ||
    base === 'B' ||
    base === 'C' ||
    base === 'D' ||
    base === 'F' ||
    base === '—'
  ) {
    return base;
  }
  return '—';
}

/**
 * Looks up the rider-facing word label for any display grade string, falling back to
 * `'No service'` for invalid or missing grades.
 */
export function gradeWord(g: string | null | undefined): string {
  return GRADE_WORDS[baseGradeKey(g)];
}
