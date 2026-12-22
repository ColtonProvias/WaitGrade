import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig} from '../scripts/load-config.js';
import type {
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {
  DEFAULT_TRANSFER_UPGRADE_LIMIT,
  WasmShardEvaluator,
  normalizeStopIdList,
} from '../src/core/wasm-evaluator.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const DATA_ROOT = path.join(REPO_ROOT, 'public/data/v1');
const WASM_PATH = path.join(REPO_ROOT, 'src/core/wasm/waitgrade_wasm.wasm');
const CI_TIMING_SCALE = process.env.CI ? 2.5 : 1;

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

let cachedEvaluatorPromise: Promise<WasmShardEvaluator> | null = null;

async function getEvaluator(): Promise<WasmShardEvaluator> {
  if (!cachedEvaluatorPromise) {
    cachedEvaluatorPromise = (async () => {
      const wasmBytes = new Uint8Array(fs.readFileSync(WASM_PATH));
      const ev = await WasmShardEvaluator.fromBytes(wasmBytes);
      const tgPath = path.join(DATA_ROOT, 'transfers.capnp.bin');
      if (fs.existsSync(tgPath)) {
        ev.loadTransferGraph(new Uint8Array(fs.readFileSync(tgPath)));
      }
      return ev;
    })();
  }
  return cachedEvaluatorPromise;
}

function ensureShard(ev: WasmShardEvaluator, feedId: string): void {
  if (!ev.hasShard(feedId)) {
    const capnpPath = path.join(
      DATA_ROOT,
      'feeds',
      `${feedId}.schedule.capnp.bin`,
    );
    ev.loadShard(feedId, new Uint8Array(fs.readFileSync(capnpPath)));
  }
}

function evaluateFeedPair(
  ev: WasmShardEvaluator,
  feedId: string,
  origStop: string | readonly string[],
  destStop: string | readonly string[],
  orig?: SiteIndex['stations'][number],
  dest?: SiteIndex['stations'][number],
): TripSnapshot | null {
  ensureShard(ev, feedId);
  return ev.evaluateTrip({
    originCode: orig?.code ?? 'ORIG',
    originSlug: orig?.slug ?? 'orig',
    originName: orig?.name ?? 'Origin',
    destCode: dest?.code ?? 'DEST',
    destSlug: dest?.slug ?? 'dest',
    destName: dest?.name ?? 'Destination',
    shardEntries: [
      {
        feedId,
        origStopIds: normalizeStopIdList(origStop),
        destStopIds: normalizeStopIdList(destStop),
      },
    ],
  });
}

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

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => `${c}${c}`)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wcagContrastRatio(bgHex: string, fgHex: string): number {
  const l1 = relativeLuminance(bgHex);
  const l2 = relativeLuminance(fgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe.skipIf(!fs.existsSync(path.join(DATA_ROOT, 'index.json')))(
  'Full-network CapnProto schedule shards & WASM evaluation',
  () => {
    it('indexes all metro regions, FERRY/BRT modes, and every CUE-configured CapnProto shard without legacy JSON shards', async () => {
      const index = loadIndex();
      expect(index.stations.length).toBeGreaterThanOrEqual(1500);
      expect(DEFAULT_TRANSFER_UPGRADE_LIMIT).toBe(40);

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

      const expectedFeeds = loadExportedConfig(REPO_ROOT).feeds.map(
        (f) => f.id,
      );
      expect(expectedFeeds.length).toBeGreaterThanOrEqual(47);

      const ev = await getEvaluator();
      for (const feedId of expectedFeeds) {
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
        expect(fs.existsSync(jsonPath)).toBe(false);
        expect(fs.existsSync(capnpPath)).toBe(true);
        expect(fs.statSync(capnpPath).size).toBeGreaterThan(0);
        ensureShard(ev, feedId);
        expect(ev.hasShard(feedId)).toBe(true);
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
      for (const [feedId, origRaw, destRaw] of samplePairs) {
        const trip = assertDefined(
          ev.evaluateRawOd({feedId, origRaw, destRaw}),
          `${feedId}:${origRaw}->${destRaw}`,
        );
        expect(['A★', 'A', 'B★', 'B', 'C', 'D', 'F']).toContain(
          trip.combined.summary.weekdayGrade,
        );
      }
    });

    it('preserves GTFS route_color branding with WCAG >= 4.5:1 text contrast across newer metro stations', async () => {
      const index = loadIndex();
      const ev = await getEvaluator();
      const importance: Record<
        string,
        {isFeatured: boolean; serviceCount: number}
      > = {};
      for (const s of index.stations) {
        importance[s.slug] = {
          isFeatured: Boolean(s.isFeatured),
          serviceCount: s.services.length,
        };
      }
      ev.setStationImportance(importance);

      for (const slug of [
        'usbos-bos',
        'uswas-met',
        'uslax-7mc',
        'cator-un',
        'camtr-gct',
      ]) {
        const st = requireStation(index, slug);
        const feedEntries = Object.entries(st.feedStops ?? {});
        expect(feedEntries.length).toBeGreaterThan(0);
        for (const [feedId] of feedEntries) {
          ensureShard(ev, feedId);
        }
        const hub = assertDefined(
          ev.evaluateStationHub({
            code: st.code,
            slug: st.slug,
            name: st.name,
            location: st.location,
            city: st.city,
            citySlug: st.citySlug,
            shardEntries: feedEntries.map(([feedId, stops]) => ({
              feedId,
              stopIds: normalizeStopIdList(stops),
            })),
            transferUpgradeLimit: DEFAULT_TRANSFER_UPGRADE_LIMIT,
          }),
          `station hub ${slug}`,
        );
        expect(hub.sourceKind).toBe('gtfs');
        const lines = hub.serviceLines ?? [];
        expect(lines.length).toBeGreaterThan(0);
        expect(
          lines.some((l) => l.color && l.color.toUpperCase() !== '#005EA5'),
        ).toBe(true);
        for (const line of lines) {
          expect(line.color).toMatch(/^#[0-9A-F]{6}$/i);
          expect(line.textColor).toMatch(/^#[0-9A-F]{6}$/i);
          const ratio = wcagContrastRatio(
            line.color ?? '#005EA5',
            line.textColor ?? '#FFFFFF',
          );
          expect(ratio).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('evaluates non-preset Caltrain pair redwood-city -> mountain-view via WASM fast', async () => {
      const ev = await getEvaluator();
      ensureShard(ev, 'caltrain');
      const index = loadIndex();
      const orig = requireStation(index, 'redwood-city');
      const dest = requireStation(index, 'mountain-view');

      const {value: pairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluateFeedPair(
          ev,
          'caltrain',
          requireFeedStop(orig, 'caltrain'),
          requireFeedStop(dest, 'caltrain'),
          orig,
          dest,
        ),
      );

      const pair = assertDefined(pairRaw, 'redwood-city -> mountain-view');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(pair.distanceKm).toBeGreaterThan(12);
      expect(pair.distanceKm).toBeLessThan(25);
      expect(pair.combined.weekday.countRaw).toBeGreaterThan(20);
      expect(pair.combined.weekday.hEff).not.toBeNull();
      expect(['A', 'B', 'C', 'D', 'F']).toContain(
        pair.combined.summary.weekdayGrade,
      );
    });

    it('evaluates non-preset BART transfer pair powell-street -> macarthur via WASM fast (warm)', async () => {
      const ev = await getEvaluator();
      ensureShard(ev, 'bart');
      const index = loadIndex();
      const orig = requireStation(index, 'powell-street');
      const dest = requireStation(index, 'macarthur');
      expect(orig.feedStops?.bart).toBe('POWL');
      expect(dest.feedStops?.bart).toBe('MCAR');

      const {value: pairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluateFeedPair(ev, 'bart', 'POWL', 'MCAR', orig, dest),
      );

      const pair = assertDefined(pairRaw, 'powell-street -> macarthur');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(pair.combined.weekday.countRaw).toBeGreaterThan(40);
      expect(pair.combined.sunday.countRaw).toBeGreaterThan(20);
      expect(pair.combined.summary.weekdayHEff).not.toBeNull();
      expect(pair.combined.summary.weekendHEff).not.toBeNull();
    });

    it('evaluates multi-tier Amtrak NEC pair newark -> philadelphia-30th with distinct service tiers', async () => {
      const ev = await getEvaluator();
      ensureShard(ev, 'amtrak');
      const index = loadIndex();
      const orig = requireStation(index, 'newark');
      const dest = requireStation(index, 'philadelphia-30th');
      expect(orig.feedStops?.amtrak).toBe('NWK');
      expect(dest.feedStops?.amtrak).toBe('PHL');

      const trip = assertDefined(
        evaluateFeedPair(ev, 'amtrak', 'NWK', 'PHL', orig, dest),
        'newark -> philadelphia-30th',
      );
      expect(trip.tiers.length).toBeGreaterThanOrEqual(2);
      const tierNames = trip.tiers.map((t) => t.name);
      expect(tierNames).toContain('Northeast Regional');
      expect(tierNames).toContain('Acela');
      expect(trip.combined.summary.weekdayHEff).not.toBeNull();
    });

    it('evaluates multi-feed merged pair mountain-view -> san-jose-diridon across Caltrain + VTA Rail', async () => {
      const ev = await getEvaluator();
      ensureShard(ev, 'caltrain');
      ensureShard(ev, 'vta');
      ensureShard(ev, 'amtrak');
      const index = loadIndex();
      const orig = requireStation(index, 'mountain-view');
      const dest = requireStation(index, 'san-jose-diridon');

      const trip = assertDefined(
        ev.evaluateTrip({
          originCode: orig.code,
          originSlug: orig.slug,
          originName: orig.name,
          destCode: dest.code,
          destSlug: dest.slug,
          destName: dest.name,
          shardEntries: [
            {
              feedId: 'caltrain',
              origStopIds: normalizeStopIdList(
                requireFeedStop(orig, 'caltrain'),
              ),
              destStopIds: normalizeStopIdList(
                requireFeedStop(dest, 'caltrain'),
              ),
            },
            {
              feedId: 'vta',
              origStopIds: normalizeStopIdList(requireFeedStop(orig, 'vta')),
              destStopIds: normalizeStopIdList(requireFeedStop(dest, 'vta')),
            },
          ],
        }),
        'mountain-view -> san-jose-diridon',
      );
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

      const scOrig = requireStation(index, 'santa-clara');
      const scTrip = assertDefined(
        ev.evaluateTrip({
          originCode: scOrig.code,
          originSlug: scOrig.slug,
          originName: scOrig.name,
          destCode: dest.code,
          destSlug: dest.slug,
          destName: dest.name,
          shardEntries: [
            {
              feedId: 'caltrain',
              origStopIds: normalizeStopIdList(
                requireFeedStop(scOrig, 'caltrain'),
              ),
              destStopIds: normalizeStopIdList(
                requireFeedStop(dest, 'caltrain'),
              ),
            },
            {
              feedId: 'amtrak',
              origStopIds: normalizeStopIdList(
                requireFeedStop(scOrig, 'amtrak'),
              ),
              destStopIds: normalizeStopIdList(requireFeedStop(dest, 'amtrak')),
            },
          ],
        }),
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

    it('builds non-preset station hub snapshots via WASM on demand', async () => {
      const index = loadIndex();
      const slugOf = (alias: string): string =>
        requireStation(index, alias).slug;
      const ev = await getEvaluator();
      ensureShard(ev, 'caltrain');
      ensureShard(ev, 'amtrak');

      const redwoodHub = assertDefined(
        ev.evaluateStationHub({
          slug: slugOf('ussjc-rdw'),
          code: 'USSJC-RDW',
          name: 'Redwood City',
          location: 'Redwood City, CA',
          city: 'Redwood City, CA',
          citySlug: 'redwood-city-ca',
          shardEntries: [{feedId: 'caltrain', stopIds: ['redwood_city']}],
        }),
        'redwoodHub',
      );
      expect(redwoodHub.code).toBe('USSJC-RDW');
      expect(redwoodHub.citySlug).toBe('redwood-city-ca');
      expect(redwoodHub.sourceKind).toBe('gtfs');
      expect(redwoodHub.destinations.length).toBeGreaterThan(8);
      expect(
        redwoodHub.destinations.some((d) => d.destSlug === slugOf('ussjc-mtv')),
      ).toBe(true);

      const newarkHub = assertDefined(
        ev.evaluateStationHub({
          slug: slugOf('usnwk-nwk'),
          code: 'USNWK-NWK',
          name: 'Newark',
          location: 'Newark, NJ',
          city: 'Newark, NJ',
          citySlug: 'newark-nj',
          shardEntries: [{feedId: 'amtrak', stopIds: ['NWK']}],
        }),
        'newarkHub',
      );
      expect(newarkHub.destinations.length).toBeGreaterThan(5);
      expect(
        newarkHub.destinations.some((d) => d.destSlug === slugOf('usphl-phl')),
      ).toBe(true);
    });

    it('evaluates NYC corridors (MTA Subway 24/7 fast warm, Metro-North, Amtrak+NJT, PATH)', async () => {
      const index = loadIndex();
      const ev = await getEvaluator();
      ensureShard(ev, 'mta-subway');
      ensureShard(ev, 'mnr');
      ensureShard(ev, 'njt-rail');
      ensureShard(ev, 'path');
      ensureShard(ev, 'amtrak');

      const timesSq = requireStation(index, 'times-sq-42-st');
      const unionSq = requireStation(index, '14-st-union-sq');
      expect(timesSq.feedStops?.['mta-subway']).toBe('127');
      expect(unionSq.feedStops?.['mta-subway']).toBe('635');

      const {value: subPairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluateFeedPair(ev, 'mta-subway', '127', '635', timesSq, unionSq),
      );

      const subPair = assertDefined(subPairRaw, 'times-sq -> union-sq');
      expect(dtMs).toBeLessThan(45 * CI_TIMING_SCALE);
      expect(subPair.combined.weekday.is247).toBe(true);
      expect(subPair.combined.summary.weekdayGrade).toBe('A★');
      expect(subPair.combined.summary.weekendGrade).toBe('B★');
      expect(subPair.combined.weekday.countRaw).toBeGreaterThan(400);

      const gct = requireStation(index, 'grand-central');
      const stamford = requireStation(index, 'stamford');
      const mnrPair = assertDefined(
        evaluateFeedPair(
          ev,
          'mnr',
          requireFeedStop(gct, 'mnr'),
          requireFeedStop(stamford, 'mnr'),
          gct,
          stamford,
        ),
        'gct -> stamford',
      );
      expect(mnrPair.combined.weekday.countRaw).toBeGreaterThan(50);
      expect(mnrPair.combined.saturday.countRaw).toBeGreaterThan(40);

      const nyp = requireStation(index, 'ny-moynihan');
      const nwk = requireStation(index, 'newark');
      const nypNwk = assertDefined(
        ev.evaluateTrip({
          originCode: nyp.code,
          originSlug: nyp.slug,
          originName: nyp.name,
          destCode: nwk.code,
          destSlug: nwk.slug,
          destName: nwk.name,
          shardEntries: [
            {
              feedId: 'amtrak',
              origStopIds: normalizeStopIdList(requireFeedStop(nyp, 'amtrak')),
              destStopIds: normalizeStopIdList(requireFeedStop(nwk, 'amtrak')),
            },
            {
              feedId: 'njt-rail',
              origStopIds: normalizeStopIdList(
                requireFeedStop(nyp, 'njt-rail'),
              ),
              destStopIds: normalizeStopIdList(
                requireFeedStop(nwk, 'njt-rail'),
              ),
            },
          ],
        }),
        'nyp -> newark',
      );
      expect(nypNwk.operators).toContain('Amtrak');
      expect(nypNwk.operators).toContain('NJ Transit Rail');
      expect(nypNwk.tiers.length).toBeGreaterThanOrEqual(3);
      expect(nypNwk.combined.weekday.countRaw).toBeGreaterThan(120);

      const wtc = requireStation(index, 'world-trade-center');
      const pathPair = assertDefined(
        evaluateFeedPair(
          ev,
          'path',
          requireFeedStop(wtc, 'path'),
          requireFeedStop(nwk, 'path'),
          wtc,
          nwk,
        ),
        'wtc -> newark',
      );
      expect(pathPair.combined.weekday.countRaw).toBeGreaterThan(80);
    });

    it('evaluates Chicago corridors (CTA fast warm, Purple+Red Howard transfer, Metra+Amtrak)', async () => {
      const index = loadIndex();
      const ev = await getEvaluator();
      ensureShard(ev, 'cta');
      ensureShard(ev, 'metra');
      ensureShard(ev, 'amtrak');

      const clark = requireStation(index, 'clark-lake');
      const ohare = requireStation(index, 'ohare');
      expect(clark.feedStops?.cta).toBe('40380');
      expect(ohare.feedStops?.cta).toBe('40890');

      const {value: bluePairRaw, medianMs: dtMs} = measureWarmMedianMs(() =>
        evaluateFeedPair(ev, 'cta', '40380', '40890', clark, ohare),
      );

      const bluePair = assertDefined(bluePairRaw, 'clark-lake -> ohare');
      expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
      expect(bluePair.combined.weekday.is247).toBe(true);
      expect(bluePair.combined.summary.weekdayGrade).toBe('A★');
      expect(bluePair.combined.summary.weekendGrade).toBe('A★');

      const cus = requireStation(index, 'chicago-union');
      const naperville = requireStation(index, 'naperville');
      const cusNpv = assertDefined(
        ev.evaluateTrip({
          originCode: cus.code,
          originSlug: cus.slug,
          originName: cus.name,
          destCode: naperville.code,
          destSlug: naperville.slug,
          destName: naperville.name,
          shardEntries: [
            {
              feedId: 'metra',
              origStopIds: normalizeStopIdList(requireFeedStop(cus, 'metra')),
              destStopIds: normalizeStopIdList(
                requireFeedStop(naperville, 'metra'),
              ),
            },
            {
              feedId: 'amtrak',
              origStopIds: normalizeStopIdList(requireFeedStop(cus, 'amtrak')),
              destStopIds: normalizeStopIdList(
                requireFeedStop(naperville, 'amtrak'),
              ),
            },
          ],
        }),
        'cus -> naperville',
      );
      expect(cusNpv.operators).toEqual(['Metra', 'Amtrak']);
      expect(cusNpv.tiers.length).toBe(2);
      expect(cusNpv.combined.weekday.countRaw).toBeGreaterThanOrEqual(30);

      const davis = requireStation(index, 'davis-evanston');
      const davisClark = assertDefined(
        evaluateFeedPair(
          ev,
          'cta',
          requireFeedStop(davis, 'cta'),
          '40380',
          davis,
          clark,
        ),
        'davis -> clark',
      );
      expect(davisClark.combined.weekday.countRaw).toBeGreaterThan(30);
      expect(davisClark.combined.summary.weekendGrade).toBe('—');

      const roosevelt = requireStation(index, 'roosevelt-chicago');
      const davisRoosevelt = assertDefined(
        evaluateFeedPair(
          ev,
          'cta',
          requireFeedStop(davis, 'cta'),
          requireFeedStop(roosevelt, 'cta'),
          davis,
          roosevelt,
        ),
        'davis -> roosevelt',
      );
      expect(davisRoosevelt.combined.saturday.countRaw).toBeGreaterThan(50);
      expect(davisRoosevelt.combined.sunday.countRaw).toBeGreaterThan(50);
    });

    it('evaluates Bay Area expansion feeds (Muni Metro & SMART)', async () => {
      const index = loadIndex();
      const ev = await getEvaluator();
      ensureShard(ev, 'muni');
      ensureShard(ev, 'smart');

      const embr = requireStation(index, 'sf-embarcadero');
      const wp = requireStation(index, 'west-portal');
      const muniPair = assertDefined(
        evaluateFeedPair(
          ev,
          'muni',
          requireFeedStop(embr, 'muni'),
          requireFeedStop(wp, 'muni'),
          embr,
          wp,
        ),
        'embr -> west-portal',
      );
      expect(muniPair.combined.weekday.countRaw).toBeGreaterThan(150);
      expect(muniPair.combined.summary.weekdayGrade).toBe('B');

      const larkspur = requireStation(index, 'smart-larkspur');
      const santaRosa = requireStation(index, 'smart-santa-rosa-downtown');
      const smartPair = assertDefined(
        evaluateFeedPair(
          ev,
          'smart',
          requireFeedStop(larkspur, 'smart'),
          requireFeedStop(santaRosa, 'smart'),
          larkspur,
          santaRosa,
        ),
        'larkspur -> santa-rosa',
      );
      expect(smartPair.combined.weekday.countRaw).toBeGreaterThanOrEqual(20);
      expect(smartPair.combined.saturday.countRaw).toBeGreaterThanOrEqual(10);
    });

    it('evaluates full reachable destination lists, serviceLines structure, and hub transfer penalties cleanly', async () => {
      const index = loadIndex();
      const slugOf = (alias: string): string =>
        requireStation(index, alias).slug;
      const sunnyvale = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', `${slugOf('ussjc-snv')}.json`),
          'utf8',
        ),
      ) as StationHubSnapshot;

      expect(sunnyvale.sourceKind).toBe('gtfs');
      expect(sunnyvale.destinations.length).toBeGreaterThanOrEqual(22);
      const destSlugs = sunnyvale.destinations.map((d) => d.destSlug);
      for (const expectedAlias of [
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
        expect(destSlugs).toContain(slugOf(expectedAlias));
      }
      expect(
        assertDefined(sunnyvale.destinations[0], 'sunnyvale.destinations[0]')
          .destSlug,
      ).toBe(slugOf('ussfo-4thk'));
      expect(sunnyvale.bestByTier.Regional?.wdGrade).toBe('D');

      const ev = await getEvaluator();
      ensureShard(ev, 'caltrain');
      ensureShard(ev, 'vta');
      ensureShard(ev, 'mta-subway');
      ensureShard(ev, 'bart');

      const stationImportance: Record<
        string,
        {isFeatured: boolean; serviceCount: number}
      > = {};
      for (const s of index.stations) {
        stationImportance[s.slug] = {
          isFeatured: Boolean(s.isFeatured),
          serviceCount: s.services.length,
        };
      }
      ev.setStationImportance(stationImportance);

      const mountainView = requireStation(index, 'mountain-view');
      const mvHub = assertDefined(
        ev.evaluateStationHub({
          slug: mountainView.slug,
          code: mountainView.code,
          name: mountainView.name,
          location: mountainView.location,
          city: mountainView.city,
          citySlug: mountainView.citySlug,
          shardEntries: [
            {
              feedId: 'caltrain',
              stopIds: normalizeStopIdList(
                requireFeedStop(mountainView, 'caltrain'),
              ),
            },
            {
              feedId: 'vta',
              stopIds: normalizeStopIdList(
                requireFeedStop(mountainView, 'vta'),
              ),
            },
          ],
        }),
        'mvHub',
      );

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
      expect(mvSlugs).toContain(slugOf('ussfo-4thk'));
      expect(mvSlugs).toContain(slugOf('ussjc-dir'));

      const top16 = mvHub.destinations.slice(0, 16);
      expect(
        top16.filter((d) => d.operatorSlug === 'caltrain').length,
      ).toBeGreaterThanOrEqual(4);
      expect(
        top16.filter((d) => d.operatorSlug === 'vta').length,
      ).toBeGreaterThanOrEqual(4);

      const sunnyvaleEntry = requireStation(index, 'sunnyvale');
      const sunnyvaleDirectHub = assertDefined(
        ev.evaluateStationHub({
          slug: sunnyvaleEntry.slug,
          code: sunnyvaleEntry.code,
          name: sunnyvaleEntry.name,
          location: sunnyvaleEntry.location,
          city: sunnyvaleEntry.city,
          citySlug: sunnyvaleEntry.citySlug,
          shardEntries: [
            {
              feedId: 'caltrain',
              stopIds: normalizeStopIdList(
                requireFeedStop(sunnyvaleEntry, 'caltrain'),
              ),
            },
          ],
          transferUpgradeLimit: 0,
        }),
        'sunnyvaleDirectHub',
      );

      const parityChecks: Array<{
        hub: StationHubSnapshot;
        origStop: string | readonly string[];
        origEntry: SiteIndex['stations'][number];
        destAlias: string;
        feedId: string;
      }> = [
        {
          hub: sunnyvaleDirectHub,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          origEntry: sunnyvaleEntry,
          destAlias: 'ussfo-4thk',
          feedId: 'caltrain',
        },
        {
          hub: sunnyvaleDirectHub,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          origEntry: sunnyvaleEntry,
          destAlias: 'ussjc-pao',
          feedId: 'caltrain',
        },
        {
          hub: sunnyvaleDirectHub,
          origStop: requireFeedStop(sunnyvaleEntry, 'caltrain'),
          origEntry: sunnyvaleEntry,
          destAlias: 'ussfo-bway',
          feedId: 'caltrain',
        },
        {
          hub: mvHub,
          origStop: requireFeedStop(mountainView, 'vta'),
          origEntry: mountainView,
          destAlias: 'ussjc-bery',
          feedId: 'vta',
        },
      ];
      for (const chk of parityChecks) {
        const destEntry = requireStation(index, chk.destAlias);
        const trip = assertDefined(
          evaluateFeedPair(
            ev,
            chk.feedId,
            chk.origStop,
            requireFeedStop(destEntry, chk.feedId),
            chk.origEntry,
            destEntry,
          ),
          `pair ${chk.destAlias}`,
        );
        const row = assertDefined(
          chk.hub.destinations.find(
            (d) =>
              d.destSlug === destEntry.slug && d.operatorSlug === chk.feedId,
          ),
          `row ${chk.destAlias}`,
        );
        expect(row.wdGrade).toBe(trip.combined.summary.weekdayGrade);
        expect(row.weGrade).toBe(trip.combined.summary.weekendGrade);
        if (trip.combined.summary.weekdayHEff !== null) {
          expect(
            Math.abs((row.wdHEff ?? 0) - trip.combined.summary.weekdayHEff),
          ).toBeLessThanOrEqual(0.1);
        }
        if (trip.combined.summary.weekendHEff !== null) {
          expect(
            Math.abs((row.weHEff ?? 0) - trip.combined.summary.weekendHEff),
          ).toBeLessThanOrEqual(0.1);
        }
      }

      const timesSq = requireStation(index, 'times-sq-42-st');
      const t0 = performance.now();
      const timesSqHub = assertDefined(
        ev.evaluateStationHub({
          slug: timesSq.slug,
          code: timesSq.code,
          name: timesSq.name,
          location: timesSq.location,
          city: timesSq.city,
          citySlug: timesSq.citySlug,
          shardEntries: [
            {
              feedId: 'mta-subway',
              stopIds: normalizeStopIdList(
                requireFeedStop(timesSq, 'mta-subway'),
              ),
            },
          ],
        }),
        'timesSqHub',
      );
      const elapsedMs = performance.now() - t0;
      expect(timesSqHub.destinations.length).toBeGreaterThanOrEqual(200);
      expect(elapsedMs).toBeLessThan(1500);

      const timesSqCompiled = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', `${slugOf('usnyc-tsq')}.json`),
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
      expect(nbBranch.destSlugs[0]).toBe(slugOf('ussjc-mtv'));
      expect(nbBranch.destSlugs[nbBranch.destSlugs.length - 1]).toBe(
        slugOf('ussfo-4thk'),
      );
      const brIdx = nbBranch.destSlugs.indexOf(slugOf('ussfo-bway'));
      expect(brIdx).toBeGreaterThan(0);
      expect(nbBranch.destSlugs[brIdx - 1]).toBe(slugOf('usbrl-ctburlingame'));
      expect(nbBranch.destSlugs[brIdx + 1]).toBe(slugOf('ussfo-mlbr'));
      expect(sbBranch.position).toBe('after');
      expect(sbBranch.destSlugs.length).toBe(5);
      expect(sbBranch.destSlugs[0]).toBe(slugOf('ussnv-ctlawrence'));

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
          path.join(DATA_ROOT, 'stations', `${slugOf('usnyc-nyp')}.json`),
          'utf8',
        ),
      ) as StationHubSnapshot;
      expect(
        (nyPenn.serviceLines ?? []).some((l) => l.shortName === 'NJCL'),
      ).toBe(true);

      const sjd = JSON.parse(
        fs.readFileSync(
          path.join(DATA_ROOT, 'stations', `${slugOf('ussjc-dir')}.json`),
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
        evaluateFeedPair(ev, 'bart', 'EMBR', 'DALY'),
        'ussfo-embr -> ussfo-daly',
      );
      expect(embrDaly.combined.name).toBe('Best route');
      expect(embrDaly.tiers.length).toBeGreaterThanOrEqual(2);
      expect(embrDaly.combined.weekdayPeriods?.amPeak.count).toBeGreaterThan(0);
      expect(embrDaly.combined.weekdayPeriods?.midday.count).toBeGreaterThan(0);
      expect(embrDaly.combined.weekdayPeriods?.pmPeak.count).toBeGreaterThan(0);

      const bartMlbrEmbr = assertDefined(
        evaluateFeedPair(ev, 'bart', 'MLBR', 'EMBR'),
        'bart mlbr->embr',
      );
      expect(bartMlbrEmbr.combined.summary.weekdayGrade).toBe('D');

      const unionSq = requireStation(index, '14-st-union-sq');
      const wtc = requireStation(index, 'world-trade-center');
      const usqWtc = assertDefined(
        evaluateFeedPair(
          ev,
          'mta-subway',
          requireFeedStop(unionSq, 'mta-subway'),
          requireFeedStop(wtc, 'mta-subway'),
          unionSq,
          wtc,
        ),
        'usq->wtc',
      );
      expect(usqWtc.combined.summary.weekdayGrade).toBe('B★');
    });
  },
);
