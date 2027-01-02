/**
 * @fileoverview Tests the monthly archive summary and its protection from pruning (#138).
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {
  archiveSummaryRelPath,
  buildArchiveSummary,
  writeArchiveSummaryFile,
} from './archive-summary.js';
import {filterPrunableR2Paths} from './publish-r2-registry.js';

/** Jan 31, 23:30 in UTC-8, which is already Feb 1 in UTC. */
const NOW = new Date('2027-01-31T23:30:00-08:00');

const REPORT = {
  entityId: 'agency-1',
  name: 'Demo Transit',
  medianHubsWdGrade: 'A',
  medianHubsWeGrade: 'B',
  medianFloorWdGrade: 'C',
  medianFloorWeGrade: '—',
  lines: [
    {
      entityId: 'line-1',
      hubsWdGrade: 'A',
      hubsWeGrade: 'A',
      floorWdGrade: 'B',
      floorWeGrade: 'D',
    },
  ],
};

describe('monthly archive summary', () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), 'archive-summary-'));
    mkdirSync(join(dataRoot, 'agencies'));
  });

  afterEach(() => {
    rmSync(dataRoot, {recursive: true, force: true});
  });

  function writeReport(report: unknown): void {
    writeFileSync(
      join(dataRoot, 'agencies', 'agency-1.json'),
      JSON.stringify(report),
    );
  }

  it('files a publish under its UTC month', () => {
    expect(archiveSummaryRelPath(NOW)).toBe('archive/2027-02/summary.json');
  });

  it('keeps the agency and line grades from the agency reports', () => {
    writeReport(REPORT);

    expect(buildArchiveSummary(dataRoot, NOW)).toEqual({
      schemaVersion: 1,
      month: '2027-02',
      generatedAt: '2027-02-01T07:30:00.000Z',
      agencies: {
        'agency-1': {
          name: 'Demo Transit',
          grades: {hubsWd: 'A', hubsWe: 'B', floorWd: 'C', floorWe: '—'},
          lines: {
            'line-1': {hubsWd: 'A', hubsWe: 'A', floorWd: 'B', floorWe: 'D'},
          },
        },
      },
    });
  });

  it('builds no summary without agency reports', () => {
    expect(buildArchiveSummary(dataRoot, NOW)).toBeNull();
  });

  it('rejects a report with an unknown grade', () => {
    writeReport({...REPORT, medianHubsWdGrade: 'E'});

    expect(() => buildArchiveSummary(dataRoot, NOW)).toThrow();
  });

  it('writes the summary to a file at its archive path', () => {
    writeReport(REPORT);

    const file = writeArchiveSummaryFile(dataRoot, NOW);

    expect([
      file?.rel,
      JSON.parse(readFileSync(file?.abs ?? '', 'utf8')),
    ]).toEqual([
      'archive/2027-02/summary.json',
      buildArchiveSummary(dataRoot, NOW),
    ]);
  });

  it('is never pruned', () => {
    expect(
      filterPrunableR2Paths([
        'archive/2027-01/summary.json',
        'agencies/stale.json',
      ]),
    ).toEqual(['agencies/stale.json']);
  });
});
