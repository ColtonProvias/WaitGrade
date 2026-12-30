/**
 * Checks incremental line coverage on added/modified TypeScript lines against
 * an LCOV report produced by Vitest (`npm run test:coverage`).
 *
 * Defaults to an 80% minimum gate (exit code 1) and a 90% target (warning).
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseBaseRefArg} from './file-size-cap-ratchet.js';

const DEFAULT_LCOV_PATH = 'coverage/lcov.info';
const DEFAULT_MIN_PERCENT = 80;
const DEFAULT_TARGET_PERCENT = 90;
const SCOPED_FILE_RE = /^(?:src|scripts)\/.+\.(?:ts|tsx)$/;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx)$/;
const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** Per-file executable line hit counts parsed from LCOV `DA:` records. */
export interface FileLineCoverage {
  readonly hitsByLine: ReadonlyMap<number, number>;
}

/** Coverage breakdown for a single scoped file touched by the diff. */
export interface UncoveredFileLines {
  readonly file: string;
  readonly covered: number;
  readonly total: number;
  readonly uncoveredLines: readonly number[];
}

/** Aggregate incremental and absolute coverage evaluation result. */
export interface IncrementalCoverageResult {
  readonly coveredLines: number;
  readonly totalExecutableLines: number;
  readonly percent: number;
  readonly absoluteCoveredLines: number;
  readonly absoluteTotalLines: number;
  readonly absolutePercent: number;
  readonly minPercent: number;
  readonly targetPercent: number;
  readonly passed: boolean;
  readonly belowTarget: boolean;
  readonly files: readonly UncoveredFileLines[];
}

/** Options accepted by {@link evaluateIncrementalCoverage}. */
export interface EvaluateIncrementalCoverageOptions {
  readonly minPercent?: number;
  readonly targetPercent?: number;
}

/** Parsed CLI flags for {@link parseCoverageCliArgs}. */
export interface CoverageCliArgs {
  readonly baseRef: string | null;
  readonly lcovPath: string;
  readonly minPercent: number;
  readonly targetPercent: number;
  readonly checkNeeded: boolean;
}

function normalizeRepoPath(filePath: string, rootDir?: string): string {
  const slashPath = filePath.replaceAll('\\', '/');
  if (rootDir !== undefined && rootDir.length > 0) {
    const slashRoot = rootDir.replaceAll('\\', '/').replace(/\/+$/, '');
    const prefix = `${slashRoot}/`;
    if (slashPath.startsWith(prefix)) {
      return slashPath.slice(prefix.length);
    }
  }
  return slashPath.replace(/^\.\//, '');
}

/**
 * Returns `true` when `relPath` is a non-test TypeScript production or script
 * file included in incremental and absolute coverage calculations.
 */
export function isCoverageScopedFile(relPath: string): boolean {
  const norm = normalizeRepoPath(relPath);
  if (!SCOPED_FILE_RE.test(norm)) {
    return false;
  }
  if (
    TEST_FILE_RE.test(norm) ||
    norm.endsWith('.d.ts') ||
    norm.startsWith('src/core/generated/') ||
    norm.startsWith('src/core/wasm/')
  ) {
    return false;
  }
  return true;
}

/**
 * Returns `true` when at least one changed file path falls inside the
 * incremental TypeScript coverage scope (`src/` or `scripts/` TS/TSX source).
 */
export function hasCoverageScopedChanges(
  changedFiles: readonly string[],
): boolean {
  return changedFiles.some((file) => isCoverageScopedFile(file));
}

/**
 * Parses an LCOV report into per-file executable line hit maps. Duplicate `SF:`
 * records for the same normalized path are merged by summing hit counts.
 */
export function parseLcov(
  lcovText: string,
  rootDir?: string,
): Map<string, FileLineCoverage> {
  const merged = new Map<string, Map<number, number>>();
  let currentFile: string | null = null;
  for (const rawLine of lcovText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('SF:')) {
      currentFile = normalizeRepoPath(line.slice(3), rootDir);
      if (!merged.has(currentFile)) {
        merged.set(currentFile, new Map<number, number>());
      }
      continue;
    }
    if (line === 'end_of_record') {
      currentFile = null;
      continue;
    }
    if (currentFile === null || !line.startsWith('DA:')) {
      continue;
    }
    const parts = line.slice(3).split(',');
    const lineNo = Number.parseInt(parts[0] ?? '', 10);
    const hits = Number.parseInt(parts[1] ?? '', 10);
    if (!Number.isFinite(lineNo) || !Number.isFinite(hits)) {
      continue;
    }
    const fileHits = merged.get(currentFile);
    if (fileHits !== undefined) {
      fileHits.set(lineNo, (fileHits.get(lineNo) ?? 0) + hits);
    }
  }
  const result = new Map<string, FileLineCoverage>();
  for (const [file, hitsByLine] of merged) {
    result.set(file, {hitsByLine});
  }
  return result;
}

