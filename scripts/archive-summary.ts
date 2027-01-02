/**
 * Builds the monthly archive summary, `archive/<YYYY-MM>/summary.json`,
 * which keeps each agency's and line's grades for comparisons with past months (#138).
 * Each production publish overwrites the current month; earlier months are never
 * rewritten, and `isProtectedR2Path` keeps them from being pruned.
 */

import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  type ArchiveSummary,
  archiveSummarySchema,
} from '../src/core/snapshot-schemas.js';
import type {AgencyReportSnapshot} from '../src/core/types.js';
import {ARCHIVE_PREFIX} from './publish-r2-registry.js';

/** Returns the `v1/`-relative path of the summary for the UTC month of `now`. */
export function archiveSummaryRelPath(now: Date = new Date()): string {
  return `${ARCHIVE_PREFIX}${now.toISOString().slice(0, 7)}/summary.json`;
}

/**
 * Builds the summary from the agency reports in `dataRoot/agencies/`, validated with
 * `archiveSummarySchema`, or returns `null` when there are none, so an incomplete
 * snapshot never replaces a month's summary.
 */
export function buildArchiveSummary(
  dataRoot: string,
  now: Date = new Date(),
): ArchiveSummary | null {
  const dir = join(dataRoot, 'agencies');
  if (!existsSync(dir)) {
    return null;
  }
  const agencies: ArchiveSummary['agencies'] = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const report = JSON.parse(
      readFileSync(join(dir, file), 'utf8'),
    ) as AgencyReportSnapshot;
    agencies[report.entityId] = {
      name: report.name,
      grades: {
        hubsWd: report.medianHubsWdGrade,
        hubsWe: report.medianHubsWeGrade,
        floorWd: report.medianFloorWdGrade,
        floorWe: report.medianFloorWeGrade,
      },
      lines: Object.fromEntries(
        report.lines.map((line) => [
          line.entityId,
          {
            hubsWd: line.hubsWdGrade,
            hubsWe: line.hubsWeGrade,
            floorWd: line.floorWdGrade,
            floorWe: line.floorWeGrade,
          },
        ]),
      ),
    };
  }
  if (Object.keys(agencies).length === 0) {
    return null;
  }
  return archiveSummarySchema.parse({
    schemaVersion: 1,
    month: now.toISOString().slice(0, 7),
    generatedAt: now.toISOString(),
    agencies,
  });
}

/** This month's summary written to a temporary file for upload. */
export interface ArchiveSummaryFile {
  readonly rel: string;
  readonly abs: string;
  readonly agencyCount: number;
}

/** Writes this month's summary to a temporary file, or returns `null` when there is nothing to archive. */
export function writeArchiveSummaryFile(
  dataRoot: string,
  now: Date = new Date(),
): ArchiveSummaryFile | null {
  const summary = buildArchiveSummary(dataRoot, now);
  if (!summary) {
    return null;
  }
  const abs = join(
    mkdtempSync(join(tmpdir(), 'waitgrade-archive-')),
    'summary.json',
  );
  writeFileSync(abs, `${JSON.stringify(summary)}\n`);
  return {
    rel: archiveSummaryRelPath(now),
    abs,
    agencyCount: Object.keys(summary.agencies).length,
  };
}
