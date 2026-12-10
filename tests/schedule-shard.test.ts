import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  evaluatePairFromShard,
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import type {
  FeedScheduleShard,
  SiteIndex,
  StationHubSnapshot,
} from '../src/core/types.js';

const DATA_ROOT = path.resolve(process.cwd(), 'public/data/v1');

function assertDefined<T>(val: T | null | undefined, label = 'value'): T {
  if (val === null || val === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return val;
}

function requireStation(
  index: SiteIndex,
  slug: string,
): SiteIndex['stations'][number] {
  const lower = slug.toLowerCase();
  return assertDefined(
    index.stations.find(
      (s) =>
        s.slug === slug ||
        s.code.toLowerCase() === lower ||
        s.aliases?.includes(slug),
    ),
    `station ${slug}`,
  );
}

function requireFeedStop(
  station: SiteIndex['stations'][number],
  feedId: string,
): string | string[] {
  return assertDefined(
    station.feedStops?.[feedId],
    `${station.slug}.feedStops.${feedId}`,
  );
}

function loadIndex(): SiteIndex {
  return JSON.parse(
    fs.readFileSync(path.join(DATA_ROOT, 'index.json'), 'utf8'),
  ) as SiteIndex;
}

function loadShard(feedId: string): FeedScheduleShard {
  return JSON.parse(
    fs.readFileSync(
      path.join(DATA_ROOT, 'feeds', `${feedId}.schedule.json`),
      'utf8',
    ),
  ) as FeedScheduleShard;
}

const CI_TIMING_SCALE = process.env.CI ? 2.5 : 1;

function measureWarmMedianMs<T>(
  fn: () => T,
  warmups = 8,
  runs = 5,
): {value: T; medianMs: number} {
  let value = fn();
  for (let i = 1; i < warmups; i++) {
    value = fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    value = fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return {value, medianMs: samples[Math.floor(samples.length / 2)]};
}

describe.skipIf(!fs.existsSync(path.join(DATA_ROOT, 'index.json')))(
  'Full-network schedule shards & on-demand evaluation',
  () => {
    it('indexes >= 1500 stations across NYC, Chicago & Bay Area and emits all 13 feed schedule shards', () => {
      const index = loadIndex();
      expect(index.stations.length).toBeGreaterThanOrEqual(1500);

      const byRegion: Record<string, number> = {};
      for (const s of index.stations) {
        const r = s.region ?? 'unknown';
        byRegion[r] = (byRegion[r] ?? 0) + 1;
      }
      expect(byRegion.nyc ?? 0).toBeGreaterThanOrEqual(500);
      expect(byRegion.chicago ?? 0).toBeGreaterThanOrEqual(300);
      expect(byRegion['bay-area'] ?? 0).toBeGreaterThanOrEqual(250);
      expect(byRegion.national ?? 0).toBeGreaterThanOrEqual(400);
      expect(byRegion.japan ?? 0).toBeGreaterThanOrEqual(2);

      const expectedFeeds = [
        'bart',
        'caltrain',
        'vta',
        'muni',
        'smart',
        'mta-subway',
        'lirr',
        'mnr',
        'njt-rail',
        'path',
        'cta',
        'metra',
        'amtrak',
      ];
      for (const feedId of expectedFeeds) {
        const shardPath = path.join(
          DATA_ROOT,
          'feeds',
          `${feedId}.schedule.json`,
        );
        expect(fs.existsSync(shardPath)).toBe(true);
        const shard = loadShard(feedId);
        expect(shard.stops.length).toBeGreaterThanOrEqual(13);
        expect(shard.patterns.length).toBeGreaterThanOrEqual(2);
        expect(shard.weekday.length).toBeGreaterThanOrEqual(40);
        expect(shard.saturday.length).toBeGreaterThanOrEqual(20);
        expect(shard.sunday.length).toBeGreaterThanOrEqual(20);
      }
    });

    it('evaluates non-preset Caltrain pair redwood-city -> mountain-view accurately', () => {
      const caltrain = loadShard('caltrain');
      const index = loadIndex();
      const orig = requireStation(index, 'redwood-city');
      const dest = requireStation(index, 'mountain-view');
      expect(orig).toBeTruthy();
      expect(dest).toBeTruthy();

      const {value: pairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluatePairFromShard(
          caltrain,
          requireFeedStop(orig, 'caltrain'),
          requireFeedStop(dest, 'caltrain'),
        ),
      );

      expect(pairRaw).not.toBeNull();
      const pair = assertDefined(pairRaw, 'redwood-city -> mountain-view');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(pair.distanceKm).toBeGreaterThan(12);
      expect(pair.distanceKm).toBeLessThan(25);
      expect(pair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(20);
      expect(pair.weekday.evalWithTransfers.hEff).not.toBeNull();
      expect(['A', 'B', 'C', 'D', 'F']).toContain(pair.summary.weekdayGrade);
    });

    it('evaluates non-preset BART transfer pair powell-street -> macarthur fast (warm)', () => {
      const bart = loadShard('bart');
      const index = loadIndex();
      const orig = requireStation(index, 'powell-street');
      const dest = requireStation(index, 'macarthur');
      expect(orig.feedStops?.bart).toBe('POWL');
      expect(dest.feedStops?.bart).toBe('MCAR');

      // Warm JIT across transfer branch, then measure median steady-state latency
      const {value: pairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluatePairFromShard(bart, 'POWL', 'MCAR'),
      );

      expect(pairRaw).not.toBeNull();
      const pair = assertDefined(pairRaw, 'powell-street -> macarthur');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(pair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(40);
      expect(pair.sunday.evalWithTransfers.countRaw).toBeGreaterThan(20);
      expect(pair.summary.weekdayHEff).not.toBeNull();
      expect(pair.summary.weekendHEff).not.toBeNull();
    });

    it('evaluates multi-tier Amtrak NEC pair newark -> philadelphia-30th with distinct service tiers', () => {
      const amtrak = loadShard('amtrak');
      const index = loadIndex();
      const orig = requireStation(index, 'newark');
      const dest = requireStation(index, 'philadelphia-30th');
      expect(orig.feedStops?.amtrak).toBe('NWK');
      expect(dest.feedStops?.amtrak).toBe('PHL');

      const tripRaw = evaluateTripAcrossShards({
        originSlug: orig.slug,
        originName: orig.name,
        destSlug: dest.slug,
        destName: dest.name,
        shardEntries: [{shard: amtrak, origStopId: 'NWK', destStopId: 'PHL'}],
      });

      expect(tripRaw).not.toBeNull();
      const trip = assertDefined(tripRaw, 'newark -> philadelphia-30th');
      expect(trip.tiers.length).toBeGreaterThanOrEqual(2);
      const tierNames = trip.tiers.map((t) => t.name);
      expect(tierNames).toContain('Northeast Regional');
      expect(tierNames).toContain('Acela');
      expect(trip.combined.summary.weekdayHEff).not.toBeNull();
    });

    it('evaluates multi-feed merged pair mountain-view -> san-jose-diridon across Caltrain + VTA Rail', () => {
      const caltrain = loadShard('caltrain');
      const vta = loadShard('vta');
      const index = loadIndex();
      const orig = requireStation(index, 'mountain-view');
      const dest = requireStation(index, 'san-jose-diridon');

      const tripRaw = evaluateTripAcrossShards({
        originSlug: orig.slug,
        originName: orig.name,
        destSlug: dest.slug,
        destName: dest.name,
        shardEntries: [
          {
            shard: caltrain,
            origStopId: requireFeedStop(orig, 'caltrain'),
            destStopId: requireFeedStop(dest, 'caltrain'),
          },
          {
            shard: vta,
            origStopId: requireFeedStop(orig, 'vta'),
            destStopId: requireFeedStop(dest, 'vta'),
          },
        ],
      });

      expect(tripRaw).not.toBeNull();
      const trip = assertDefined(tripRaw, 'mountain-view -> san-jose-diridon');
      expect(trip.combined.name).toBe('Best route');
      expect(trip.operators).toEqual(['Caltrain', 'VTA']);
      expect(trip.tiers.length).toBeGreaterThanOrEqual(2);
      expect(
        trip.tiers.some((t) =>
          /caltrain|express|limited|local/i.test(`${t.name} ${t.tagline}`),
        ),
      ).toBe(true);
      expect(
        trip.tiers.some((t) => /vta/i.test(`${t.name} ${t.tagline}`)),
      ).toBe(true);
      expect(trip.tiers.every((t) => t.weekday.countRaw > 0)).toBe(true);
      expect(trip.combined.weekday.countRaw).toBeGreaterThanOrEqual(45);
      expect(trip.combined.weekday.countRaw).toBeGreaterThanOrEqual(
        Math.min(...trip.tiers.map((t) => t.weekday.countRaw)),
      );

      const amtrak = loadShard('amtrak');
      const scOrig = requireStation(index, 'santa-clara');
      const scTripRaw = evaluateTripAcrossShards({
        originSlug: scOrig.slug,
        originName: scOrig.name,
        destSlug: dest.slug,
        destName: dest.name,
        shardEntries: [
          {
            shard: caltrain,
            origStopId: requireFeedStop(scOrig, 'caltrain'),
            destStopId: requireFeedStop(dest, 'caltrain'),
          },
          {
            shard: amtrak,
            origStopId: requireFeedStop(scOrig, 'amtrak'),
            destStopId: requireFeedStop(dest, 'amtrak'),
          },
        ],
      });
      expect(scTripRaw).not.toBeNull();
      const scTrip = assertDefined(
        scTripRaw,
        'santa-clara -> san-jose-diridon',
      );
      expect(scTrip.combined.name).toBe('Best route');
      expect(scTrip.operators).toEqual(['Caltrain', 'Amtrak']);
      expect(scTrip.tiers.length).toBeGreaterThanOrEqual(2);
      expect(
        scTrip.tiers.some((t) =>
          /caltrain|express|limited|local/i.test(`${t.name} ${t.tagline}`),
        ),
      ).toBe(true);
      expect(
        scTrip.tiers.some((t) => /amtrak/i.test(`${t.name} ${t.tagline}`)),
      ).toBe(true);
      expect(scTrip.combined.weekday.countRaw).toBeGreaterThan(
        Math.min(...scTrip.tiers.map((t) => t.weekday.countRaw)),
      );
    });

    it('builds non-preset station hub snapshots on demand', () => {
      const caltrain = loadShard('caltrain');
      const amtrak = loadShard('amtrak');

      const redwoodHub = evaluateStationHubFromShards({
        slug: 'ussjc-rdw',
        code: 'USSJC-RDW',
        name: 'Redwood City',
        location: 'Redwood City, CA',
        city: 'Redwood City, CA',
        citySlug: 'redwood-city-ca',
        shardEntries: [{shard: caltrain, stopId: 'redwood_city'}],
      });
      expect(redwoodHub.code).toBe('USSJC-RDW');
      expect(redwoodHub.citySlug).toBe('redwood-city-ca');
      expect(redwoodHub.destinations.length).toBeGreaterThan(8);
      expect(
        redwoodHub.destinations.some((d) => d.destSlug === 'ussjc-mtv'),
      ).toBe(true);

      const newarkHub = evaluateStationHubFromShards({
        slug: 'usnwk-nwk',
        code: 'USNWK-NWK',
        name: 'Newark',
        location: 'Newark, NJ',
        city: 'Newark, NJ',
        citySlug: 'newark-nj',
        shardEntries: [{shard: amtrak, stopId: 'NWK'}],
      });
      expect(newarkHub.destinations.length).toBeGreaterThan(5);
      expect(
        newarkHub.destinations.some((d) => d.destSlug === 'usphl-phl'),
      ).toBe(true);
    });

    it('evaluates NYC corridors (MTA Subway 24/7 fast warm, Metro-North, Amtrak+NJT, PATH)', () => {
      const index = loadIndex();
      const mta = loadShard('mta-subway');
      const mnr = loadShard('mnr');
      const njt = loadShard('njt-rail');
      const pathShard = loadShard('path');
      const amtrak = loadShard('amtrak');

      const timesSq = requireStation(index, 'times-sq-42-st');
      const unionSq = requireStation(index, '14-st-union-sq');
      expect(timesSq.feedStops?.['mta-subway']).toBe('127');
      expect(unionSq.feedStops?.['mta-subway']).toBe('635');

      const {value: subPairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluatePairFromShard(mta, '127', '635'),
      );

      expect(subPairRaw).not.toBeNull();
      const subPair = assertDefined(subPairRaw, 'times-sq -> union-sq');
      expect(dtMs).toBeLessThan(45 * CI_TIMING_SCALE);
      expect(subPair.weekday.evalWithTransfers.is247).toBe(true);
      expect(subPair.summary.weekdayGrade).toBe('A★');
      expect(subPair.summary.weekendGrade).toBe('B★');
      expect(subPair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(400);

      const gct = requireStation(index, 'grand-central');
      const stamford = requireStation(index, 'stamford');
      const mnrPairRaw = evaluatePairFromShard(
        mnr,
        requireFeedStop(gct, 'mnr'),
        requireFeedStop(stamford, 'mnr'),
      );
      expect(mnrPairRaw).not.toBeNull();
      const mnrPair = assertDefined(mnrPairRaw, 'gct -> stamford');
      expect(mnrPair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(50);
      expect(mnrPair.saturday.evalWithTransfers.countRaw).toBeGreaterThan(40);

      const nyp = requireStation(index, 'ny-moynihan');
      const nwk = requireStation(index, 'newark');
      const nypNwkRaw = evaluateTripAcrossShards({
        originSlug: nyp.slug,
        originName: nyp.name,
        destSlug: nwk.slug,
        destName: nwk.name,
        shardEntries: [
          {
            shard: amtrak,
            origStopId: requireFeedStop(nyp, 'amtrak'),
            destStopId: requireFeedStop(nwk, 'amtrak'),
          },
          {
            shard: njt,
            origStopId: requireFeedStop(nyp, 'njt-rail'),
            destStopId: requireFeedStop(nwk, 'njt-rail'),
          },
        ],
      });
      expect(nypNwkRaw).not.toBeNull();
      const nypNwk = assertDefined(nypNwkRaw, 'nyp -> newark');
      expect(nypNwk.operators).toContain('Amtrak');
      expect(nypNwk.operators).toContain('NJ Transit Rail');
      expect(nypNwk.tiers.length).toBeGreaterThanOrEqual(3);
      expect(nypNwk.combined.weekday.countRaw).toBeGreaterThan(120);

      const wtc = requireStation(index, 'world-trade-center');
      const pathPairRaw = evaluatePairFromShard(
        pathShard,
        requireFeedStop(wtc, 'path'),
        requireFeedStop(nwk, 'path'),
      );
      expect(pathPairRaw).not.toBeNull();
      const pathPair = assertDefined(pathPairRaw, 'wtc -> newark');
      expect(pathPair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(80);
    });

    it('evaluates Chicago corridors (CTA fast warm, Purple+Red Howard transfer, Metra+Amtrak)', () => {
      const index = loadIndex();
      const cta = loadShard('cta');
      const metra = loadShard('metra');
      const amtrak = loadShard('amtrak');

      const clark = requireStation(index, 'clark-lake');
      const ohare = requireStation(index, 'ohare');
      expect(clark.feedStops?.cta).toBe('40380');
      expect(ohare.feedStops?.cta).toBe('40890');

      const {value: bluePairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluatePairFromShard(cta, '40380', '40890'),
      );

      expect(bluePairRaw).not.toBeNull();
      const bluePair = assertDefined(bluePairRaw, 'clark-lake -> ohare');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(bluePair.weekday.evalWithTransfers.is247).toBe(true);
      expect(bluePair.summary.weekdayGrade).toBe('A★');
      expect(bluePair.summary.weekendGrade).toBe('A★');

      const cus = requireStation(index, 'chicago-union');
      const naperville = requireStation(index, 'naperville');
      const cusNpvRaw = evaluateTripAcrossShards({
        originSlug: cus.slug,
        originName: cus.name,
        destSlug: naperville.slug,
        destName: naperville.name,
        shardEntries: [
          {
            shard: metra,
            origStopId: requireFeedStop(cus, 'metra'),
            destStopId: requireFeedStop(naperville, 'metra'),
          },
          {
            shard: amtrak,
            origStopId: requireFeedStop(cus, 'amtrak'),
            destStopId: requireFeedStop(naperville, 'amtrak'),
          },
        ],
      });
      expect(cusNpvRaw).not.toBeNull();
      const cusNpv = assertDefined(cusNpvRaw, 'cus -> naperville');
      expect(cusNpv.operators).toEqual(['Metra', 'Amtrak']);
      expect(cusNpv.tiers.length).toBe(2);
      expect(cusNpv.combined.weekday.countRaw).toBeGreaterThanOrEqual(30);

      const davis = requireStation(index, 'davis-evanston');
      const davisClarkRaw = evaluatePairFromShard(
        cta,
        requireFeedStop(davis, 'cta'),
        '40380',
      );
      expect(davisClarkRaw).not.toBeNull();
      const davisClark = assertDefined(davisClarkRaw, 'davis -> clark');
      expect(davisClark.weekday.evalWithTransfers.countRaw).toBeGreaterThan(30);
      expect(davisClark.summary.weekendGrade).toBe('—');

      const roosevelt = requireStation(index, 'roosevelt-chicago');
      const davisRooseveltRaw = evaluatePairFromShard(
        cta,
        requireFeedStop(davis, 'cta'),
        requireFeedStop(roosevelt, 'cta'),
      );
      expect(davisRooseveltRaw).not.toBeNull();
      const davisRoosevelt = assertDefined(
        davisRooseveltRaw,
        'davis -> roosevelt',
      );
      expect(
        davisRoosevelt.saturday.evalWithTransfers.countRaw,
      ).toBeGreaterThan(50);
      expect(davisRoosevelt.sunday.evalWithTransfers.countRaw).toBeGreaterThan(
        50,
      );
    });

    it('evaluates Bay Area expansion feeds (Muni Metro & SMART)', () => {
      const index = loadIndex();
      const muni = loadShard('muni');
      const smart = loadShard('smart');

      const embr = requireStation(index, 'sf-embarcadero');
      const wp = requireStation(index, 'west-portal');
      const muniPairRaw = evaluatePairFromShard(
        muni,
        requireFeedStop(embr, 'muni'),
        requireFeedStop(wp, 'muni'),
      );
      expect(muniPairRaw).not.toBeNull();
      const muniPair = assertDefined(muniPairRaw, 'embr -> west-portal');
      expect(muniPair.weekday.evalWithTransfers.countRaw).toBeGreaterThan(150);
      expect(muniPair.summary.weekdayGrade).toBe('B');

      const larkspur = requireStation(index, 'smart-larkspur');
      const santaRosa = requireStation(index, 'smart-santa-rosa-downtown');
      const smartPairRaw = evaluatePairFromShard(
        smart,
        requireFeedStop(larkspur, 'smart'),
        requireFeedStop(santaRosa, 'smart'),
      );
      expect(smartPairRaw).not.toBeNull();
      const smartPair = assertDefined(smartPairRaw, 'larkspur -> santa-rosa');
      expect(
        smartPair.weekday.evalWithTransfers.countRaw,
      ).toBeGreaterThanOrEqual(20);
      expect(
        smartPair.saturday.evalWithTransfers.countRaw,
      ).toBeGreaterThanOrEqual(10);
    });

    it('evaluates full reachable destination lists cleanly for Sunnyvale, Mountain View, and Times Sq', () => {
      const index = loadIndex();
      const sunnyvale = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', 'ussjc-snv.json'),
          'utf8',
        ),
      ) as StationHubSnapshot;

      expect(sunnyvale.destinations.length).toBeGreaterThanOrEqual(22);
      const destSlugs = sunnyvale.destinations.map((d) => d.destSlug);
      for (const expectedSlug of [
        'ussfo-4thk',
        'ussfo-mlbr',
        'ussjc-rdw',
        'ussjc-pao',
        'ussjc-mtv',
        'ussjc-dir',
        'ussnv-ctlawrence',
        'uspao-ctcalifornia',
        'usmpk-ctmenlopark',
        'ussfo-bway',
      ]) {
        expect(destSlugs).toContain(expectedSlug);
      }
      expect(
        assertDefined(sunnyvale.destinations[0], 'sunnyvale.destinations[0]')
          .destSlug,
      ).toBe('ussfo-4thk');
      expect(sunnyvale.bestByTier.Regional?.wdGrade).toBe('D');

      const caltrain = loadShard('caltrain');
      const vta = loadShard('vta');
      const mta = loadShard('mta-subway');
      const bart = loadShard('bart');
      const stationImportance = new Map(
        index.stations.map((s) => [
          s.slug,
          {isFeatured: s.isFeatured, serviceCount: s.services.length},
        ]),
      );

      const mountainView = requireStation(index, 'mountain-view');
      const mvHub = evaluateStationHubFromShards({
        slug: mountainView.slug,
        code: mountainView.code,
        name: mountainView.name,
        location: mountainView.location,
        city: mountainView.city,
        citySlug: mountainView.citySlug,
        shardEntries: [
          {shard: caltrain, stopId: requireFeedStop(mountainView, 'caltrain')},
          {shard: vta, stopId: requireFeedStop(mountainView, 'vta')},
        ],
        stationImportance,
      });

      expect(mvHub.destinations.length).toBeGreaterThanOrEqual(45);
      const mvSlugs = mvHub.destinations.map((d) => d.destSlug);
      const caltrainCount = mvHub.destinations.filter(
        (d) => d.operatorSlug === 'caltrain',
      ).length;
      const vtaCount = mvHub.destinations.filter(
        (d) => d.operatorSlug === 'vta',
      ).length;
      expect(caltrainCount).toBeGreaterThanOrEqual(20);
      expect(vtaCount).toBeGreaterThanOrEqual(20);
      expect(mvSlugs).toContain('ussfo-4thk');
      expect(mvSlugs).toContain('ussjc-dir');

      const top16 = mvHub.destinations.slice(0, 16);
      expect(
        top16.filter((d) => d.operatorSlug === 'caltrain').length,
      ).toBeGreaterThanOrEqual(4);
      expect(
        top16.filter((d) => d.operatorSlug === 'vta').length,
      ).toBeGreaterThanOrEqual(4);

      // Direct single-pass scoring parity vs. evaluatePairFromShard(..., { allowTransfers: false })
      const sunnyvaleEntry = requireStation(index, 'sunnyvale');
      const sunnyvaleDirectHub = evaluateStationHubFromShards({
        slug: sunnyvaleEntry.slug,
        code: sunnyvaleEntry.code,
        name: sunnyvaleEntry.name,
        location: sunnyvaleEntry.location,
        city: sunnyvaleEntry.city,
        citySlug: sunnyvaleEntry.citySlug,
        shardEntries: [
          {
            shard: caltrain,
            stopId: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          },
        ],
        stationImportance,
        transferUpgradeLimit: 0,
      });
      const mvDirectHub = evaluateStationHubFromShards({
        slug: mountainView.slug,
        code: mountainView.code,
        name: mountainView.name,
        location: mountainView.location,
        city: mountainView.city,
        citySlug: mountainView.citySlug,
        shardEntries: [
          {shard: caltrain, stopId: requireFeedStop(mountainView, 'caltrain')},
          {shard: vta, stopId: requireFeedStop(mountainView, 'vta')},
        ],
        stationImportance,
        transferUpgradeLimit: 0,
      });

      const parityChecks: Array<{
        hub: StationHubSnapshot;
        shard: FeedScheduleShard;
        origStop: string | readonly string[];
        destSlug: string;
        feedId: string;
      }> = [
        {
          hub: sunnyvaleDirectHub,
          shard: caltrain,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          destSlug: 'ussfo-4thk',
          feedId: 'caltrain',
        },
        {
          hub: sunnyvaleDirectHub,
          shard: caltrain,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          destSlug: 'ussjc-pao',
          feedId: 'caltrain',
        },
        {
          hub: sunnyvaleDirectHub,
          shard: caltrain,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          destSlug: 'ussfo-bway',
          feedId: 'caltrain',
        },
        {
          hub: mvDirectHub,
          shard: vta,
          origStop: requireFeedStop(mountainView, 'vta'),
          destSlug: 'ussjc-bery',
          feedId: 'vta',
        },
      ];
      for (const chk of parityChecks) {
        const destEntry = requireStation(index, chk.destSlug);
        const pair = assertDefined(
          evaluatePairFromShard(
            chk.shard,
            chk.origStop,
            requireFeedStop(destEntry, chk.feedId),
            {allowTransfers: false},
          ),
          `pair ${chk.destSlug}`,
        );
        const row = assertDefined(
          chk.hub.destinations.find(
            (d) => d.destSlug === chk.destSlug && d.operatorSlug === chk.feedId,
          ),
          `row ${chk.destSlug}`,
        );
        expect(row).toBeDefined();
        expect(row.wdGrade).toBe(pair.summary.weekdayGrade);
        expect(row.weGrade).toBe(pair.summary.weekendGrade);
        if (pair.summary.weekdayHEff !== null) {
          expect(
            Math.abs((row.wdHEff ?? 0) - pair.summary.weekdayHEff),
          ).toBeLessThanOrEqual(0.1);
        }
        if (pair.summary.weekendHEff !== null) {
          expect(
            Math.abs((row.weHEff ?? 0) - pair.summary.weekendHEff),
          ).toBeLessThanOrEqual(0.1);
        }
      }

      const timesSq = requireStation(index, 'times-sq-42-st');
      const t0 = performance.now();
      const timesSqHub = evaluateStationHubFromShards({
        slug: timesSq.slug,
        code: timesSq.code,
        name: timesSq.name,
        location: timesSq.location,
        city: timesSq.city,
        citySlug: timesSq.citySlug,
        shardEntries: [
          {shard: mta, stopId: requireFeedStop(timesSq, 'mta-subway')},
        ],
        stationImportance,
      });
      const elapsedMs = performance.now() - t0;
      expect(timesSqHub.destinations.length).toBeGreaterThanOrEqual(200);
      expect(elapsedMs).toBeLessThan(1500);

      // Verify compiled & dynamic serviceLines structure and track ordering
      const timesSqCompiled = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', 'usnyc-tsq.json'),
          'utf8',
        ),
      ) as StationHubSnapshot;
      const tsqLines = timesSqCompiled.serviceLines ?? [];
      expect(tsqLines.map((l) => l.shortName)).toEqual([
        '1',
        '2',
        '3',
        '7',
        'A',
        'C',
        'E',
        'N',
        'Q',
        'R',
        'W',
        'S',
      ]);
      const rLine = assertDefined(
        tsqLines.find((l) => l.shortName === 'R'),
        'R line',
      );
      expect(rLine.branches.length).toBe(2);
      expect(
        rLine.branches.some((b) => /Forest Hills/i.test(b.directionLabel)),
      ).toBe(true);
      expect(
        rLine.branches.some((b) => /Bay Ridge/i.test(b.directionLabel)),
      ).toBe(true);
      const sLine = assertDefined(
        tsqLines.find((l) => l.shortName === 'S'),
        'S line',
      );
      expect(sLine.branches.length).toBe(1);
      expect(
        assertDefined(sLine.branches[0], 'sLine.branches[0]').directionLabel,
      ).toContain('Grand Central');

      const sunnyLines = sunnyvale.serviceLines ?? [];
      expect(sunnyLines.length).toBe(1);
      const sunnyLine0 = assertDefined(sunnyLines[0], 'sunnyLines[0]');
      expect(sunnyLine0.shortName).toBe('Caltrain');
      expect(sunnyLine0.branches.length).toBe(2);
      const nbBranch = assertDefined(
        sunnyLine0.branches.find((b) =>
          /San Francisco 4th & King/i.test(b.directionLabel),
        ),
        'nbBranch',
      );
      const sbBranch = assertDefined(
        sunnyLine0.branches.find(
          (b) => !/San Francisco 4th & King/i.test(b.directionLabel),
        ),
        'sbBranch',
      );
      expect(nbBranch.position).toBe('before');
      expect(nbBranch.destSlugs.length).toBe(19);
      expect(nbBranch.destSlugs[0]).toBe('ussjc-mtv');
      expect(nbBranch.destSlugs[nbBranch.destSlugs.length - 1]).toBe(
        'ussfo-4thk',
      );
      const brIdx = nbBranch.destSlugs.indexOf('ussfo-bway');
      expect(brIdx).toBeGreaterThan(0);
      expect(nbBranch.destSlugs[brIdx - 1]).toBe('usbrl-ctburlingame');
      expect(nbBranch.destSlugs[brIdx + 1]).toBe('ussfo-mlbr');
      expect(sbBranch.position).toBe('after');
      expect(sbBranch.destSlugs.length).toBe(5);
      expect(sbBranch.destSlugs[0]).toBe('ussnv-ctlawrence');

      const mvLines = mvHub.serviceLines ?? [];
      expect(mvLines.map((l) => l.shortName)).toEqual([
        'Caltrain',
        'Orange Line',
      ]);
      const mvDestKeys = new Set(
        mvHub.destinations.map((d) => `${d.operatorSlug}:${d.destSlug}`),
      );
      for (const line of mvLines) {
        for (const br of line.branches) {
          for (const slug of br.destSlugs) {
            expect(mvDestKeys.has(`${line.operatorSlug}:${slug}`)).toBe(true);
          }
        }
      }

      const nyPenn = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', 'usnyc-nyp.json'),
          'utf8',
        ),
      ) as StationHubSnapshot;
      expect(
        (nyPenn.serviceLines ?? []).some((l) => l.shortName === 'NJCL'),
      ).toBe(true);

      const sjd = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', 'ussjc-dir.json'),
          'utf8',
        ),
      ) as StationHubSnapshot;
      const sjdGreen = assertDefined(
        (sjd.serviceLines ?? []).find((l) => l.operatorSlug === 'vta'),
        'sjdGreen',
      );
      for (const br of sjdGreen.branches) {
        expect(br.directionLabel).not.toMatch(/NOT A PUBLIC STOP/i);
      }

      const embrDaly = assertDefined(
        evaluateTripAcrossShards({
          originSlug: 'ussfo-embr',
          originName: 'SF Embarcadero',
          destSlug: 'ussfo-daly',
          destName: 'Daly City',
          shardEntries: [{shard: bart, origStopId: 'EMBR', destStopId: 'DALY'}],
        }),
        'ussfo-embr -> ussfo-daly',
      );
      expect(embrDaly.combined.name).toBe('Best route');
      expect(embrDaly.tiers.length).toBeGreaterThanOrEqual(2);
      expect(embrDaly.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(0);
      expect(embrDaly.combined.weekdayPeriods?.midday.count).toBeGreaterThan(0);
      expect(embrDaly.combined.weekdayPeriods?.pmPeak.count).toBeGreaterThan(0);

      // BART timed cross-platform transfers stay intact under v0.2
      const bartMlbrEmbrV2 = assertDefined(
        evaluatePairFromShard(bart, 'MLBR', 'EMBR'),
        'bart mlbr->embr v2',
      );
      const bartMlbrEmbrNoPen = assertDefined(
        evaluatePairFromShard(bart, 'MLBR', 'EMBR', {
          disableTransferPenalty: true,
        }),
        'bart mlbr->embr noPen',
      );
      expect(bartMlbrEmbrV2.summary.weekdayGrade).toBe('D');
      expect(bartMlbrEmbrV2.summary.weekdayHEff).toBe(
        bartMlbrEmbrNoPen.summary.weekdayHEff,
      );

      // MTA mega-hub micro-transfers are dampened by 9m station-size penalty
      const unionSq = requireStation(index, '14-st-union-sq');
      const wtc = requireStation(index, 'world-trade-center');
      const usqWtcV2 = assertDefined(
        evaluatePairFromShard(
          mta,
          requireFeedStop(unionSq, 'mta-subway'),
          requireFeedStop(wtc, 'mta-subway'),
        ),
        'usq->wtc v2',
      );
      const usqWtcNoPen = assertDefined(
        evaluatePairFromShard(
          mta,
          requireFeedStop(unionSq, 'mta-subway'),
          requireFeedStop(wtc, 'mta-subway'),
          {disableTransferPenalty: true},
        ),
        'usq->wtc noPen',
      );
      expect(usqWtcNoPen.summary.weekdayGrade).toBe('A★');
      expect(usqWtcV2.summary.weekdayGrade).toBe('B★');
      expect(usqWtcV2.summary.weekdayHEff ?? 0).toBeGreaterThan(
        usqWtcNoPen.summary.weekdayHEff ?? 0,
      );
    });

    it('indexes all 10 North American metro regions, FERRY/BRT modes, and all 47 schedule shards', () => {
      const index = loadIndex();
      const regions = new Set<string>(
        index.stations.map((s) => s.region ?? 'unknown'),
      );
      for (const expectedRegion of [
        'nyc',
        'bay-area',
        'chicago',
        'boston',
        'dc-baltimore',
        'philadelphia',
        'los-angeles',
        'toronto',
        'seattle',
        'montreal',
        'national',
        'japan',
      ]) {
        expect(regions.has(expectedRegion)).toBe(true);
      }

      const allModes = new Set(index.stations.flatMap((s) => s.modes ?? []));
      expect(allModes.has('FERRY')).toBe(true);
      expect(allModes.has('BRT')).toBe(true);

      const allFeeds = [
        'ac-transit-brt',
        'ace-rail',
        'amtrak',
        'bart',
        'caltrain',
        'community-transit-swift',
        'cta',
        'ctrail-hartford',
        'exo-trains',
        'gg-ferry',
        'go-transit',
        'kc-metro-rapid',
        'lametro-brt',
        'lametro-rail',
        'lirr',
        'marc',
        'mbta',
        'mdot-lrt',
        'mdot-metro',
        'metra',
        'metrolink',
        'mnr',
        'mta-subway',
        'muni',
        'njt-rail',
        'ny-waterway',
        'nyc-ferry',
        'pace-pulse',
        'patco',
        'path',
        'rem',
        'rioc-tram',
        'seattle-monorail',
        'septa-metro',
        'septa-rail',
        'sf-bay-ferry',
        'si-ferry',
        'smart',
        'sound-transit',
        'south-shore',
        'stm',
        'ttc',
        'up-express',
        'vre',
        'vta',
        'wmata-rail',
        'wsf',
      ];
      for (const feedId of allFeeds) {
        const jsonPath = path.join(
          DATA_ROOT,
          'feeds',
          `${feedId}.schedule.json`,
        );
        const capnpPath = path.join(
          DATA_ROOT,
          'feeds',
          `${feedId}.schedule.capnp.bin`,
        );
        expect(fs.existsSync(jsonPath)).toBe(true);
        expect(fs.existsSync(capnpPath)).toBe(true);
        const shard = loadShard(feedId);
        expect(shard.stops.length).toBeGreaterThanOrEqual(2);
        expect(shard.weekday.length).toBeGreaterThanOrEqual(1);
      }

      const samplePairs: Array<[string, string, string]> = [
        ['mbta', 'place-sstat', '17091'],
        ['wmata-rail', 'STN_A15', 'STN_B11'],
        ['septa-metro', '31034', '1946'],
        ['lametro-rail', '80101S', '801103S'],
        ['ttc', '13815', '14111'],
        ['up-express', 'UN', 'PA'],
        ['sound-transit', 'C15', 'N23'],
        ['wsf', '7', '3'],
        ['stm', 'STATION_M118', 'STATION_M170'],
        ['rem', 'ST_RIV_1', 'ST_SAB_1'],
      ];
      for (const [feedId, origId, destId] of samplePairs) {
        const pair = assertDefined(
          evaluatePairFromShard(loadShard(feedId), origId, destId),
          `${feedId}:${origId}->${destId}`,
        );
        expect(['A★', 'A', 'B★', 'B', 'C', 'D', 'F']).toContain(
          pair.summary.weekdayGrade,
        );
      }
    });
  },
);

