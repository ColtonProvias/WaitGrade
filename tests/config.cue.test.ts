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
    const caltrain = cfg.feeds.find((f) => f.id === 'caltrain');
    const bart = cfg.feeds.find((f) => f.id === 'bart');
    const mtaSubway = cfg.feeds.find((f) => f.id === 'mta-subway');
    const amtrak = cfg.feeds.find((f) => f.id === 'amtrak');
    const metra = cfg.feeds.find((f) => f.id === 'metra');
    const muni = cfg.feeds.find((f) => f.id === 'muni');
    expect(caltrain?.railOnly).toBe(true);
    expect(caltrain?.autoIndexRail).toBe(true);
    expect(caltrain?.branding?.collapseKey).toBe('mainline');
    expect(bart?.branding?.stripShortNameSuffixes).toEqual(['-N', '-S']);
    expect(mtaSubway?.branding?.rules?.some((r) => r.key === '6')).toBe(true);
    expect(amtrak?.isMultiTimezone).toBe(true);
    expect(amtrak?.defaultServiceClass).toBe('intercity');
    expect(metra?.defaultServiceClass).toBeUndefined();
    expect(metra?.branding?.defaultColor).toBe('#00539B');
    expect(metra?.requiredDisclaimer).toBeTruthy();
    expect(muni?.requiredDisclaimer).toContain(
      'City and County of San Francisco',
    );

    const allAliases = new Set(
      cfg.regions.flatMap((r) =>
        r.crosswalks.flatMap((cw) => cw.aliases ?? []),
      ),
    );
    expect(allAliases.has('sf')).toBe(true);
    expect(allAliases.has('sfo')).toBe(true);
    expect(allAliases.has('4thk')).toBe(true);
    expect(allAliases.has('4036')).toBe(false);
    expect(allAliases.has('broadway')).toBe(false);

    for (const cur of cfg.curated) {
      expect(cur.datasetName).toBeTruthy();
      expect(cur.sourceKind).toBe('curated-estimate');
      expect(cur.timetableEdition).toBeTruthy();
      expect(cur.disclaimer).toBeTruthy();
    }

    // Verify schema defaults railOnly = *true and autoIndexRail = *true when omitted
    const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-cue-defaults-'));
    try {
      cpSync(join(REPO_ROOT, 'cue.mod'), join(tempRoot, 'cue.mod'), {
        recursive: true,
      });
      cpSync(join(REPO_ROOT, 'config'), join(tempRoot, 'config'), {
        recursive: true,
      });
      writeFileSync(
        join(tempRoot, 'config', 'feeds', 'default_probe.cue'),
        `package feeds
feeds: "default-probe": {
  id: "default-probe"
  file: "default-probe.zip"
  name: "Default Probe"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
}
`,
        'utf-8',
      );
      const exported = JSON.parse(
        execFileSync(CUE_BIN, ['export', './config'], {
          cwd: tempRoot,
          encoding: 'utf-8',
          stdio: 'pipe',
        }),
      ) as {
        allFeeds: Record<string, {railOnly?: boolean; autoIndexRail?: boolean}>;
      };
      expect(exported.allFeeds['default-probe']?.railOnly).toBe(true);
      expect(exported.allFeeds['default-probe']?.autoIndexRail).toBe(true);
    } finally {
      rmSync(tempRoot, {recursive: true, force: true});
    }
  });

  it(
    'rejects invalid enums, unknown feed FKs, duplicate stations/trips, defaultLocode mismatches, merged transfer IDs, self-trips, alias collisions, and bogus curated operators',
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
  tzOffsetMin: -480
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
  tzOffsetMin: -480
  railOnly: true
  defaultAllowTransfers: false
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_default_locode.cue',
          `package feeds
feeds: "bad-locode": {
  id: "bad-locode"
  file: "bad.zip"
  name: "Bad Locode"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSJC"
  tzOffsetMin: -480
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
          'config/regions/alias_collides_canon.cue',
          `package regions
regions: "bay-area": crosswalks: [{
  code: "USSFO-ZZ99"
  name: "Alias Collides Canon"
  city: "San Francisco, CA"
  aliases: ["USSFO-MLBR"]
  feedStops: {bart: "EMBR"}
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
          'config/regions/self_trip.cue',
          `package regions
regions: nyc: featuredTrips: [{
  origin: "USNYC-TSQ"
  dest: "USNYC-TSQ"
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
          'config/transfers/bad_merged_stop.cue',
          `package transfers
transfers: [{
  fromFeed: "ttc"
  fromStopId: "13816"
  toFeed: "up-express"
  toStopId: "UN"
  walkMin: 5
  kind: "in-station"
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/curated/bad_op_slug.cue',
          `package curated
curated: "bad-curated": {
  id: "bad-curated"
  datasetName: "Bad Curated"
  sourceKind: "curated-estimate"
  timetableEdition: "2026"
  sourceUrl: "https://example.com"
  scopeNote: "test"
  disclaimer: "test"
  region: "japan"
  stations: [{
    code: "JPTYO-BAD"
    name: "Bad Station"
    city: "Tokyo, Japan"
    region: "japan"
    isFeatured: false
    weekdayTrips: 10
    sampleDates: {Curated: "2026"}
    services: [{slug: "shinkansen", name: "Shinkansen", mode: "HSR"}]
    bestByTier: {Urban: null, Regional: null, "Inter-City": null, "Long-Distance": null}
    destinations: [{
      destSlug: "jposa-sos"
      destName: "Shin-Osaka"
      distanceKm: 500
      tier: "Inter-City"
      durMin: 150
      operator: "Bogus"
      operatorSlug: "bogus-op"
      mode: "HSR"
      wdGrade: "A"
      wdHEff: 10
      weGrade: "A"
      weHEff: 10
      wdCount: 100
      weCount: 100
      isPartWeek: false
    }]
  }]
}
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
