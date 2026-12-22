import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig, resolveCueBinary} from '../scripts/load-config.js';
import {REGION_META} from '../src/core/constants.js';
import {isCanonicalEntityId} from '../src/core/ids.js';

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
    expect(cfg.regionMeta).toEqual(REGION_META);
    expect(Object.keys(cfg.regionMeta)).toHaveLength(12);
    expect(cfg.feeds.length).toBe(47);
    expect(cfg.regions.length).toBe(11);
    expect(cfg.curated.length).toBe(1);
    expect(cfg.transfers?.length ?? 0).toBeGreaterThanOrEqual(8);
    expect(Object.keys(cfg.cityLocodeMap).length).toBeGreaterThanOrEqual(70);
    expect(existsSync(join(REPO_ROOT, 'config', 'schema', 'schema.cue'))).toBe(
      true,
    );

    const registryMetros = cfg.registryMetros ?? [];
    const registryAgencies = cfg.registryAgencies ?? [];
    expect(registryMetros).toHaveLength(Object.keys(cfg.regionMeta).length);
    expect(registryAgencies).toHaveLength(
      cfg.feeds.length + cfg.curated.length,
    );
    expect(registryMetros.map((m) => m.id)).toEqual(
      [...registryMetros.map((m) => m.id)].sort(),
    );
    expect(registryAgencies.map((a) => a.id)).toEqual(
      [...registryAgencies.map((a) => a.id)].sort(),
    );

    const seenRegistryIds = new Set<string>();
    const metroLegacySlugs = new Set<string>();
    for (const m of registryMetros) {
      expect(m.kind).toBe('metro');
      expect(isCanonicalEntityId(m.id)).toBe(true);
      expect(seenRegistryIds.has(m.id)).toBe(false);
      seenRegistryIds.add(m.id);
      for (const alias of m.aliases) {
        if (alias.namespace === 'legacy_slug') {
          metroLegacySlugs.add(alias.value);
        }
      }
    }
    expect(metroLegacySlugs).toEqual(new Set(Object.keys(cfg.regionMeta)));

    const agencyKeys = new Set<string>();
    for (const a of registryAgencies) {
      expect(a.kind).toBe('agency');
      expect(isCanonicalEntityId(a.id)).toBe(true);
      expect(seenRegistryIds.has(a.id)).toBe(false);
      seenRegistryIds.add(a.id);
      for (const alias of a.aliases) {
        if (
          alias.namespace === 'gtfs_feed' ||
          alias.namespace === 'legacy_slug'
        ) {
          agencyKeys.add(alias.value);
        }
      }
    }
    for (const feed of cfg.feeds) {
      expect(agencyKeys.has(feed.id)).toBe(true);
    }
    for (const cur of cfg.curated) {
      expect(agencyKeys.has(cur.id)).toBe(true);
    }

    for (const f of cfg.feeds) {
      expect(f.agencyName.trim().length).toBeGreaterThan(0);
      expect(f.agencyUrl).toMatch(/^https?:\/\//);
      expect(f.termsUrl).toMatch(/^https?:\/\//);
      expect(f.licenseName.trim().length).toBeGreaterThan(0);
      expect(f.attributionText.trim().length).toBeGreaterThan(0);
      expect(f.feedKind).toMatch(/^gtfs-static-(regular|supplemented)$/);
      if (f.websiteUrl !== undefined) {
        expect(f.websiteUrl).toMatch(/^https?:\/\//);
      }
      if (f.publicCommentUrl !== undefined) {
        expect(f.publicCommentUrl).toMatch(
          /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/,
        );
      }
      if (f.publicCommentLabel !== undefined) {
        expect(f.publicCommentLabel.trim().length).toBeGreaterThan(0);
        expect(f.publicCommentUrl).toBeDefined();
      }
      if (f.riderAdvocacyUrl !== undefined) {
        expect(f.riderAdvocacyUrl).toMatch(
          /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/,
        );
        expect(f.riderAdvocacyLabel?.trim().length ?? 0).toBeGreaterThan(0);
      }
      if (f.riderAdvocacyLabel !== undefined) {
        expect(f.riderAdvocacyLabel.trim().length).toBeGreaterThan(0);
        expect(f.riderAdvocacyUrl).toBeDefined();
      }
      expect(f.coverage.includedSummary.trim().length).toBeGreaterThan(0);
      expect(f.coverage.excludedSummary.trim().length).toBeGreaterThan(0);
      expect(typeof f.coverage.excludesLocalBus).toBe('boolean');
    }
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
    expect(mtaSubway?.operatorGroup).toBe('MTA');
    expect(amtrak?.isMultiTimezone).toBe(true);
    expect(amtrak?.defaultServiceClass).toBe('intercity');
    expect(metra?.defaultServiceClass).toBeUndefined();
    expect(metra?.branding?.defaultColor).toBe('#00539B');
    expect(metra?.requiredDisclaimer).toBeTruthy();
    expect(muni?.requiredDisclaimer).toContain(
      'City and County of San Francisco',
    );
    expect(lametroBrt?.brtRouteIdPrefixes).toEqual(['901-', '910-']);

    const majorCivicFeedIds = [
      'bart',
      'caltrain',
      'muni',
      'vta',
      'mta-subway',
      'lirr',
      'mnr',
      'cta',
      'metra',
      'mbta',
      'wmata-rail',
      'septa-metro',
      'septa-rail',
      'lametro-rail',
      'lametro-brt',
      'sound-transit',
      'ttc',
    ];
    for (const feedId of majorCivicFeedIds) {
      const feed = cfg.feeds.find((f) => f.id === feedId);
      expect(feed).toBeDefined();
      expect(feed?.publicCommentUrl).toMatch(/^https:\/\//);
      expect(feed?.publicCommentLabel?.trim().length ?? 0).toBeGreaterThan(0);
      expect(feed?.riderAdvocacyUrl).toMatch(/^https:\/\//);
      expect(feed?.riderAdvocacyLabel?.trim().length ?? 0).toBeGreaterThan(0);
    }
    expect(amtrak?.publicCommentUrl).toBeUndefined();
    expect(amtrak?.publicCommentLabel).toBeUndefined();
    expect(amtrak?.riderAdvocacyUrl).toBe('https://www.railpassengers.org/');
    expect(amtrak?.riderAdvocacyLabel).toBe('Rail Passengers Association');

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
      expect(cur.id.trim().length).toBeGreaterThan(0);
      expect(cur.datasetName.trim().length).toBeGreaterThan(0);
      expect(cur.agencyName.trim().length).toBeGreaterThan(0);
      expect(cur.sourceKind).toBe('curated-estimate');
      expect(cur.timetableEdition.trim().length).toBeGreaterThan(0);
      expect(cur.sourceUrl).toMatch(/^https?:\/\//);
      expect(cur.scopeNote.trim().length).toBeGreaterThan(0);
      expect(cur.disclaimer.trim().length).toBeGreaterThan(0);
      expect(cur.coverage.includedSummary.trim().length).toBeGreaterThan(0);
      expect(cur.coverage.excludedSummary.trim().length).toBeGreaterThan(0);
      expect(typeof cur.coverage.excludesLocalBus).toBe('boolean');
    }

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
  id: "default-probe"
  file: "default-probe.zip"
  name: "Default Probe"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Default Probe Transit"
  agencyUrl: "https://example.org/probe"
  termsUrl: "https://example.org/probe/terms"
  licenseName: "Open Data"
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
  agencyName: "Bad Curated Rail"
  sourceKind: "curated-estimate"
  timetableEdition: "2026"
  sourceUrl: "https://example.com"
  scopeNote: "test"
  disclaimer: "test"
  coverage: {
    includedSummary: "Test"
    excludedSummary: "Other"
  }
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
          'config/feeds/missing_coverage.cue',
          `package feeds
feeds: "missing-cov": {
  id: "missing-cov"
  file: "missing-cov.zip"
  name: "Missing Cov"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Missing Cov Transit"
  agencyUrl: "https://example.org/cov"
  termsUrl: "https://example.org/cov/terms"
  licenseName: "Open Data"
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
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Empty Cov Transit"
  agencyUrl: "https://example.org/cov"
  termsUrl: "https://example.org/cov/terms"
  licenseName: "Open Data"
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
          'config/feeds/missing_agency_name.cue',
          `package feeds
feeds: "missing-agency": {
  id: "missing-agency"
  file: "missing-agency.zip"
  name: "Missing Agency"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyUrl: "https://example.org/cov"
  termsUrl: "https://example.org/cov/terms"
  licenseName: "Open Data"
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

      expect(
        runCueVetNegative(
          'config/feeds/empty_brt_prefix.cue',
          `package feeds
feeds: "lametro-brt": brtRouteIdPrefixes: [""]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/dup_locode.cue',
          `package config
cityLocodeMap: {
  "Duplicate Probe, CA": "USSFO"
}
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/regions/bad_crosswalk_city.cue',
          `package regions
regions: "bay-area": crosswalks: [{
  code: "USSFO-UNMAP"
  name: "Unmapped City Station"
  city: "Unmapped City, CA"
  feedStops: {bart: "EMBR"}
}]
`,
        ),
      ).toBe(false);

      expect(
        runCueVetNegative(
          'config/curated/bad_curated_city.cue',
          `package curated
curated: "bad-city-curated": {
  id: "bad-city-curated"
  datasetName: "Bad City Curated"
  agencyName: "Bad City Rail"
  sourceKind: "curated-estimate"
  timetableEdition: "2026"
  sourceUrl: "https://example.com"
  scopeNote: "test"
  disclaimer: "test"
  coverage: {
    includedSummary: "Test"
    excludedSummary: "Other"
  }
  region: "japan"
  stations: [{
    code: "JPTYO-UNMAP"
    name: "Unmapped City Station"
    city: "Atlantis, JP"
    region: "japan"
    isFeatured: false
    weekdayTrips: 10
    sampleDates: {Curated: "2026"}
    services: [{slug: "shinkansen", name: "Shinkansen", mode: "HSR"}]
    bestByTier: {Urban: null, Regional: null, "Inter-City": null, "Long-Distance": null}
    destinations: []
  }]
}
`,
        ),
      ).toBe(false);
    },
  );

  it(
    'rejects invalid civic submission URLs and unpaired civic labels',
    {timeout: 30_000},
    () => {
      function makeCivicProbeFeed(id: string, extraLines: string): string {
        return `package feeds
feeds: "${id}": {
  id: "${id}"
  file: "${id}.zip"
  name: "Civic Probe"
  mode: "RAIL"
  region: "bay-area"
  defaultCity: "San Francisco, CA"
  defaultLocode: "USSFO"
  tzOffsetMin: -480
  defaultAllowTransfers: false
  agencyName: "Civic Probe Transit"
  agencyUrl: "https://example.org/probe"
  termsUrl: "https://example.org/probe/terms"
  licenseName: "Open Data"
  attributionText: "Data provided by Civic Probe Transit."
  feedKind: "gtfs-static-regular"
  coverage: {
    includedSummary: "Probe rail."
    excludedSummary: "Local bus."
  }
  ${extraLines}
}
`;
      }

      // Sanity check: valid publicCommentUrl without label is permitted
      expect(
        runCueVetNegative(
          'config/feeds/civic_ok_comment_only.cue',
          makeCivicProbeFeed(
            'civic-ok-comment-only',
            'publicCommentUrl: "https://example.org/comment"',
          ),
        ),
      ).toBe(true);

      // Reject http:// scheme
      expect(
        runCueVetNegative(
          'config/feeds/civic_http_comment.cue',
          makeCivicProbeFeed(
            'civic-http-comment',
            'publicCommentUrl: "http://example.org/comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_http_advocacy.cue',
          makeCivicProbeFeed(
            'civic-http-advocacy',
            `riderAdvocacyUrl: "http://example.org/advocacy"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      // Reject javascript: scheme
      expect(
        runCueVetNegative(
          'config/feeds/civic_js_comment.cue',
          makeCivicProbeFeed(
            'civic-js-comment',
            'publicCommentUrl: "javascript:alert(1)"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_js_advocacy.cue',
          makeCivicProbeFeed(
            'civic-js-advocacy',
            `riderAdvocacyUrl: "javascript:void(0)"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      // Reject URLs containing whitespace
      expect(
        runCueVetNegative(
          'config/feeds/civic_ws_comment.cue',
          makeCivicProbeFeed(
            'civic-ws-comment',
            'publicCommentUrl: "https://example.org/public comment"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_ws_advocacy.cue',
          makeCivicProbeFeed(
            'civic-ws-advocacy',
            `riderAdvocacyUrl: "https://example.org/riders union"
  riderAdvocacyLabel: "Example Riders"`,
          ),
        ),
      ).toBe(false);

      // Reject unpaired civic fields
      expect(
        runCueVetNegative(
          'config/feeds/civic_adv_url_without_label.cue',
          makeCivicProbeFeed(
            'civic-adv-url-only',
            'riderAdvocacyUrl: "https://example.org/advocacy"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_adv_label_without_url.cue',
          makeCivicProbeFeed(
            'civic-adv-label-only',
            'riderAdvocacyLabel: "Example Riders"',
          ),
        ),
      ).toBe(false);
      expect(
        runCueVetNegative(
          'config/feeds/civic_comment_label_without_url.cue',
          makeCivicProbeFeed(
            'civic-comment-label-only',
            'publicCommentLabel: "Board Public Comment"',
          ),
        ),
      ).toBe(false);
    },
  );
});