describe('Wave 1 schedule-shard multi-TZ & loop-route fixes', () => {
  it('converts multi-TZ Amtrak PT departures (including post-midnight ET 25:30 = 22:30 PT) to origin local time', () => {
    const amtrakShard: FeedScheduleShard = {
      feedId: 'amtrak',
      name: 'Amtrak',
      defaultMode: 'RAIL',
      allowTransfers: true,
      tzOffsetMin: -300,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      stops: [
        {
          id: 'LAX',
          slug: 'lax',
          name: 'Los Angeles Union',
          lat: 34.056,
          lon: -118.234,
          tzOffsetMin: -480,
        },
        {
          id: 'SBA',
          slug: 'sba',
          name: 'Santa Barbara',
          lat: 34.414,
          lon: -119.693,
          tzOffsetMin: -480,
        },
      ],
      routes: [
        {
          id: 'PS',
          shortName: 'Surfliner',
          longName: 'Pacific Surfliner',
          mode: 'RAIL',
        },
      ],
      patterns: [[0, 1]],
      offsets: [[0, 150]],
      weekday: [
        [0, 0, 0, 630], // 10:30 ET = 07:30 PT (450m local)
        [0, 0, 0, 1530], // 25:30 ET = 22:30 PT (1350m local)
      ],
      saturday: [],
      sunday: [],
    };

    const trip = assertDefined(
      evaluateTripAcrossShards({
        originCode: 'USLAX-LAX',
        originSlug: 'uslax-lax',
        originName: 'Los Angeles Union',
        destCode: 'USSBA-SBA',
        destSlug: 'ussba-sba',
        destName: 'Santa Barbara',
        shardEntries: [
          {
            shard: amtrakShard,
            origStopId: 'LAX',
            destStopId: 'SBA',
          },
        ],
      }),
    );

    expect(trip.combined.weekday.departuresMod1440).toEqual([450, 1350]);
    expect(trip.combined.weekdayPeriods?.amPeak.count).toBe(1);
    expect(trip.combined.weekdayPeriods?.midday.count).toBe(0);
  });

  it('evaluates loop-route multi-visit stops without inflating departure counts or creating negative durations', () => {
    // Pattern visits A at idx 0, B at idx 1, C at idx 2, and returns to A at idx 3.
    const loopShard: FeedScheduleShard = {
      feedId: 'loop',
      name: 'Loop Transit',
      defaultMode: 'RAIL',
      allowTransfers: false,
      tzOffsetMin: -300,
      dates: {
        weekday: '2026-12-09',
        saturday: '2026-12-12',
        sunday: '2026-12-13',
      },
      stops: [
        {id: 'A', slug: 'a', name: 'Loop A', lat: 40.0, lon: -75.0},
        {id: 'B', slug: 'b', name: 'Stop B', lat: 40.02, lon: -75.0},
        {id: 'C', slug: 'c', name: 'Stop C', lat: 40.02, lon: -75.02},
      ],
      routes: [
        {id: 'L1', shortName: 'Loop', longName: 'Loop Line', mode: 'RAIL'},
      ],
      patterns: [[0, 1, 2, 0]],
      offsets: [[0, 10, 20, 30]],
      weekday: [
        [0, 0, 0, 480],
        [0, 0, 0, 540],
      ],
      saturday: [],
      sunday: [],
    };

    const aToB = assertDefined(evaluatePairFromShard(loopShard, 'A', 'B'));
    expect(aToB.weekday.evalDirectOnly.countRaw).toBe(2);
    expect(aToB.weekday.evalDirectOnly.minDurMin).toBe(10);

    const bToA = assertDefined(evaluatePairFromShard(loopShard, 'B', 'A'));
    expect(bToA.weekday.evalDirectOnly.countRaw).toBe(2);
    expect(bToA.weekday.evalDirectOnly.minDurMin).toBe(20);

    // Pattern visiting origin A twice before destination C: [A, B, A, C] must yield 1 direct dep per trip.
    const doubleOriginLoop: FeedScheduleShard = {
      ...loopShard,
      patterns: [[0, 1, 0, 2]],
    };
    const aToC = assertDefined(
      evaluatePairFromShard(doubleOriginLoop, 'A', 'C'),
    );
    expect(aToC.weekday.evalDirectOnly.countRaw).toBe(2);
    expect(aToC.weekday.evalDirectOnly.minDurMin).toBe(10);
  });
});
