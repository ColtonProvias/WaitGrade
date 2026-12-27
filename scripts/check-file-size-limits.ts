/**
 * Enforces ratcheting per-file line-count caps across all code languages in the
 * repository. Existing large files are capped at their recorded lengths in
 * `file-size-caps.json`; growth is blocked and `--tighten` ratchets caps down.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ESLint} from 'eslint';
import {
  checkCapsAgainstBaseRef,
  parseBaseRefArg,
} from './file-size-cap-ratchet.js';

/** Default line cap for TypeScript, TSX, MJS, and Astro files. */
export const DEFAULT_ESLINT_MAX_LINES = 350;
/** Default line cap for Rust source files. */
export const DEFAULT_RUST_MAX_LINES = 500;
/** Default line cap for Python, Shell, CSS, and schema/logic CUE files. */
export const DEFAULT_OTHER_MAX_LINES = 350;
/** Relative path to the JSON manifest holding per-file legacy caps. */
export const CAPS_MANIFEST_PATH = 'file-size-caps.json';

const IGNORED_PREFIXES = [
  '.astro/',
  '.cloudflare/',
  'dist/',
  'node_modules/',
  'public/data/',
  'src/core/wasm/',
  'target/',
  'tests/fixtures/',
];
const SCHEMA_CUE_RE = /^config\/(?:[^/]+\.cue|schema\/.+\.cue)$/;
const ESLINT_MAX_LINES_RE = /File has too many lines \((\d+)\)/;

/** Persisted per-file cap manifest stored in `file-size-caps.json`. */
export interface FileSizeCapsManifest {
  eslint: Record<string, number>;
  nonEslint: Record<string, number>;
}

/** Result of validating current file line counts against the cap manifest. */
export interface EvaluationResult {
  errors: string[];
  checkedCount: number;
}

/** Result of ratcheting cap values downward based on current line counts. */
export interface TightenResult {
  manifest: FileSizeCapsManifest;
  tightened: string[];
  removed: string[];
  errors: string[];
}

/**
 * Returns the default non-blank, non-comment line cap for a tracked non-ESLint
 * file, or `null` if the file is excluded from non-ESLint size checks.
 */
export function getNonEslintLimit(filePath: string): number | null {
  const normalized = filePath.replaceAll('\\', '/');
  if (IGNORED_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return null;
  }
  const ext = path.posix.extname(normalized);
  if (ext === '.rs') {
    return DEFAULT_RUST_MAX_LINES;
  }
  if (ext === '.py' || ext === '.sh' || ext === '.css') {
    return DEFAULT_OTHER_MAX_LINES;
  }
  return ext === '.cue' && SCHEMA_CUE_RE.test(normalized)
    ? DEFAULT_OTHER_MAX_LINES
    : null;
}

/**
 * Counts non-blank, non-comment code lines in a source file.
 * Handles `#` line comments for Python/Shell and `//` + block comments for
 * Rust/CSS/CUE (with nested block comments for Rust and without treating `'`
 * as a multi-character string delimiter in Rust).
 */
export function countCodeLines(content: string, ext: string): number {
  const lines = content.split(/\r?\n/);
  if (ext === '.py' || ext === '.sh') {
    return lines.filter((l) => {
      const t = l.trim();
      return t.length > 0 && !t.startsWith('#');
    }).length;
  }
  let count = 0;
  let blockDepth = 0;
  let inQuote = false;
  for (const line of lines) {
    let hasCode = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];
      if (blockDepth > 0) {
        if (ext === '.rs' && ch === '/' && next === '*') {
          blockDepth += 1;
          i += 1;
        } else if (ch === '*' && next === '/') {
          blockDepth -= 1;
          i += 1;
        }
        continue;
      }
      if (inQuote) {
        hasCode = true;
        if (ch === '\\') {
          i += 1;
        } else if (ch === '"') {
          inQuote = false;
        }
        continue;
      }
      if ((ext === '.rs' || ext === '.cue') && ch === '/' && next === '/') {
        break;
      }
      if (ch === '/' && next === '*') {
        blockDepth = 1;
        i += 1;
        continue;
      }
      if (ch === '"') {
        hasCode = true;
        inQuote = true;
        continue;
      }
      if (!/\s/.test(ch)) {
        hasCode = true;
      }
    }
    if (hasCode) {
      count += 1;
    }
  }
  return count;
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]),
  );
}

