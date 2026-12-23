import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';
import {describe, expect, it} from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '..');

const BANNED_USER_FACING_PATTERNS: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  {label: 'Official Schedule', pattern: /\bOfficial Schedule\b/},
  {label: 'indexed stations', pattern: /\bindexed stations\b/i},
  {label: 'Report Card', pattern: /\bReport Card\b/i},
  {label: '47 official feeds', pattern: /\b47 official feeds\b/i},
  {label: '47 official transit', pattern: /\b47 official transit\b/i},
  {label: '10 metros', pattern: /\b10 metros\b/i},
  {label: '10 North American metros', pattern: /\b10 North American metros\b/i},
  {
    label: 'ROLLING 7-DAY DATA CHANGELOG',
    pattern: /ROLLING 7-DAY DATA CHANGELOG/i,
  },
  {
    label: 'WaitGrade config update',
    pattern: /\bWaitGrade config update\b/i,
  },
  {
    label: 'WaitGrade compiler update',
    pattern: /\bWaitGrade compiler update\b/i,
  },
  {
    label: 'Schedule snapshot storage',
    pattern: /\bSchedule snapshot storage\b/i,
  },
  {label: 'Print Brief', pattern: /\bPrint Brief\b/},
  {label: 'Print Testimony Brief', pattern: /\bPrint Testimony Brief\b/},
  {label: 'stations indexed', pattern: /\bstations indexed\b/i},
  {
    label: 'HIGHEST-GRADED CORRIDOR',
    pattern: /\bHIGHEST-GRADED CORRIDOR\b/i,
  },
  {label: 'Weekday == Weekend', pattern: /Weekday\s*==\s*Weekend/i},
];

const EXCLUDED_FILES = new Set([
  'src/pages/api/v1/agency/[feedId].ts',
  'src/pages/spec.astro',
]);

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (
      entry.endsWith('.astro') ||
      entry.endsWith('.tsx') ||
      entry.endsWith('.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Strips single-line (`// ...`), block (`/* ... *\/`), and HTML (`<!-- ... -->`)
 * comments while preserving line numbers so findings report accurately.
 */
function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('rider-copy-hygiene', () => {
  it('contains no banned stale or ops-jargon phrases in src/pages or src/islands', () => {
    const files = [
      ...collectSourceFiles(join(REPO_ROOT, 'src/pages')),
      ...collectSourceFiles(join(REPO_ROOT, 'src/islands')),
    ];
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      if (EXCLUDED_FILES.has(rel)) {
        continue;
      }
      const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        for (const rule of BANNED_USER_FACING_PATTERNS) {
          if (rule.pattern.test(line)) {
            violations.push(`${rel}:${i + 1} [${rule.label}] ${line.trim()}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