/**
 * Parses `git diff --unified=0 --no-color` output into per-file sets of 1-based
 * added or modified line numbers in the target (`+++ b/...`) revision.
 */
export function parseUnifiedDiffAddedLines(
  diffText: string,
): Map<string, Set<number>> {
  const result = new Map<string, Set<number>>();
  let currentFile: string | null = null;
  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trim();
      if (target === '/dev/null') {
        currentFile = null;
      } else if (target.startsWith('b/')) {
        currentFile = normalizeRepoPath(target.slice(2));
      } else {
        currentFile = normalizeRepoPath(target);
      }
      continue;
    }
    if (currentFile === null || !rawLine.startsWith('@@ ')) {
      continue;
    }
    const match = HUNK_HEADER_RE.exec(rawLine);
    if (match === null) {
      continue;
    }
    const startLine = Number.parseInt(match[1], 10);
    const count = match[2] === undefined ? 1 : Number.parseInt(match[2], 10);
    if (count === 0) {
      continue;
    }
    let lines = result.get(currentFile);
    if (lines === undefined) {
      lines = new Set<number>();
      result.set(currentFile, lines);
    }
    for (let lineNo = startLine; lineNo < startLine + count; lineNo += 1) {
      lines.add(lineNo);
    }
  }
  return result;
}

/**
 * Intersects diff-added lines with LCOV executable line records to compute
 * incremental coverage and overall absolute TypeScript coverage.
 */
export function evaluateIncrementalCoverage(
  addedLines: ReadonlyMap<string, ReadonlySet<number>>,
  lcov: ReadonlyMap<string, FileLineCoverage>,
  opts: EvaluateIncrementalCoverageOptions = {},
): IncrementalCoverageResult {
  const minPercent = opts.minPercent ?? DEFAULT_MIN_PERCENT;
  const targetPercent = opts.targetPercent ?? DEFAULT_TARGET_PERCENT;

  let absoluteCoveredLines = 0;
  let absoluteTotalLines = 0;
  for (const [file, coverage] of lcov) {
    if (!isCoverageScopedFile(file)) {
      continue;
    }
    for (const hits of coverage.hitsByLine.values()) {
      absoluteTotalLines += 1;
      if (hits > 0) {
        absoluteCoveredLines += 1;
      }
    }
  }
  const absolutePercent =
    absoluteTotalLines === 0
      ? 100
      : (absoluteCoveredLines / absoluteTotalLines) * 100;

  let coveredLines = 0;
  let totalExecutableLines = 0;
  const files: UncoveredFileLines[] = [];

  for (const file of [...addedLines.keys()].sort((a, b) =>
    a.localeCompare(b),
  )) {
    if (!isCoverageScopedFile(file)) {
      continue;
    }
    const fileCoverage = lcov.get(file);
    const fileAdded = addedLines.get(file);
    if (fileCoverage === undefined || fileAdded === undefined) {
      continue;
    }
    let fileCovered = 0;
    let fileTotal = 0;
    const uncoveredLines: number[] = [];
    for (const lineNo of [...fileAdded].sort((a, b) => a - b)) {
      const hits = fileCoverage.hitsByLine.get(lineNo);
      if (hits === undefined) {
        continue;
      }
      fileTotal += 1;
      if (hits > 0) {
        fileCovered += 1;
      } else {
        uncoveredLines.push(lineNo);
      }
    }
    if (fileTotal === 0) {
      continue;
    }
    coveredLines += fileCovered;
    totalExecutableLines += fileTotal;
    files.push({
      file,
      covered: fileCovered,
      total: fileTotal,
      uncoveredLines,
    });
  }

  const percent =
    totalExecutableLines === 0
      ? 100
      : (coveredLines / totalExecutableLines) * 100;
  const passed = percent >= minPercent;
  const belowTarget = passed && percent < targetPercent;

  return {
    coveredLines,
    totalExecutableLines,
    percent,
    absoluteCoveredLines,
    absoluteTotalLines,
    absolutePercent,
    minPercent,
    targetPercent,
    passed,
    belowTarget,
    files,
  };
}