/**
 * Validates tracked non-ESLint file line counts and manifest integrity against
 * `file-size-caps.json`.
 */
export function evaluateCaps(
  trackedFiles: readonly string[],
  nonEslintCounts: Readonly<Record<string, number>>,
  manifest: FileSizeCapsManifest,
): EvaluationResult {
  const trackedSet = new Set(trackedFiles);
  const errors: string[] = [];
  let checkedCount = 0;
  for (const [file, count] of Object.entries(nonEslintCounts)) {
    const defaultLimit = getNonEslintLimit(file);
    if (defaultLimit === null) {
      continue;
    }
    checkedCount += 1;
    const cap = manifest.nonEslint[file] ?? defaultLimit;
    if (count > cap) {
      errors.push(
        `${file}: ${count} code lines exceeds cap of ${cap} (default limit ${defaultLimit}).`,
      );
    }
  }
  for (const [file, cap] of Object.entries(manifest.nonEslint)) {
    const limit = getNonEslintLimit(file);
    if (!trackedSet.has(file) || limit === null) {
      errors.push(`nonEslint "${file}" is stale or out of scope; remove it.`);
    } else if (cap <= limit) {
      errors.push(`nonEslint "${file}" cap ${cap} <= ${limit}; remove it.`);
    } else if ((nonEslintCounts[file] ?? Infinity) <= limit) {
      errors.push(
        `${file}: <= ${limit} lines; remove from ${CAPS_MANIFEST_PATH}.`,
      );
    }
  }
  for (const [file, cap] of Object.entries(manifest.eslint)) {
    if (!trackedSet.has(file)) {
      errors.push(`eslint "${file}" does not match a tracked file; remove it.`);
    } else if (cap <= DEFAULT_ESLINT_MAX_LINES) {
      errors.push(
        `eslint "${file}" cap ${cap} <= ${DEFAULT_ESLINT_MAX_LINES}; remove it.`,
      );
    }
  }
  return {errors, checkedCount};
}

function tightenSection(
  caps: Readonly<Record<string, number>>,
  counts: Readonly<Record<string, number>>,
  getLimit: (file: string) => number | null,
  tightened: string[],
  removed: string[],
  errors: string[],
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [file, cap] of Object.entries(caps)) {
    const limit = getLimit(file);
    const current = counts[file];
    if (limit === null || current === undefined || current <= limit) {
      removed.push(file);
    } else if (current > cap) {
      errors.push(`${file}: ${current} lines exceeds recorded cap ${cap}.`);
      next[file] = cap;
    } else if (current < cap) {
      tightened.push(`${file}: ${cap} -> ${current}`);
      next[file] = current;
    } else {
      next[file] = cap;
    }
  }
  return sortRecord(next);
}

/**
 * Ratchets recorded caps strictly downward based on current counts, pruning
 * entries that have dropped within their default limit. Never raises a cap.
 */
export function tightenCaps(
  manifest: FileSizeCapsManifest,
  currentEslintCounts: Readonly<Record<string, number>>,
  currentNonEslintCounts: Readonly<Record<string, number>>,
): TightenResult {
  const tightened: string[] = [];
  const removed: string[] = [];
  const errors: string[] = [];
  return {
    manifest: {
      eslint: tightenSection(
        manifest.eslint,
        currentEslintCounts,
        () => DEFAULT_ESLINT_MAX_LINES,
        tightened,
        removed,
        errors,
      ),
      nonEslint: tightenSection(
        manifest.nonEslint,
        currentNonEslintCounts,
        getNonEslintLimit,
        tightened,
        removed,
        errors,
      ),
    },
    tightened,
    removed,
    errors,
  };
}

/**
 * Lists the repository's tracked and untracked (not ignored) files that exist on
 * disk, so new files are checked before they're added and deleted files don't
 * crash the check.
 */
