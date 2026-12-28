/**
 * Verifies that no forbidden generated/schedule artifacts are tracked in git and
 * that every tracked data/archive/fixture file declares explicit provenance and
 * redistribution rights.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

/** Classification of a tracked data/fixture file's origin and redistribution rights. */
export type TrackedDataOrigin = 'synthetic' | 'derived' | 'third_party_open';

/** Provenance metadata required for every tracked data, archive, or fixture file. */
export interface TrackedDataEntry {
  readonly path: string;
  readonly origin: TrackedDataOrigin;
  readonly license: string;
  readonly reason: string;
  readonly attribution?: string;
}

const FORBIDDEN_PREFIXES = ['public/data/'] as const;
const FORBIDDEN_SUFFIXES = [
  '.schedule.capnp.bin',
  '.schedule.json',
  '.wasm',
] as const;
const FORBIDDEN_BASENAMES: ReadonlySet<string> = new Set([
  'registry.capnp.bin',
]);

const GATED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.bin',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.xz',
  '.zst',
  '.7z',
  '.sqlite',
  '.db',
  '.parquet',
  '.csv',
  '.tsv',
  '.ndjson',
  '.jsonl',
  '.gtfs',
  '.pbf',
  '.geojson',
  '.gpkg',
]);

const GATED_PREFIXES = ['tests/fixtures/'] as const;

/** Approved manifest of tracked data, archive, and fixture files with verified rights. */
export const TRACKED_DATA_PROVENANCE: readonly TrackedDataEntry[] = [
  {
    path: 'config/geo/places.tsv',
    origin: 'third_party_open',
    license: 'CC-BY-4.0 AND public-domain',
    reason:
      'GeoNames place centroids and US Census ZCTA centroids; no transit schedules.',
    attribution: 'THIRD_PARTY_NOTICES.md',
  },
  {
    path: 'tests/fixtures/mini_gtfs.zip',
    origin: 'synthetic',
    license: 'first-party-synthetic',
    reason: 'Minimal synthetic GTFS fixture for compiler tests.',
  },
  {
    path: 'tests/fixtures/golden_corridors.json',
    origin: 'derived',
    license: 'first-party-derived',
    reason:
      'Derived WaitGrade summary metrics (grades and effective headways), no raw timetables.',
  },
  {
    path: 'tests/fixtures/trip_selection_parity.json',
    origin: 'synthetic',
    license: 'first-party-synthetic',
    reason: 'Synthetic unit-test matrix for trip selection parity.',
  },
  {
    path: 'tests/fixtures/changes-atom.golden.xml',
    origin: 'synthetic',
    license: 'first-party-synthetic',
    reason: 'Synthetic Atom XML snapshot for changelog feed tests.',
  },
];

/** Single violation detected by {@link checkTrackedData}. */
export interface TrackedDataViolation {
  readonly path: string;
  readonly kind:
    | 'forbidden'
    | 'unregistered'
    | 'missing-attribution'
    | 'invalid-entry'
    | 'stale-entry';
  readonly detail: string;
}

/** Summary result returned by {@link checkTrackedData}. */
export interface TrackedDataReport {
  readonly checkedCount: number;
  readonly violations: readonly TrackedDataViolation[];
}

function isForbiddenPath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  if (FORBIDDEN_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  if (FORBIDDEN_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return true;
  }
  return FORBIDDEN_BASENAMES.has(path.posix.basename(lower));
}

function isProvenanceGated(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  if (GATED_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  return GATED_EXTENSIONS.has(path.posix.extname(lower));
}

/** Validates tracked repository files against forbidden paths and provenance manifest rules. */
export function checkTrackedData(
  trackedFiles: readonly string[],
  fileExists: (relPath: string) => boolean = (rel) => fs.existsSync(rel),
  manifest: readonly TrackedDataEntry[] = TRACKED_DATA_PROVENANCE,
): TrackedDataReport {
  const trackedSet = new Set(trackedFiles);
  const manifestMap = new Map<string, TrackedDataEntry>();
  const violations: TrackedDataViolation[] = [];

  for (const entry of manifest) {
    if (manifestMap.has(entry.path)) {
      violations.push({
        path: entry.path,
        kind: 'invalid-entry',
        detail: 'Duplicate provenance manifest entry.',
      });
      continue;
    }
    manifestMap.set(entry.path, entry);
    if (!entry.license.trim() || !entry.reason.trim()) {
      violations.push({
        path: entry.path,
        kind: 'invalid-entry',
        detail: 'Provenance entry must declare non-empty license and reason.',
      });
    }
    if (entry.origin === 'third_party_open') {
      if (!entry.attribution || !fileExists(entry.attribution)) {
        violations.push({
          path: entry.path,
          kind: 'missing-attribution',
          detail: `third_party_open entry requires an existing attribution file (got ${entry.attribution ?? 'none'}).`,
        });
      }
    }
    if (!trackedSet.has(entry.path)) {
      violations.push({
        path: entry.path,
        kind: 'stale-entry',
        detail: 'Manifest entry is not tracked in git.',
      });
    }
  }

  let checkedCount = 0;
  for (const relPath of trackedFiles) {
    if (isForbiddenPath(relPath)) {
      checkedCount += 1;
      violations.push({
        path: relPath,
        kind: 'forbidden',
        detail:
          'Forbidden generated/schedule artifact must not be tracked in git.',
      });
      continue;
    }
    if (isProvenanceGated(relPath)) {
      checkedCount += 1;
      if (!manifestMap.has(relPath)) {
        violations.push({
          path: relPath,
          kind: 'unregistered',
          detail:
            'Tracked data/archive/fixture file is missing from TRACKED_DATA_PROVENANCE.',
        });
      }
    }
  }

  return {checkedCount, violations};
}

function listTrackedFiles(repoRoot: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf-8',
  });
  return out.split('\0').filter((entry) => entry.length > 0);
}

function main(): void {
  const repoRoot = process.cwd();
  const report = checkTrackedData(listTrackedFiles(repoRoot), (rel) =>
    fs.existsSync(path.join(repoRoot, rel)),
  );
  if (report.violations.length > 0) {
    console.error('[lint:data] Tracked data provenance violations:');
    for (const v of report.violations) {
      console.error(`  - [${v.kind}] ${v.path}: ${v.detail}`);
    }
    process.exit(1);
  }
  console.log(
    `[lint:data] OK: ${report.checkedCount} tracked data/fixture files verified against provenance manifest.`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
