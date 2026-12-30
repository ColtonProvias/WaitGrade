/**
 * Enforces WaitGrade SI-unit (`min`, `hr`, `km`, `m`) and frequency-metric
 * ("effective spacing" instead of "avg wait" / `H_eff / 2` / `eff.`) conventions
 * across user-facing source files and Rust crates.
 *
 * Inline suppression: append `// unit-lint-ignore` to skip all rules on that line.
 */
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Violation rule identifier reported by the unit conventions checker. */
export type UnitRule =
  'shorthand-m' | 'shorthand-h' | 'unspaced-op' | 'eff-abbrev' | 'avg-wait';

/** Single SI-unit or terminology violation found in a scanned source file. */
export interface UnitViolation {
  file: string;
  line: number;
  rule: UnitRule;
  match: string;
  text: string;
}

const SCAN_DIRS = ['src'];
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.astro', '.mjs', '.js']);
const RUST_ROOT_DIRS = ['crates', 'tools'];
const EXTRA_FILES = ['scripts/changelog-diff.ts'];

const SKIP_PATHS = [
  'src/core/generated/',
  'src/core/wasm/',
  'src/design-system/og-font-data.ts',
  'src/styles/',
];

const AVG_WAIT_ALLOWLIST = new Set([
  'src/islands/TripMathDialog.tsx',
  'src/pages/methodology.astro',
  'src/components/MethodologyExamples.astro',
  'src/pages/_methodology-examples.ts',
  'src/pages/spec.astro',
  'src/pages/about.astro',
  'scripts/check-unit-conventions.ts',
]);

const RULE_PATTERNS: ReadonlyArray<{
  rule: UnitRule;
  patterns: readonly RegExp[];
}> = [
  {
    rule: 'shorthand-m',
    patterns: [
      /\b\d+h\d+m\b/,
      /[≤><]\s*\d+m\b/,
      /\}m\b/,
      /(?<![a-zA-Z0-9_#-])\d+(?:\.\d+)?m\b/,
    ],
  },
  {
    rule: 'shorthand-h',
    patterns: [/(?<![a-zA-Z0-9_#-])\d+(?:\.\d+)?h\b/],
  },
  {
    rule: 'unspaced-op',
    patterns: [
      /[≤><]\d+(?:\.\d+)?(?:\s*(?:min|hr|km|m)\b|–\d+\s*(?:min|hr|km|m)\b)/,
    ],
  },
  {
    rule: 'eff-abbrev',
    patterns: [/\beff\./i],
  },
  {
    rule: 'avg-wait',
    patterns: [
      /\bavg\s+wait\b/i,
      /\b[a-zA-Z0-9_]*AvgWait[a-zA-Z0-9_]*\b/,
      /\bavgWait[a-zA-Z0-9_]*\b/,
      /\b[hH][eE]ff\s*\/\s*2\b/,
    ],
  },
];

function isAvgWaitAllowed(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');
  return (
    AVG_WAIT_ALLOWLIST.has(norm) ||
    norm.startsWith('tests/') ||
    norm.startsWith('e2e/') ||
    norm.startsWith('testing/') ||
    /\.(?:test|spec)\.(?:ts|tsx)$/.test(norm)
  );
}

function shouldSkipPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/');
  return SKIP_PATHS.some((prefix) =>
    prefix.endsWith('/') ? norm.startsWith(prefix) : norm === prefix,
  );
}

function isCommentLine(trimmed: string): boolean {
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('*/') ||
    trimmed.startsWith('///') ||
    trimmed.startsWith('//!') ||
    trimmed.startsWith('<!--')
  );
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : '';
    if (prev === '\\') {
      continue;
    }
    if (ch === "'" && !inDouble && !inBacktick) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && !inBacktick) {
      inDouble = !inDouble;
    } else if (ch === '`' && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
    } else if (
      ch === '/' &&
      line[i + 1] === '/' &&
      !inSingle &&
      !inDouble &&
      !inBacktick
    ) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Checks a single file's text for SI-unit shorthand (`5m`, `18h`, `≤15m`,
 * `1h05m`), unspaced comparison operators (`>15 min`), cryptic `eff.`
 * abbreviations, and disallowed `avg wait` / `AvgWait` / `hEff / 2` references.
 */
export function checkTextForUnitViolations(
  content: string,
  relPath: string,
): UnitViolation[] {
  const norm = relPath.replace(/\\/g, '/');
  if (shouldSkipPath(norm)) {
    return [];
  }

  const violations: UnitViolation[] = [];
  const checkAvgWait = !isAvgWaitAllowed(norm);
  const lines = content.split(/\r?\n/);
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (inBlockComment) {
      if (trimmed.includes('*/')) {
        inBlockComment = false;
      }
      continue;
    }
    if (trimmed.startsWith('/*') && !trimmed.includes('*/')) {
      inBlockComment = true;
      continue;
    }
    if (isCommentLine(trimmed) || raw.includes('unit-lint-ignore')) {
      continue;
    }

    const code = stripInlineComment(raw);
    const codeWithoutOpeningTags = code.replace(/<[a-zA-Z][^>]*>/g, '');

    for (const {rule, patterns} of RULE_PATTERNS) {
      if (rule === 'avg-wait' && !checkAvgWait) {
        continue;
      }
      const target = rule === 'unspaced-op' ? codeWithoutOpeningTags : code;
      for (const pattern of patterns) {
        const m = target.match(pattern);
        if (m) {
          violations.push({
            file: norm,
            line: i + 1,
            rule,
            match: m[0],
            text: trimmed,
          });
          break;
        }
      }
    }
  }

  return violations;
}