export function listRepoFiles(rootDir: string): string[] {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    {cwd: rootDir, encoding: 'utf8'},
  )
    .split('\n')
    .filter((file) => file && fs.existsSync(path.join(rootDir, file)));
}

function measureNonEslintCounts(
  rootDir: string,
  trackedFiles: readonly string[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of trackedFiles) {
    if (getNonEslintLimit(file) !== null) {
      counts[file] = countCodeLines(
        fs.readFileSync(path.join(rootDir, file), 'utf8'),
        path.posix.extname(file),
      );
    }
  }
  return counts;
}

async function measureEslintOverages(
  rootDir: string,
): Promise<Record<string, number>> {
  const eslint = new ESLint({
    cwd: rootDir,
    overrideConfig: [
      {
        files: ['**/*.{ts,tsx,mjs,astro}'],
        rules: {
          'max-lines': [
            'error',
            {
              max: DEFAULT_ESLINT_MAX_LINES,
              skipBlankLines: true,
              skipComments: true,
            },
          ],
        },
      },
    ],
  });
  const counts: Record<string, number> = {};
  for (const result of await eslint.lintFiles(['.'])) {
    for (const msg of result.messages) {
      const m =
        msg.ruleId === 'max-lines'
          ? ESLINT_MAX_LINES_RE.exec(msg.message)
          : null;
      if (m) {
        counts[path.relative(rootDir, result.filePath).replaceAll('\\', '/')] =
          Number(m[1]);
      }
    }
  }
  return counts;
}

function writeManifest(filePath: string, manifest: FileSizeCapsManifest): void {
  const data = {
    eslint: sortRecord(manifest.eslint),
    nonEslint: sortRecord(manifest.nonEslint),
  };
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  const manifestPath = path.join(rootDir, CAPS_MANIFEST_PATH);
  const args = new Set(process.argv.slice(2));
  const trackedFiles = listRepoFiles(rootDir);
  const nonEslintCounts = measureNonEslintCounts(rootDir, trackedFiles);
  if (args.has('--init')) {
    const eslint = await measureEslintOverages(rootDir);
    const nonEslint = Object.fromEntries(
      Object.entries(nonEslintCounts).filter(([file, count]) => {
        const limit = getNonEslintLimit(file);
        return limit !== null && count > limit;
      }),
    );
    writeManifest(manifestPath, {eslint, nonEslint});
    console.log(
      `Initialized ${CAPS_MANIFEST_PATH}: ${Object.keys(eslint).length} eslint, ${Object.keys(nonEslint).length} nonEslint.`,
    );
    return;
  }
  const raw = JSON.parse(
    fs.readFileSync(manifestPath, 'utf8'),
  ) as Partial<FileSizeCapsManifest>;
  const manifest = {eslint: raw.eslint ?? {}, nonEslint: raw.nonEslint ?? {}};
  if (args.has('--tighten')) {
    const res = tightenCaps(
      manifest,
      await measureEslintOverages(rootDir),
      nonEslintCounts,
    );
    if (res.errors.length > 0) {
      res.errors.forEach((err) => console.error(`ERROR: ${err}`));
      process.exitCode = 1;
      return;
    }
    writeManifest(manifestPath, res.manifest);
    console.log(
      `Tightened ${res.tightened.length} cap(s), removed ${res.removed.length} cap(s).`,
    );
    return;
  }
  const ev = evaluateCaps(trackedFiles, nonEslintCounts, manifest);
  const baseRef = parseBaseRefArg(process.argv.slice(2));
  if (baseRef !== null) {
    ev.errors.push(...checkCapsAgainstBaseRef(rootDir, baseRef, manifest));
  }
  if (ev.errors.length > 0) {
    ev.errors.forEach((err) => console.error(`ERROR: ${err}`));
    process.exitCode = 1;
    return;
  }
  console.log(
    `File size caps OK: ${ev.checkedCount} non-ESLint checked, ${Object.keys(manifest.nonEslint).length} non-ESLint caps, ${Object.keys(manifest.eslint).length} ESLint caps.`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  await main();
}
