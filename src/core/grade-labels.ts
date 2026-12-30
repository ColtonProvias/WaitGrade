import {normGrade} from './tiers.js';

/** Canonical base grade key (`'A'`–`'F'` or `'—'`). */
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
 * Normalizes `g` via {@link normGrade} to return its base grade key (`'A'`–`'F'` or `'—'`).
 * Unrecognized or empty inputs return `'—'`.
 */
export function baseGradeKey(g: string | null | undefined): BaseGradeKey {
  const base = normGrade(g);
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
 * Formats a grade token for rider-facing prose and accessible labels.
 * Returns `'No service'` for `'—'`, `'<letter> (24/7)'` when `is247` is `true`,
 * and `'<letter>'` otherwise.
 */
export function formatGradeText(
  grade: string | null | undefined,
  is247 = false,
): string {
  const key = baseGradeKey(grade);
  if (key === '—') {
    return 'No service';
  }
  return is247 ? `${key} (24/7)` : key;
}

/**
 * Looks up the rider-facing word label for any display grade string, falling back to
 * `'No service'` for invalid or missing grades.
 */
export function gradeWord(g: string | null | undefined): string {
  return GRADE_WORDS[baseGradeKey(g)];
}
