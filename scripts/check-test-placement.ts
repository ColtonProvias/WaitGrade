/**
 * Enforces the zero-allowlist frozen-`tests/` touch-to-migrate policy.
 *
 * Legacy `tests/` only allows deletions/moves out of `tests/` and updates to
 * existing `tests/visual/__snapshots__/*.png` baselines. New or modified unit
 * and component tests belong next to the source file under test, E2E and
 * functional tests belong under `e2e/`, and shared test helpers belong under
 * `testing/`.
 */

import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseBaseRefArg} from './file-size-cap-ratchet.js';

const VISUAL_SNAPSHOT_PNG_RE = /^tests\/visual\/__snapshots__\/.+\.png$/i;

/** A single file status entry parsed from `git diff --name-status -z`. */
export interface TestDirChange {
  readonly status: string;
  readonly path: string;
  readonly oldPath?: string;
}

function normalizePath(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

/**
 * Parses NUL-delimited `git diff --name-status -z --find-renames` output into
 * structured change records with normalized forward-slash paths.
 */
export function parseGitNameStatusZ(output: string): TestDirChange[] {
  if (output.length === 0) {
    return [];
  }
  const tokens = output.split('\0');
  const changes: TestDirChange[] = [];
  let i = 0;
  while (i < tokens.length) {
    const status = tokens[i];
    if (status.length === 0) {
      i += 1;
      continue;
    }
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      if (oldPath !== undefined && newPath !== undefined) {
        changes.push({
          status,
          oldPath: normalizePath(oldPath),
          path: normalizePath(newPath),
        });
      }
      i += 3;
      continue;
    }
    const filePath = tokens[i + 1];
    if (filePath !== undefined) {
      changes.push({
        status,
        path: normalizePath(filePath),
      });
    }
    i += 2;
  }
  return changes;
}

/**
 * Returns `true` when a change inside legacy `tests/` is permitted: deletions
 * (including moves out of `tests/`) and in-place modifications to existing
 * visual snapshot PNG baselines.
 */
export function isAllowedLegacyTestsChange(change: TestDirChange): boolean {
  const normPath = normalizePath(change.path);
  if (change.status === 'D') {
    return true;
  }
  if (change.status === 'M' && VISUAL_SNAPSHOT_PNG_RE.test(normPath)) {
    return true;
  }
  return false;
}

/**
 * Evaluates changes touching legacy `tests/` and returns actionable error
 * messages for any addition, rename/copy into `tests/`, untracked file, or
 * disallowed modification.
 */
export function evaluateFrozenTestsChanges(
  changes: readonly TestDirChange[],
): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const change of changes) {
    if (isAllowedLegacyTestsChange(change)) {
      continue;
    }
    const normPath = normalizePath(change.path);
    const key = `${change.status}\0${change.oldPath ?? ''}\0${normPath}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const fromSuffix =
      change.oldPath !== undefined
        ? ` (from "${normalizePath(change.oldPath)}")`
        : '';
    errors.push(
      `Disallowed change [${change.status}] "${normPath}"${fromSuffix}. Legacy tests/ is frozen: move modified or new unit/component tests next to the source file they test, E2E/functional tests to e2e/, and shared test helpers to testing/.`,
    );
  }
  return errors;
}

function collectGitDiffChanges(
  rootDir: string,
  args: readonly string[],
): TestDirChange[] {
  const out = execFileSync(
    'git',
    ['diff', '--name-status', '-z', '--find-renames', ...args, '--', 'tests/'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return parseGitNameStatusZ(out);
}

function collectUntrackedTestsFiles(rootDir: string): TestDirChange[] {
  const out = execFileSync(
    'git',
    ['ls-files', '--others', '--exclude-standard', '-z', '--', 'tests/'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return out
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map((entry) => ({status: '?', path: normalizePath(entry)}));
}

/**
 * Collects uncommitted, untracked, and optional base-ref-to-HEAD changes under
 * legacy `tests/` for the given repository directory.
 */
export function collectFrozenTestsChanges(
  rootDir: string,
  baseRef: string | null = null,
): TestDirChange[] {
  const changes: TestDirChange[] = [
    ...collectGitDiffChanges(rootDir, ['HEAD']),
    ...collectUntrackedTestsFiles(rootDir),
  ];
  if (baseRef !== null) {
    changes.push(...collectGitDiffChanges(rootDir, [baseRef, 'HEAD']));
  }
  return changes;
}

function main(): void {
  const baseRef = parseBaseRefArg(process.argv.slice(2));
  const errors = evaluateFrozenTestsChanges(
    collectFrozenTestsChanges(process.cwd(), baseRef),
  );
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`::error::${err}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    'Test placement OK: no additions or disallowed modifications under legacy tests/.',
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
