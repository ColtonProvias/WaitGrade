import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig, resolveCueBinary} from '../scripts/load-config.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CUE_BIN = resolveCueBinary();

function runCueVetNegative(
  overlayRelPath: string,
  overlayContent: string,
): boolean {
  const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-cue-neg-'));
  try {
    cpSync(join(REPO_ROOT, 'cue.mod'), join(tempRoot, 'cue.mod'), {
      recursive: true,
    });
    cpSync(join(REPO_ROOT, 'config'), join(tempRoot, 'config'), {
      recursive: true,
    });
    writeFileSync(join(tempRoot, overlayRelPath), overlayContent, 'utf-8');
    try {
      execFileSync(CUE_BIN, ['vet', '-c', './config/...'], {
        cwd: tempRoot,
        stdio: 'pipe',
      });
      return true;
    } catch {
      return false;
    }
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
}

describe('CUE configuration validation & deterministic export', () => {
  it('passes cue vet -c across ./config/... and exports canonical config', () => {
    const out = execFileSync(CUE_BIN, ['vet', '-c', './config/...'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    expect(out).toBe('');

    const cfg = loadExportedConfig(REPO_ROOT);
    expect(cfg.targetDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cfg.feeds.length).toBe(47);
    expect(cfg.regions.length).toBe(11);
    expect(cfg.curated.length).toBe(1);
    expect(cfg.transfers?.length ?? 0).toBeGreaterThanOrEqual(8);
    expect(Object.keys(cfg.cityLocodeMap).length).toBeGreaterThanOrEqual(70);
    expect(existsSync(join(REPO_ROOT, 'config', 'schema', 'schema.cue'))).toBe(
      true,
    );

    for (const f of cfg.feeds) {
      expect(f.agencyName).toBeTruthy();
      expect(f.agencyUrl).toMatch(/^https?:\/\//);
      expect(f.termsUrl).toMatch(/^https?:\/\//);
      expect(f.licenseName).toBeTruthy();
      expect(f.attributionText).toBeTruthy();
    }
    const metra = cfg.feeds.find((f) => f.id === 'metra');
    const muni = cfg.feeds.find((f) => f.id === 'muni');
    expect(metra?.requiredDisclaimer).toBeTruthy();
    expect(muni?.requiredDisclaimer).toContain(
      'City and County of San Francisco',
    );

    for (const cur of cfg.curated) {
      expect(cur.datasetName).toBeTruthy();
      expect(cur.sourceKind).toBe('curated-estimate');
      expect(cur.timetableEdition).toBeTruthy();
      expect(cur.disclaimer).toBeTruthy();
    }
  });

  it(
    'rejects invalid enums, unknown feed FKs, duplicate stations, and duplicate featured trips',
    {timeout: 30_000},
    () => {
      expect(
        runCueVetNegative(
          'config/feeds/bad_mode.cue',
          `package feeds
feeds: bad: {
  id: "bad"
  file: "bad.zip"
  name: "Bad"
  mode: "ROCKET"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  railOnly: true
  defaultAllowTransfers: false
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_region.cue',
          `package feeds
feeds: bad: {
  id: "bad"
  file: "bad.zip"
  name: "Bad"
  mode: "RAIL"
  region: "mars"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  railOnly: true
  defaultAllowTransfers: false
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/regions/bad_feed_fk.cue',
          `package regions
regions: "bay-area": crosswalks: [{
  code: "USSFO-ZZZZ"
  name: "Invalid Feed Ref"
  city: "San Francisco, CA"
  feedStops: {nonexistent: "S1"}
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/regions/dup_station.cue',
          `package regions
regions: nyc: crosswalks: [{
  code: "USSFO-MLBR"
  name: "Duplicate Code"
  city: "New York, NY"
  feedStops: {bart: "MLBR"}
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/regions/dup_trip.cue',
          `package regions
regions: nyc: featuredTrips: [{
  origin: "USSFO-MLBR"
  dest: "USSFO-EMBR"
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/transfers/bad_transfer_fk.cue',
          `package transfers
transfers: [{
  fromFeed: "caltrain"
  fromStopId: "san_francisco"
  toFeed: "nonexistent"
  toStopId: "FOO"
  walkMin: 12
  kind: "street-walk"
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_stop_city.cue',
          `package feeds
feeds: bart: stopCities: {
  "ZZ_TEST": "Unmapped City, CA"
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_auth_env.cue',
          `package feeds
feeds: bart: auth: {
  envVar: "lowercase_not_allowed"
  header: "X-API-Key"
}
`,
        ),
      ).toBe(false);
    },
  );
});
