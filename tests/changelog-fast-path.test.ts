import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {diffSnapshotDirs} from '../scripts/changelog-diff.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, {recursive: true, force: true});
  }
});

describe('diffSnapshotDirs prevDir === nextDir fast-path', () => {
  it('prunes expired 7-day buckets without reading trips/, stations/, or feed-routes.json', async () => {
    const dir = makeTempDir('waitgrade-changelog-fast-');
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({
        generatedAt: '2026-12-20T00:00:00.000Z',
        specVersion: '0.4',
        feedMeta: {
          bart: {
            name: 'BART',
            dates: {
              weekday: '2026-12-16',
              saturday: '2026-12-19',
              sunday: '2026-12-20',
            },
            stopCount: 50,
            tripCount: 1000,
          },
        },
        stations: [],
        featuredTrips: [],
      }),
    );
    writeFileSync(
      join(dir, 'changelog.json'),
      JSON.stringify({
        schemaVersion: 1,
        specVersion: '0.4',
        lastCheckedAt: '2026-12-20T00:00:00.000Z',
        lastChangedAt: '2026-12-10T00:00:00.000Z',
        feedsCheckedCount: 1,
        quietUpdatesCount: 0,
        windowDays: 7,
        summary: {
          upgrades: 1,
          downgrades: 0,
          headwayShifts: 0,
          coverageChanges: 0,
          feedRefreshes: 0,
          feedErrors: 0,
          activeFeedIds: ['bart'],
        },
        days: [
          {
            date: '2026-12-10',
            updatedAt: '2026-12-10T00:00:00.000Z',
            triggers: ['upstream-gtfs'],
            totals: {
              upgrades: 1,
              downgrades: 0,
              headwayShifts: 0,
              coverageChanges: 0,
              feedRefreshes: 0,
              feedErrors: 0,
            },
            corridorChanges: [],
            stationChanges: [
              {
                id: 'station:EMBR:wd',
                tier: 1,
                kind: 'grade-up',
                code: 'EMBR',
                slug: 'ussfo-embr',
                name: 'Embarcadero',
                city: 'San Francisco',
                distanceTier: 'local',
                feedIds: ['bart'],
                services: ['BART'],
                modes: ['METRO'],
                period: 'wd',
                driverDay: 'weekday',
                before: 'B',
                after: 'A',
                prevHEff: 12,
                nextHEff: 8,
                deltaHEff: -4,
                trigger: 'upstream-gtfs',
                date: '2026-12-10',
              },
            ],
            lineChanges: [],
            feedRefreshes: [],
          },
        ],
        recentHighlights: [],
        recentChangedSlugs: {stations: {}, trips: {}},
      }),
    );
    // Deliberately plant a directory at feed-routes.json to prove the fast-path never reads it.
    mkdirSync(join(dir, 'feed-routes.json'));

    const canonicalPass = await diffSnapshotDirs({
      prevDir: dir,
      nextDir: dir,
      nowIso: '2026-12-15T12:00:00.000Z',
    });
    expect(canonicalPass.hasNewMaterialEntries).toBe(false);
    expect(canonicalPass.changelog.days).toHaveLength(1);
    expect(canonicalPass.changelog.feedsCheckedCount).toBe(1);

    // Persisting canonical changelog.json makes subsequent in-window 0-change runs report daysChanged=false.
    writeFileSync(
      join(dir, 'changelog.json'),
      JSON.stringify(canonicalPass.changelog),
    );
    const withinWindow = await diffSnapshotDirs({
      prevDir: dir,
      nextDir: dir,
      nowIso: '2026-12-16T12:00:00.000Z',
    });
    expect(withinWindow.hasNewMaterialEntries).toBe(false);
    expect(withinWindow.daysChanged).toBe(false);
    expect(withinWindow.changelog.days).toHaveLength(1);
    expect(withinWindow.changelog.lastCheckedAt).toBe(
      '2026-12-16T12:00:00.000Z',
    );

    const rolledOver = await diffSnapshotDirs({
      prevDir: dir,
      nextDir: dir,
      nowIso: '2026-12-18T12:00:00.000Z',
    });
    expect(rolledOver.hasNewMaterialEntries).toBe(false);
    expect(rolledOver.daysChanged).toBe(true);
    expect(rolledOver.changelog.days).toHaveLength(0);
    expect(rolledOver.changelog.lastCheckedAt).toBe('2026-12-18T12:00:00.000Z');
  });
});