function collectFiles(rootDir: string): string[] {
  const files: string[] = [];

  const walk = (dir: string, exts: ReadonlySet<string>) => {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (shouldSkipPath(rel)) {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full, exts);
      } else if (entry.isFile() && exts.has(path.extname(full))) {
        files.push(rel);
      }
    }
  };

  for (const dir of SCAN_DIRS) {
    walk(path.join(rootDir, dir), SCAN_EXTENSIONS);
  }
  const rsExts = new Set(['.rs']);
  for (const root of RUST_ROOT_DIRS) {
    const absRoot = path.join(rootDir, root);
    if (!fs.existsSync(absRoot)) {
      continue;
    }
    for (const entry of fs.readdirSync(absRoot, {withFileTypes: true})) {
      if (entry.isDirectory()) {
        walk(path.join(absRoot, entry.name, 'src'), rsExts);
      }
    }
  }
  for (const rel of EXTRA_FILES) {
    if (fs.existsSync(path.join(rootDir, rel))) {
      files.push(rel);
    }
  }

  return files.sort();
}

/** Scans all configured source files under `rootDir` and returns all violations. */
export function runUnitConventionsCheck(rootDir: string): UnitViolation[] {
  const violations: UnitViolation[] = [];
  for (const rel of collectFiles(rootDir)) {
    const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    violations.push(...checkTextForUnitViolations(content, rel));
  }
  return violations;
}

function main(): void {
  const rootDir = process.cwd();
  const violations = runUnitConventionsCheck(rootDir);
  if (violations.length === 0) {
    console.log('unit-conventions: OK (0 violations)');
    return;
  }

  const counts: Record<UnitRule, number> = {
    'shorthand-m': 0,
    'shorthand-h': 0,
    'unspaced-op': 0,
    'eff-abbrev': 0,
    'avg-wait': 0,
  };
  for (const v of violations) {
    counts[v.rule] += 1;
    console.error(`${v.file}:${v.line} [${v.rule}] "${v.match}" — ${v.text}`);
  }
  const summary = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${n} ${r}`)
    .join(', ');
  console.error(
    `\nunit-conventions: FAIL (${violations.length} violations: ${summary})`,
  );
  process.exitCode = 1;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