function readNumericFlag(argv: readonly string[], flag: string): number | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flag && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    const prefix = `${flag}=`;
    if (arg.startsWith(prefix)) {
      const parsed = Number(arg.slice(prefix.length));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

function readStringFlag(argv: readonly string[], flag: string): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
    const prefix = `${flag}=`;
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return null;
}

/** Parses CLI flags for the incremental coverage checker. */
export function parseCoverageCliArgs(argv: readonly string[]): CoverageCliArgs {
  return {
    baseRef: parseBaseRefArg(argv),
    lcovPath: readStringFlag(argv, '--lcov') ?? DEFAULT_LCOV_PATH,
    minPercent: readNumericFlag(argv, '--min') ?? DEFAULT_MIN_PERCENT,
    targetPercent: readNumericFlag(argv, '--target') ?? DEFAULT_TARGET_PERCENT,
    checkNeeded: argv.includes('--check-needed'),
  };
}

function main(): void {
  const rootDir = process.cwd();
  const args = parseCoverageCliArgs(process.argv.slice(2));
  const diffRef = args.baseRef ?? 'HEAD';
  if (args.checkNeeded) {
    const names = execFileSync('git', ['diff', '--name-only', diffRef], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    })
      .split(/\r?\n/)
      .filter((entry) => entry.length > 0);
    const needed = hasCoverageScopedChanges(names);
    const githubOutput = process.env.GITHUB_OUTPUT;
    if (githubOutput !== undefined && githubOutput.length > 0) {
      fs.appendFileSync(githubOutput, `coverage_needed=${needed}\n`, 'utf8');
    }
    console.log(
      needed
        ? 'Incremental TypeScript coverage check needed: scoped src/ or scripts/ TS/TSX files changed.'
        : 'Skipping incremental TypeScript coverage: no scoped src/ or scripts/ TS/TSX files changed.',
    );
    return;
  }
  const diffText = execFileSync(
    'git',
    ['diff', '--unified=0', '--no-color', diffRef],
    {cwd: rootDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024},
  );
  const lcovText = fs.readFileSync(
    path.resolve(rootDir, args.lcovPath),
    'utf8',
  );
  const result = evaluateIncrementalCoverage(
    parseUnifiedDiffAddedLines(diffText),
    parseLcov(lcovText, rootDir),
    {minPercent: args.minPercent, targetPercent: args.targetPercent},
  );

  for (const file of result.files) {
    if (file.uncoveredLines.length > 0) {
      console.log(
        `  ${file.file}: ${file.covered}/${file.total} covered (uncovered lines: ${file.uncoveredLines.join(', ')})`,
      );
    }
  }

  const summary = `Incremental coverage: ${result.percent.toFixed(1)}% (${result.coveredLines}/${result.totalExecutableLines} lines); min ${result.minPercent}%, target ${result.targetPercent}%; absolute TS coverage: ${result.absolutePercent.toFixed(1)}%`;
  if (!result.passed) {
    console.error(`::error::${summary}`);
    process.exitCode = 1;
    return;
  }
  if (result.belowTarget) {
    console.warn(`::warning::${summary}`);
    return;
  }
  console.log(summary);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
