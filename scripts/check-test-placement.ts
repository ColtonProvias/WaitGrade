/**
 * Enforces test placement colocation rules and maintains a strictly monotonic
 * legacy allowlist in `legacy-central-tests.json` for centralized unit tests
 * remaining under `tests/`.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseBaseRefArg} from './file-size-cap-ratchet.js';

/** Relative path to the legacy centralized test allowlist manifest. */
export const LEGACY_TESTS_MANIFEST_PATH = 'legacy-central-tests.json';

const CENTRAL_UNIT_TEST_RE = /^tests\/.+\.test\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const ALLOWED_CENTRAL_PREFIXES = ['tests/e2e/', 'tests/functional/'];
const VISUAL_COMPONENT_SPEC_RE =
  /^tests\/visual\/[^/]*component[^/]*\.spec\.(?:ts|tsx)$/;

/** Persisted allowlist of legacy centralized tests remaining under `tests/`. */
export interface LegacyCentralTestsManifest {
  readonly centralTests: readonly string[];
}

function normalizePath(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

/**
 * Returns `true` when `filePath` is a centralized unit or component visual
 * test under `tests/` that should be colocated next to the file under test.
 */
export function isDisallowedCentralTestPath(filePath: string): boolean {
  const norm = normalizePath(filePath);
  if (VISUAL_COMPONENT_SPEC_RE.test(norm)) {
    return true;
  }
  if (!CENTRAL_UNIT_TEST_RE.test(norm)) {
    return false;
  }
  return !ALLOWED_CENTRAL_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

/**
 * Validates tracked repository files against `legacy-central-tests.json`.
 * Reports duplicate entries, unallowlisted centralized unit tests, and stale
 * allowlist entries that no longer exist or no longer match the rule.
 */
export function evaluateTestPlacement(
  trackedFiles: readonly string[],
  manifest: LegacyCentralTestsManifest,
): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const allowlisted = new Set<string>();
  for (const rawEntry of manifest.centralTests) {
    const entry = normalizePath(rawEntry);
    if (seen.has(entry)) {
      errors.push(
        `Duplicate entry "${entry}" in ${LEGACY_TESTS_MANIFEST_PATH}.`,
      );
      continue;
    }
    seen.add(entry);
    allowlisted.add(entry);
  }

  const trackedDisallowed = new Set<string>();
  for (const rawFile of trackedFiles) {
    const file = normalizePath(rawFile);
    if (!isDisallowedCentralTestPath(file)) {
      continue;
    }
    trackedDisallowed.add(file);
    if (!allowlisted.has(file)) {
      errors.push(
        `Unallowlisted centralized test "${file}". Colocate unit/component tests next to the source file under test (or place E2E/functional tests under tests/e2e/ or tests/functional/).`,
      );
    }
  }

  for (const entry of allowlisted) {
    if (!trackedDisallowed.has(entry)) {
      errors.push(
        `Stale entry "${entry}" in ${LEGACY_TESTS_MANIFEST_PATH}. Run \`npm run lint:test-placement:tighten\` after migrating or removing legacy tests.`,
      );
    }
  }
  return errors;
}

/**
 * Compares a head manifest against a base manifest and rejects any newly added
 * legacy centralized test entry so the allowlist only shrinks over time.
 */
export function compareLegacyTestsAgainstBase(
  base: LegacyCentralTestsManifest,
  head: LegacyCentralTestsManifest,
): string[] {
  const baseSet = new Set(base.centralTests.map(normalizePath));
  const errors: string[] = [];
  for (const rawEntry of head.centralTests) {
    const entry = normalizePath(rawEntry);
    if (!baseSet.has(entry)) {
      errors.push(
        `New legacy centralized test "${entry}" added to ${LEGACY_TESTS_MANIFEST_PATH}. Colocate new tests next to the source file instead.`,
      );
    }
  }
  return errors;
}

/**
 * Removes migrated or deleted entries from the legacy manifest and returns the
 * remaining tracked disallowed tests sorted lexicographically.
 */
export function tightenLegacyTestsManifest(
  trackedFiles: readonly string[],
  manifest: LegacyCentralTestsManifest,
): {manifest: LegacyCentralTestsManifest; removed: string[]} {
  const trackedDisallowed = new Set(
    trackedFiles.map(normalizePath).filter(isDisallowedCentralTestPath),
  );
  const kept = new Set<string>();
  const removed: string[] = [];
  for (const rawEntry of manifest.centralTests) {
    const entry = normalizePath(rawEntry);
    if (trackedDisallowed.has(entry)) {
      kept.add(entry);
    } else {
      removed.push(entry);
    }
  }
  const centralTests = [...kept].sort((a, b) => a.localeCompare(b));
  return {manifest: {centralTests}, removed};
}

function listTrackedFiles(rootDir: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  return out.split('\0').filter((entry) => entry.length > 0);
}

function readManifestFile(filePath: string): LegacyCentralTestsManifest {
  const raw = JSON.parse(
    fs.readFileSync(filePath, 'utf8'),
  ) as Partial<LegacyCentralTestsManifest>;
  return {
    centralTests: Array.isArray(raw.centralTests) ? raw.centralTests : [],
  };
}

function writeManifestFile(
  filePath: string,
  manifest: LegacyCentralTestsManifest,
): void {
  const data = {centralTests: manifest.centralTests};
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function readBaseManifestIfPresent(
  rootDir: string,
  baseRef: string,
): LegacyCentralTestsManifest | null {
  const treeEntry = execFileSync(
    'git',
    ['ls-tree', '--name-only', baseRef, '--', LEGACY_TESTS_MANIFEST_PATH],
    {cwd: rootDir, encoding: 'utf8'},
  ).trim();
  if (treeEntry.length === 0) {
    return null;
  }
  const rawText = execFileSync(
    'git',
    ['show', `${baseRef}:${LEGACY_TESTS_MANIFEST_PATH}`],
    {cwd: rootDir, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024},
  );
  const raw = JSON.parse(rawText) as Partial<LegacyCentralTestsManifest>;
  return {
    centralTests: Array.isArray(raw.centralTests) ? raw.centralTests : [],
  };
}

function main(): void {
  const rootDir = process.cwd();
  const manifestPath = path.join(rootDir, LEGACY_TESTS_MANIFEST_PATH);
  const argv = process.argv.slice(2);
  const trackedFiles = listTrackedFiles(rootDir);
  const manifest = readManifestFile(manifestPath);

  if (argv.includes('--tighten')) {
    const result = tightenLegacyTestsManifest(trackedFiles, manifest);
    writeManifestFile(manifestPath, result.manifest);
    console.log(
      `Tightened ${LEGACY_TESTS_MANIFEST_PATH}: kept ${result.manifest.centralTests.length}, removed ${result.removed.length}.`,
    );
    return;
  }

  const errors = evaluateTestPlacement(trackedFiles, manifest);
  const baseRef = parseBaseRefArg(argv);
  if (baseRef !== null) {
    const baseManifest = readBaseManifestIfPresent(rootDir, baseRef);
    if (baseManifest === null) {
      console.log(
        `Note: ${LEGACY_TESTS_MANIFEST_PATH} is absent at ${baseRef}; skipping base-ref ratchet comparison.`,
      );
    } else {
      errors.push(...compareLegacyTestsAgainstBase(baseManifest, manifest));
    }
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`::error::${err}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Test placement OK: ${manifest.centralTests.length} legacy centralized test(s) tracked in ${LEGACY_TESTS_MANIFEST_PATH}.`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
