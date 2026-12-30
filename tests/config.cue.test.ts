import {execFileSync} from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig} from '../scripts/load-config.js';
import {REGION_META} from '../src/core/constants.js';
import {CUE_BIN, REPO_ROOT, runCueVetNegative} from './cue-vet-runner.js';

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
    expect(cfg.regionMeta).toEqual(REGION_META);
    expect(Object.keys(cfg.regionMeta)).toHaveLength(22);
    expect(cfg.agencies).toHaveLength(60);
    expect(cfg.feeds.length).toBe(75);
    expect(cfg.regions.length).toBe(22);
    expect(cfg.transfers?.length ?? 0).toBeGreaterThanOrEqual(8);
    expect(existsSync(join(REPO_ROOT, 'config', 'geo', 'places.tsv'))).toBe(
      false,
    );
    expect('cityLocodeMap' in cfg).toBe(false);
    expect(cfg.cityRollupRules).toEqual({
      US: {
        'Brooklyn, NY': 'New York, NY',
        'Manhattan, NY': 'New York, NY',
        'Queens, NY': 'New York, NY',
        'The Bronx, NY': 'New York, NY',
        'Staten Island, NY': 'New York, NY',
      },
      CH: {
        'Zürich, Switzerland': 'Zurich, Switzerland',
        'Genève, Switzerland': 'Geneva, Switzerland',
        'Luzern, Switzerland': 'Lucerne, Switzerland',
      },
      DE: {
        'Frankfurt am Main, Germany': 'Frankfurt, Germany',
        'München, Germany': 'Munich, Germany',
        'Köln, Germany': 'Cologne, Germany',
        'Hannover, Germany': 'Hanover, Germany',
      },
      JP: {
        'Shinagawa-ku, Japan': 'Tokyo, Japan',
        'Setagaya, Japan': 'Tokyo, Japan',
      },
    });
    expect(cfg.countryFallbackCities).toEqual(
      expect.arrayContaining([
        'United States',
        'Canada',
        'Japan',
        'Switzerland',
        'France',
        'Germany',
      ]),
    );
    expect(cfg.feeds.find((f) => f.id === 'ch-sbb')).toMatchObject({
      defaultCity: 'Switzerland',
    });
    expect(cfg.feeds.find((f) => f.id === 'fr-sncf')).toMatchObject({
      defaultCity: 'France',
    });
    expect(cfg.feeds.find((f) => f.id === 'de-fernverkehr')).toMatchObject({
      defaultCity: 'Germany',
    });
    expect(existsSync(join(REPO_ROOT, 'config', 'schema', 'schema.cue'))).toBe(
      true,
    );
    expect(
      existsSync(join(REPO_ROOT, 'config', 'agencies', 'agencies.cue')),
    ).toBe(true);

    expect(existsSync(join(REPO_ROOT, 'config', 'registry'))).toBe(false);
    expect(
      existsSync(join(REPO_ROOT, 'config', 'schema', 'registry.cue')),
    ).toBe(false);
    expect('registryMetros' in cfg).toBe(false);
    expect('registryAgencies' in cfg).toBe(false);

    const agencies = cfg.agencies ?? [];
    const agencyById = new Map(agencies.map((a) => [a.id, a]));
    const feedsByAgency = new Map<string, string[]>();
    for (const a of agencies) {
      expect(a.id).toMatch(/^[a-z0-9-]+$/);
      expect(a.name.trim().length).toBeGreaterThan(0);
      expect(cfg.regionMeta[a.region]).toBeDefined();
      expect(a.websiteUrl).toMatch(/^https?:\/\//);
      expect(a.agencyUrl).toMatch(/^https?:\/\//);
    }
    for (const a of agencies.filter(
      (item) => item.publicCommentUrl !== undefined,
    )) {
      expect(a.publicCommentUrl).toMatch(
        /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/,
      );
    }
    for (const a of agencies.filter(
      (item) => item.publicCommentLabel !== undefined,
    )) {
      expect(a.publicCommentLabel?.trim().length ?? 0).toBeGreaterThan(0);
      expect(a.publicCommentUrl).toBeDefined();
    }
    for (const a of agencies.filter(
      (item) => item.riderAdvocacyUrl !== undefined,
    )) {
      expect(a.riderAdvocacyUrl).toMatch(
        /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/,
      );
      expect(a.riderAdvocacyLabel?.trim().length ?? 0).toBeGreaterThan(0);
    }
    for (const a of agencies.filter(
      (item) => item.riderAdvocacyLabel !== undefined,
    )) {
      expect(a.riderAdvocacyLabel?.trim().length ?? 0).toBeGreaterThan(0);
      expect(a.riderAdvocacyUrl).toBeDefined();
    }

    for (const f of cfg.feeds) {
      expect(f.agency).toMatch(/^[a-z0-9-]+$/);
      expect(agencyById.has(f.agency)).toBe(true);
      const list = feedsByAgency.get(f.agency) ?? [];
      list.push(f.id);
      feedsByAgency.set(f.agency, list);

      expect('operatorGroup' in f).toBe(false);
      expect('agencyName' in f).toBe(false);
      expect('agencyUrl' in f).toBe(false);
      expect('publicCommentUrl' in f).toBe(false);
      expect('publicCommentLabel' in f).toBe(false);
      expect('riderAdvocacyUrl' in f).toBe(false);
      expect('riderAdvocacyLabel' in f).toBe(false);

      expect(f.license.name.trim().length).toBeGreaterThan(0);
      expect(f.license.url).toMatch(/^https?:\/\//);
      expect(f.attributionText.trim().length).toBeGreaterThan(0);
      expect(f.feedKind).toMatch(/^gtfs-static-(regular|supplemented)$/);
      expect(f.coverage.includedSummary.trim().length).toBeGreaterThan(0);
      expect(f.coverage.excludedSummary.trim().length).toBeGreaterThan(0);
      expect(typeof f.coverage.excludesLocalBus).toBe('boolean');
    }
    for (const f of cfg.feeds.filter((item) => item.websiteUrl !== undefined)) {
      expect(f.websiteUrl).toMatch(/^https?:\/\//);
    }

    const multiFeedGroups = Object.fromEntries(
      [...feedsByAgency.entries()]
        .filter(([, ids]) => ids.length > 1)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([agencyId, ids]) => [agencyId, [...ids].sort()]),
    );
    expect(multiFeedGroups).toEqual({
      'la-metro': ['lametro-brt', 'lametro-rail'],
      'mdot-mta': ['marc', 'mdot-bus', 'mdot-lrt', 'mdot-metro'],
      metrolinx: ['go-transit', 'up-express'],
      mta: [
        'lirr',
        'mnr',
        'mta-bus-bronx',
        'mta-bus-brooklyn',
        'mta-bus-company',
        'mta-bus-manhattan',
        'mta-bus-queens',
        'mta-bus-staten-island',
        'mta-subway',
      ],
      septa: ['septa-metro', 'septa-rail'],
      'wmata-rail': ['wmata-bus', 'wmata-rail'],
    });

    const caltrain = cfg.feeds.find((f) => f.id === 'caltrain');
    const bart = cfg.feeds.find((f) => f.id === 'bart');
    const mtaSubway = cfg.feeds.find((f) => f.id === 'mta-subway');
    const amtrak = cfg.feeds.find((f) => f.id === 'amtrak');
    const metra = cfg.feeds.find((f) => f.id === 'metra');
    const muni = cfg.feeds.find((f) => f.id === 'muni');
    const lametroBrt = cfg.feeds.find((f) => f.id === 'lametro-brt');
    expect(caltrain?.railOnly).toBe(true);
    expect(caltrain?.autoIndexRail).toBe(true);
    expect(caltrain?.branding?.collapseKey).toBe('mainline');
    expect(bart?.branding?.stripShortNameSuffixes).toEqual(['-N', '-S']);
    expect(mtaSubway?.branding?.rules?.some((r) => r.key === '6')).toBe(true);
    expect(mtaSubway?.agency).toBe('mta');
    expect(amtrak?.isMultiTimezone).toBe(true);
    expect(amtrak?.defaultServiceClass).toBe('intercity');
    expect(metra?.defaultServiceClass).toBeUndefined();
    expect(metra?.branding?.defaultColor).toBe('#00539B');
    expect(metra?.requiredDisclaimer).toBeTruthy();
    expect(muni?.requiredDisclaimer).toContain(
      'City and County of San Francisco',
    );
    expect(lametroBrt?.brtRouteIdPrefixes).toEqual(['901-', '910-']);

    const majorCivicAgencyIds = [
      'bart',
      'caltrain',
      'muni',
      'vta',
      'mta',
      'cta',
      'metra',
      'mbta',
      'wmata-rail',
      'septa',
      'la-metro',
      'sound-transit',
      'ttc',
    ];
    for (const agencyId of majorCivicAgencyIds) {
      const agency = agencyById.get(agencyId);
      expect(agency).toBeDefined();
      expect(agency?.publicCommentUrl).toMatch(/^https:\/\//);
      expect(agency?.publicCommentLabel?.trim().length ?? 0).toBeGreaterThan(0);
      expect(agency?.riderAdvocacyUrl).toMatch(/^https:\/\//);
      expect(agency?.riderAdvocacyLabel?.trim().length ?? 0).toBeGreaterThan(0);
    }
    const amtrakAgency = agencyById.get('amtrak');
    expect(amtrakAgency?.publicCommentUrl).toBeUndefined();
    expect(amtrakAgency?.publicCommentLabel).toBeUndefined();
    expect(amtrakAgency?.riderAdvocacyUrl).toBe(
      'https://www.railpassengers.org/',
    );
    expect(amtrakAgency?.riderAdvocacyLabel).toBe(
      'Rail Passengers Association',
    );

    const allAliases = new Set(
      cfg.regions.flatMap((r) =>
        r.crosswalks.flatMap((cw) => cw.aliases ?? []),
      ),
    );
    expect(allAliases.has('sf')).toBe(true);
    expect(
      cfg.regions.find((r) => r.region === 'bay-area')?.stationOverrides?.bart
        ?.SFIA?.isFeatured,
    ).toBe(true);
    expect(allAliases.has('4thk')).toBe(true);
    expect(allAliases.has('4036')).toBe(false);
    expect(allAliases.has('broadway')).toBe(false);

    // Verify schema defaults railOnly = *true, autoIndexRail = *true, and excludesLocalBus = *true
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
  agency: "bart"
  name: "Default Probe"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  license: { name: "Open Data", url: "https://example.org/probe/terms" }
  attributionText: "Data provided by Default Probe Transit."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Probe commuter rail."
    excludedSummary: "Local bus routes."
  }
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
        allFeeds: Record<
          string,
          {
            railOnly?: boolean;
            autoIndexRail?: boolean;
            coverage?: {excludesLocalBus?: boolean};
          }
        >;
      };
      expect(exported.allFeeds['default-probe']?.railOnly).toBe(true);
      expect(exported.allFeeds['default-probe']?.autoIndexRail).toBe(true);
      expect(
        exported.allFeeds['default-probe']?.coverage?.excludesLocalBus,
      ).toBe(true);
    } finally {
      rmSync(tempRoot, {recursive: true, force: true});
    }
  });

  it(
    'rejects invalid enums, unknown feed FKs, duplicate stations/trips, merged transfer IDs, self-trips, and alias collisions',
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
          'config/feeds/missing_coverage.cue',
          `package feeds
feeds: "missing-cov": {
  id: "missing-cov"
  file: "missing-cov.zip"
  name: "Missing Cov"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Missing Cov Transit"
  agencyUrl: "https://example.org/cov"
  attributionText: "Data provided by Missing Cov Transit."
  feedKind: "gtfs-static-regular"
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/empty_coverage.cue',
          `package feeds
feeds: "empty-cov": {
  id: "empty-cov"
  file: "empty-cov.zip"
  name: "Empty Cov"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Empty Cov Transit"
  agencyUrl: "https://example.org/cov"
  attributionText: "Data provided by Empty Cov Transit."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: ""
    excludedSummary: "Local bus routes."
  }
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/missing_agency_fk.cue',
          `package feeds
feeds: "missing-agency": {
  id: "missing-agency"
  file: "missing-agency.zip"
  name: "Missing Agency"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  license: { name: "Open Data", url: "https://example.org/cov/terms" }
  attributionText: "Data provided by Missing Agency."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Rail."
    excludedSummary: "Local bus."
  }
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_agency_fk.cue',
          `package feeds
feeds: "bad-agency-fk": {
  id: "bad-agency-fk"
  agency: "nonexistent-agency"
  file: "bad-agency-fk.zip"
  name: "Bad Agency FK"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  license: { name: "Open Data", url: "https://example.org/cov/terms" }
  attributionText: "Data provided by Bad Agency."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Rail."
    excludedSummary: "Local bus."
  }
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/feeds/bad_operator_group.cue',
          `package feeds
feeds: bart: operatorGroup: "BART"
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/agencies/bad_region.cue',
          `package agencies
agencies: "bad-region-agency": {
  id: "bad-region-agency"
  name: "Bad Region Transit"
  region: "mars"
  websiteUrl: "https://example.org/"
  agencyUrl: "https://example.org/dev"
}
`,
        ),
      ).toBe(false);

      for (const [file, body] of [
        [
          'config/feeds/bad_stop_city.cue',
          'package feeds\nfeeds: bart: stopCities: {"ZZ_TEST": ""}\n',
        ],
        [
          'config/feeds/bad_auth_env.cue',
          'package feeds\nfeeds: bart: auth: {envVar: "lowercase_not_allowed", header: "X-API-Key"}\n',
        ],
        [
          'config/feeds/empty_brt_prefix.cue',
          'package feeds\nfeeds: "lametro-brt": brtRouteIdPrefixes: [""]\n',
        ],
        [
          'config/bad_rollup_country.cue',
          'package config\ncityRollupRules: {USA: {"Brooklyn, NY": "New York, NY"}}\n',
        ],
        [
          'config/regions/bad_crosswalk_city.cue',
          'package regions\nregions: "bay-area": crosswalks: [{code: "USSFO-UNMAP", name: "Unmapped City Station", city: "", feedStops: {bart: "EMBR"}}]\n',
        ],
        [
          'config/regions/bad_fallback_crosswalk_city.cue',
          'package regions\nregions: "zurich": crosswalks: [{code: "CHZRH-FBTEST", name: "Fallback City Station", city: "Switzerland", feedStops: {"ch-sbb": "8503000"}}]\n',
        ],
      ]) {
        expect(runCueVetNegative(file, body), file).toBe(false);
      }
    },
  );

  it('rejects single-feed crosswalks and invalid {feed, stop} or stationOverrides references by exact check name', () => {
    const runCueVetError = (
      overlayRelPath: string,
      overlayContent: string,
    ): string => {
      const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-cue-err-'));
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
            encoding: 'utf-8',
            stdio: 'pipe',
          });
          return '';
        } catch (err) {
          const stderr = (err as {stderr?: string}).stderr ?? '';
          return stderr;
        }
      } finally {
        rmSync(tempRoot, {recursive: true, force: true});
      }
    };

    expect(
      runCueVetError(
        'config/regions/japan.cue',
        `package regions
regions: japan: {
  crosswalks: [{
    code: "JPTYO-ONEF"
    name: "Single Feed Crosswalk"
    city: "Tokyo, Japan"
    feedStops: {"toei-rail": "110"}
  }]
  featuredTrips: []
}
`,
      ),
    ).toContain('cw_multifeed');

    expect(
      runCueVetError(
        'config/regions/japan.cue',
        `package regions
regions: japan: {
  crosswalks: []
  featuredTrips: [{
    origin: {feed: "nonexistent-feed", stop: "110"}
    dest: {feed: "toei-rail", stop: "118"}
  }]
}
`,
      ),
    ).toContain('trip_orig_feed');

    expect(
      runCueVetError(
        'config/regions/japan.cue',
        `package regions
regions: japan: {
  crosswalks: []
  featuredTrips: [{
    origin: {feed: "toei-rail", stop: "428"}
    dest: {feed: "toei-rail", stop: "118"}
  }]
}
`,
      ),
    ).toContain('trip_orig_not_alias');

    expect(
      runCueVetError(
        'config/regions/japan.cue',
        `package regions
regions: japan: {
  crosswalks: []
  stationOverrides: "nonexistent-feed": "110": {isFeatured: true}
  featuredTrips: []
}
`,
      ),
    ).toContain('override_feed');

    expect(
      runCueVetError(
        'config/regions/japan.cue',
        `package regions
regions: japan: {
  crosswalks: []
  stationOverrides: "toei-rail": "428": {isFeatured: true}
  featuredTrips: []
}
`,
      ),
    ).toContain('override_not_alias');
  });

  it('removes config/curated and drops dead feed fields while synthesizing id, file, and canonical license', () => {
    const curatedDir = join(REPO_ROOT, 'config', 'curated');
    const feedsDir = join(REPO_ROOT, 'config', 'feeds');
    const feedFiles = readdirSync(feedsDir)
      .filter((f) => f.endsWith('.cue'))
      .sort();
    const deadSourceKeyRe =
      /^\s*"?(?:id|file|defaultLocode|termsUrl|licenseName|attribution|stopLocodes)"?\s*:/m;
    const filesWithDeadKeys = feedFiles.filter((file) =>
      deadSourceKeyRe.test(readFileSync(join(feedsDir, file), 'utf-8')),
    );

    const cfg = loadExportedConfig(REPO_ROOT) as unknown as Record<
      string,
      unknown
    >;
    const feeds = cfg.feeds as Array<Record<string, unknown>>;
    const feedsMissingSynthesized = feeds
      .filter((f) => typeof f.id !== 'string' || f.file !== `${f.id}.zip`)
      .map((f) => f.id);
    const feedsWithDeadExportedFields = feeds
      .filter((f) =>
        [
          'defaultLocode',
          'termsUrl',
          'licenseName',
          'attribution',
          'stopLocodes',
        ].some((k) => k in f),
      )
      .map((f) => f.id);
    const feedsWithoutLicense = feeds
      .filter((f) => {
        const lic = f.license as {name?: string; url?: string} | undefined;
        return !lic?.name || !lic?.url;
      })
      .map((f) => f.id);

    expect(existsSync(curatedDir)).toBe(false);
    expect('curated' in cfg).toBe(false);
    expect(filesWithDeadKeys).toEqual([]);
    expect(feedsMissingSynthesized).toEqual([]);
    expect(feedsWithDeadExportedFields).toEqual([]);
    expect(feedsWithoutLicense).toEqual([]);
  });
});
