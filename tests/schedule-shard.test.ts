import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluatePairFromShard,
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from "../src/core/schedule-shard.js";
import type { FeedScheduleShard, SiteIndex, StationHubSnapshot } from "../src/core/types.js";

const DATA_ROOT = path.resolve(process.cwd(), "public/data/v1");

function loadIndex(): SiteIndex {
  return JSON.parse(fs.readFileSync(path.join(DATA_ROOT, "index.json"), "utf8")) as SiteIndex;
}

function loadShard(feedId: string): FeedScheduleShard {
  return JSON.parse(
    fs.readFileSync(path.join(DATA_ROOT, "feeds", `${feedId}.schedule.json`), "utf8"),
  ) as FeedScheduleShard;
}

const CI_TIMING_SCALE = process.env.CI ? 2.5 : 1;

function measureWarmMedianMs<T>(fn: () => T, warmups = 8, runs = 5): { value: T; medianMs: number } {
  let value!: T;
  for (let i = 0; i < warmups; i++) value = fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    value = fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return { value, medianMs: samples[Math.floor(samples.length / 2)] };
}

describe("Full-network schedule shards & on-demand evaluation", () => {
  it("indexes >= 1500 stations across NYC, Chicago & Bay Area and emits all 13 feed schedule shards", () => {
    const index = loadIndex();
    expect(index.stations.length).toBeGreaterThanOrEqual(1500);

    const byRegion: Record<string, number> = {};
    for (const s of index.stations) {
      const r = s.region ?? "unknown";
      byRegion[r] = (byRegion[r] ?? 0) + 1;
    }
    expect(byRegion.nyc ?? 0).toBeGreaterThanOrEqual(500);
    expect(byRegion.chicago ?? 0).toBeGreaterThanOrEqual(300);
    expect(byRegion["bay-area"] ?? 0).toBeGreaterThanOrEqual(250);
    expect(byRegion.national ?? 0).toBeGreaterThanOrEqual(400);
    expect(byRegion.international ?? 0).toBeGreaterThanOrEqual(2);

    const expectedFeeds = [
      "bart",
      "caltrain",
      "vta",
      "muni",
      "smart",
      "mta-subway",
      "lirr",
      "mnr",
      "njt-rail",
      "path",
      "cta",
      "metra",
      "amtrak",
    ];
    for (const feedId of expectedFeeds) {
      const shardPath = path.join(DATA_ROOT, "feeds", `${feedId}.schedule.json`);
      expect(fs.existsSync(shardPath)).toBe(true);
      const shard = loadShard(feedId);
      expect(shard.stops.length).toBeGreaterThanOrEqual(13);
      expect(shard.patterns.length).toBeGreaterThanOrEqual(2);
      expect(shard.weekday.length).toBeGreaterThanOrEqual(40);
      expect(shard.saturday.length).toBeGreaterThanOrEqual(20);
      expect(shard.sunday.length).toBeGreaterThanOrEqual(20);
    }
  });

  it("evaluates non-preset Caltrain pair redwood-city -> mountain-view accurately", () => {
    const caltrain = loadShard("caltrain");
    const index = loadIndex();
    const orig = index.stations.find((s) => s.slug === "redwood-city")!;
    const dest = index.stations.find((s) => s.slug === "mountain-view")!;
    expect(orig).toBeTruthy();
    expect(dest).toBeTruthy();

    const { value: pair, medianMs: dtMs } = measureWarmMedianMs(() =>
      evaluatePairFromShard(caltrain, orig.feedStops!.caltrain, dest.feedStops!.caltrain),
    );

    expect(pair).not.toBeNull();
    expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
    expect(pair!.distanceKm).toBeGreaterThan(12);
    expect(pair!.distanceKm).toBeLessThan(25);
    expect(pair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(20);
    expect(pair!.weekday.evalWithTransfers.hEff).not.toBeNull();
    expect(["A", "B", "C", "D", "F"]).toContain(pair!.summary.weekdayGrade);
  });

  it("evaluates non-preset BART transfer pair powell-street -> macarthur fast (warm)", () => {
    const bart = loadShard("bart");
    const index = loadIndex();
    const orig = index.stations.find((s) => s.slug === "powell-street")!;
    const dest = index.stations.find((s) => s.slug === "macarthur")!;
    expect(orig?.feedStops?.bart).toBe("POWL");
    expect(dest?.feedStops?.bart).toBe("MCAR");

    // Warm JIT across transfer branch, then measure median steady-state latency
    const { value: pair, medianMs: dtMs } = measureWarmMedianMs(() =>
      evaluatePairFromShard(bart, "POWL", "MCAR"),
    );

    expect(pair).not.toBeNull();
    expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
    expect(pair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(40);
    expect(pair!.sunday.evalWithTransfers.countRaw).toBeGreaterThan(20);
    expect(pair!.summary.weekdayHEff).not.toBeNull();
    expect(pair!.summary.weekendHEff).not.toBeNull();
  });

  it("evaluates multi-tier Amtrak NEC pair newark -> philadelphia-30th with distinct service tiers", () => {
    const amtrak = loadShard("amtrak");
    const index = loadIndex();
    const orig = index.stations.find((s) => s.slug === "newark")!;
    const dest = index.stations.find((s) => s.slug === "philadelphia-30th")!;
    expect(orig?.feedStops?.amtrak).toBe("NWK");
    expect(dest?.feedStops?.amtrak).toBe("PHL");

    const trip = evaluateTripAcrossShards({
      originSlug: orig.slug,
      originName: orig.name,
      destSlug: dest.slug,
      destName: dest.name,
      shardEntries: [{ shard: amtrak, origStopId: "NWK", destStopId: "PHL" }],
    });

    expect(trip).not.toBeNull();
    expect(trip!.tiers.length).toBeGreaterThanOrEqual(2);
    const tierNames = trip!.tiers.map((t) => t.name);
    expect(tierNames).toContain("Northeast Regional");
    expect(tierNames).toContain("Acela");
    expect(trip!.combined.summary.weekdayHEff).not.toBeNull();
  });

  it("evaluates multi-feed merged pair mountain-view -> san-jose-diridon across Caltrain + VTA Rail", () => {
    const caltrain = loadShard("caltrain");
    const vta = loadShard("vta");
    const index = loadIndex();
    const orig = index.stations.find((s) => s.slug === "mountain-view")!;
    const dest = index.stations.find((s) => s.slug === "san-jose-diridon")!;

    const trip = evaluateTripAcrossShards({
      originSlug: orig.slug,
      originName: orig.name,
      destSlug: dest.slug,
      destName: dest.name,
      shardEntries: [
        { shard: caltrain, origStopId: orig.feedStops!.caltrain, destStopId: dest.feedStops!.caltrain },
        { shard: vta, origStopId: orig.feedStops!.vta, destStopId: dest.feedStops!.vta },
      ],
    });

    expect(trip).not.toBeNull();
    expect(trip!.operators).toEqual(["Caltrain", "VTA"]);
    expect(trip!.tiers.length).toBe(2);
    expect(trip!.tiers.every((t) => t.weekday.countRaw > 30)).toBe(true);
    expect(trip!.combined.weekday.countRaw).toBeGreaterThanOrEqual(
      Math.min(trip!.tiers[0].weekday.countRaw, trip!.tiers[1].weekday.countRaw),
    );

    const amtrak = loadShard("amtrak");
    const scOrig = index.stations.find((s) => s.slug === "santa-clara")!;
    const scTrip = evaluateTripAcrossShards({
      originSlug: scOrig.slug,
      originName: scOrig.name,
      destSlug: dest.slug,
      destName: dest.name,
      shardEntries: [
        { shard: caltrain, origStopId: scOrig.feedStops!.caltrain, destStopId: dest.feedStops!.caltrain },
        { shard: amtrak, origStopId: scOrig.feedStops!.amtrak, destStopId: dest.feedStops!.amtrak },
      ],
    });
    expect(scTrip).not.toBeNull();
    expect(scTrip!.operators).toEqual(["Caltrain", "Amtrak"]);
    expect(scTrip!.tiers.length).toBe(2);
    expect(scTrip!.combined.weekday.countRaw).toBeGreaterThan(scTrip!.tiers[0].weekday.countRaw);
  });

  it("builds non-preset station hub snapshots on demand", () => {
    const caltrain = loadShard("caltrain");
    const amtrak = loadShard("amtrak");

    const redwoodHub = evaluateStationHubFromShards({
      slug: "redwood-city",
      name: "Redwood City",
      location: "Redwood City, CA",
      shardEntries: [{ shard: caltrain, stopId: "redwood_city" }],
    });
    expect(redwoodHub.destinations.length).toBeGreaterThan(8);
    expect(redwoodHub.destinations.some((d) => d.destSlug === "mountain-view")).toBe(true);

    const newarkHub = evaluateStationHubFromShards({
      slug: "newark",
      name: "Newark",
      location: "Newark, NJ",
      shardEntries: [{ shard: amtrak, stopId: "NWK" }],
    });
    expect(newarkHub.destinations.length).toBeGreaterThan(5);
    expect(newarkHub.destinations.some((d) => d.destSlug === "philadelphia-30th")).toBe(true);
  });

  it("evaluates NYC corridors (MTA Subway 24/7 fast warm, Metro-North, Amtrak+NJT, PATH)", () => {
    const index = loadIndex();
    const mta = loadShard("mta-subway");
    const mnr = loadShard("mnr");
    const njt = loadShard("njt-rail");
    const pathShard = loadShard("path");
    const amtrak = loadShard("amtrak");

    const timesSq = index.stations.find((s) => s.slug === "times-sq-42-st")!;
    const unionSq = index.stations.find((s) => s.slug === "14-st-union-sq")!;
    expect(timesSq?.feedStops?.["mta-subway"]).toBe("127");
    expect(unionSq?.feedStops?.["mta-subway"]).toBe("635");

    const { value: subPair, medianMs: dtMs } = measureWarmMedianMs(() =>
      evaluatePairFromShard(mta, "127", "635"),
    );

    expect(subPair).not.toBeNull();
    expect(dtMs).toBeLessThan(45 * CI_TIMING_SCALE);
    expect(subPair!.weekday.evalWithTransfers.is247).toBe(true);
    expect(subPair!.summary.weekdayGrade).toBe("A★");
    expect(subPair!.summary.weekendGrade).toBe("B★");
    expect(subPair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(400);

    const gct = index.stations.find((s) => s.slug === "grand-central")!;
    const stamford = index.stations.find((s) => s.slug === "stamford")!;
    const mnrPair = evaluatePairFromShard(mnr, gct.feedStops!.mnr, stamford.feedStops!.mnr);
    expect(mnrPair).not.toBeNull();
    expect(mnrPair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(50);
    expect(mnrPair!.saturday.evalWithTransfers.countRaw).toBeGreaterThan(40);

    const nyp = index.stations.find((s) => s.slug === "ny-moynihan")!;
    const nwk = index.stations.find((s) => s.slug === "newark")!;
    const nypNwk = evaluateTripAcrossShards({
      originSlug: nyp.slug,
      originName: nyp.name,
      destSlug: nwk.slug,
      destName: nwk.name,
      shardEntries: [
        { shard: amtrak, origStopId: nyp.feedStops!.amtrak, destStopId: nwk.feedStops!.amtrak },
        { shard: njt, origStopId: nyp.feedStops!["njt-rail"], destStopId: nwk.feedStops!["njt-rail"] },
      ],
    });
    expect(nypNwk).not.toBeNull();
    expect(nypNwk!.operators).toContain("Amtrak");
    expect(nypNwk!.operators).toContain("NJ Transit Rail");
    expect(nypNwk!.tiers.length).toBeGreaterThanOrEqual(3);
    expect(nypNwk!.combined.weekday.countRaw).toBeGreaterThan(120);

    const wtc = index.stations.find((s) => s.slug === "world-trade-center")!;
    const pathPair = evaluatePairFromShard(pathShard, wtc.feedStops!.path, nwk.feedStops!.path);
    expect(pathPair).not.toBeNull();
    expect(pathPair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(80);
  });

  it("evaluates Chicago corridors (CTA fast warm, Purple+Red Howard transfer, Metra+Amtrak)", () => {
    const index = loadIndex();
    const cta = loadShard("cta");
    const metra = loadShard("metra");
    const amtrak = loadShard("amtrak");

    const clark = index.stations.find((s) => s.slug === "clark-lake")!;
    const ohare = index.stations.find((s) => s.slug === "ohare")!;
    expect(clark?.feedStops?.cta).toBe("40380");
    expect(ohare?.feedStops?.cta).toBe("40890");

    const { value: bluePair, medianMs: dtMs } = measureWarmMedianMs(() =>
      evaluatePairFromShard(cta, "40380", "40890"),
    );

    expect(bluePair).not.toBeNull();
    expect(dtMs).toBeLessThan(25 * CI_TIMING_SCALE);
    expect(bluePair!.weekday.evalWithTransfers.is247).toBe(true);
    expect(bluePair!.summary.weekdayGrade).toBe("A★");
    expect(bluePair!.summary.weekendGrade).toBe("A★");

    const cus = index.stations.find((s) => s.slug === "chicago-union")!;
    const naperville = index.stations.find((s) => s.slug === "naperville")!;
    const cusNpv = evaluateTripAcrossShards({
      originSlug: cus.slug,
      originName: cus.name,
      destSlug: naperville.slug,
      destName: naperville.name,
      shardEntries: [
        { shard: metra, origStopId: cus.feedStops!.metra, destStopId: naperville.feedStops!.metra },
        { shard: amtrak, origStopId: cus.feedStops!.amtrak, destStopId: naperville.feedStops!.amtrak },
      ],
    });
    expect(cusNpv).not.toBeNull();
    expect(cusNpv!.operators).toEqual(["Metra", "Amtrak"]);
    expect(cusNpv!.tiers.length).toBe(2);
    expect(cusNpv!.combined.weekday.countRaw).toBeGreaterThanOrEqual(30);

    const davis = index.stations.find((s) => s.slug === "davis-evanston")!;
    const davisClark = evaluatePairFromShard(cta, davis.feedStops!.cta, "40380");
    expect(davisClark).not.toBeNull();
    expect(davisClark!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(30);
    expect(davisClark!.summary.weekendGrade).toBe("—");

    const roosevelt = index.stations.find((s) => s.slug === "roosevelt-chicago")!;
    const davisRoosevelt = evaluatePairFromShard(cta, davis.feedStops!.cta, roosevelt.feedStops!.cta);
    expect(davisRoosevelt).not.toBeNull();
    expect(davisRoosevelt!.saturday.evalWithTransfers.countRaw).toBeGreaterThan(50);
    expect(davisRoosevelt!.sunday.evalWithTransfers.countRaw).toBeGreaterThan(50);
  });

  it("evaluates Bay Area expansion feeds (Muni Metro & SMART)", () => {
    const index = loadIndex();
    const muni = loadShard("muni");
    const smart = loadShard("smart");

    const embr = index.stations.find((s) => s.slug === "sf-embarcadero")!;
    const wp = index.stations.find((s) => s.slug === "west-portal")!;
    const muniPair = evaluatePairFromShard(muni, embr.feedStops!.muni, wp.feedStops!.muni);
    expect(muniPair).not.toBeNull();
    expect(muniPair!.weekday.evalWithTransfers.countRaw).toBeGreaterThan(150);
    expect(muniPair!.summary.weekdayGrade).toBe("B");

    const larkspur = index.stations.find((s) => s.slug === "smart-larkspur")!;
    const santaRosa = index.stations.find((s) => s.slug === "smart-santa-rosa-downtown")!;
    const smartPair = evaluatePairFromShard(smart, larkspur.feedStops!.smart, santaRosa.feedStops!.smart);
    expect(smartPair).not.toBeNull();
    expect(smartPair!.weekday.evalWithTransfers.countRaw).toBeGreaterThanOrEqual(20);
    expect(smartPair!.saturday.evalWithTransfers.countRaw).toBeGreaterThanOrEqual(10);
  });

  it("evaluates full reachable destination lists cleanly for Sunnyvale, Mountain View, and Times Sq", () => {
    const index = loadIndex();
    const sunnyvale = JSON.parse(
      fs.readFileSync(path.join(DATA_ROOT, "stations", "sunnyvale.json"), "utf8"),
    ) as StationHubSnapshot;

    expect(sunnyvale.destinations.length).toBeGreaterThanOrEqual(22);
    const destSlugs = sunnyvale.destinations.map((d) => d.destSlug);
    for (const expectedSlug of [
      "san-francisco-4th-king",
      "millbrae",
      "redwood-city",
      "palo-alto",
      "mountain-view",
      "san-jose-diridon",
      "lawrence",
      "california-avenue",
      "menlo-park",
      "broadway",
    ]) {
      expect(destSlugs).toContain(expectedSlug);
    }
    expect(sunnyvale.destinations[0]!.destSlug).toBe("san-francisco-4th-king");
    expect(sunnyvale.bestByTier.Regional?.wdGrade).toBe("D");

    const caltrain = loadShard("caltrain");
    const vta = loadShard("vta");
    const mta = loadShard("mta-subway");
    const stationImportance = new Map(
      index.stations.map((s) => [
        s.slug,
        { isFeatured: s.isFeatured, serviceCount: s.services.length },
      ]),
    );

    const mountainView = index.stations.find((s) => s.slug === "mountain-view")!;
    const mvHub = evaluateStationHubFromShards({
      slug: mountainView.slug,
      name: mountainView.name,
      location: mountainView.location,
      shardEntries: [
        { shard: caltrain, stopId: mountainView.feedStops!.caltrain },
        { shard: vta, stopId: mountainView.feedStops!.vta },
      ],
      stationImportance,
    });

    expect(mvHub.destinations.length).toBeGreaterThanOrEqual(45);
    const mvSlugs = mvHub.destinations.map((d) => d.destSlug);
    const caltrainCount = mvHub.destinations.filter((d) => d.operatorSlug === "caltrain").length;
    const vtaCount = mvHub.destinations.filter((d) => d.operatorSlug === "vta").length;
    expect(caltrainCount).toBeGreaterThanOrEqual(20);
    expect(vtaCount).toBeGreaterThanOrEqual(20);
    expect(mvSlugs).toContain("san-francisco-4th-king");
    expect(mvSlugs).toContain("san-jose-diridon");

    const top16 = mvHub.destinations.slice(0, 16);
    expect(top16.filter((d) => d.operatorSlug === "caltrain").length).toBeGreaterThanOrEqual(4);
    expect(top16.filter((d) => d.operatorSlug === "vta").length).toBeGreaterThanOrEqual(4);

    // Direct single-pass scoring parity vs. evaluatePairFromShard(..., { allowTransfers: false })
    const sunnyvaleEntry = index.stations.find((s) => s.slug === "sunnyvale")!;
    const sunnyvaleDirectHub = evaluateStationHubFromShards({
      slug: sunnyvaleEntry.slug,
      name: sunnyvaleEntry.name,
      location: sunnyvaleEntry.location,
      shardEntries: [{ shard: caltrain, stopId: sunnyvaleEntry.feedStops!.caltrain }],
      stationImportance,
      transferUpgradeLimit: 0,
    });
    const mvDirectHub = evaluateStationHubFromShards({
      slug: mountainView.slug,
      name: mountainView.name,
      location: mountainView.location,
      shardEntries: [
        { shard: caltrain, stopId: mountainView.feedStops!.caltrain },
        { shard: vta, stopId: mountainView.feedStops!.vta },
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
      { hub: sunnyvaleDirectHub, shard: caltrain, origStop: sunnyvaleEntry.feedStops!.caltrain, destSlug: "san-francisco-4th-king", feedId: "caltrain" },
      { hub: sunnyvaleDirectHub, shard: caltrain, origStop: sunnyvaleEntry.feedStops!.caltrain, destSlug: "palo-alto", feedId: "caltrain" },
      { hub: sunnyvaleDirectHub, shard: caltrain, origStop: sunnyvaleEntry.feedStops!.caltrain, destSlug: "broadway", feedId: "caltrain" },
      { hub: mvDirectHub, shard: vta, origStop: mountainView.feedStops!.vta, destSlug: "berryessa", feedId: "vta" },
    ];
    for (const chk of parityChecks) {
      const destEntry = index.stations.find((s) => s.slug === chk.destSlug)!;
      const pair = evaluatePairFromShard(
        chk.shard,
        chk.origStop,
        destEntry.feedStops![chk.feedId],
        { allowTransfers: false },
      )!;
      const row = chk.hub.destinations.find(
        (d) => d.destSlug === chk.destSlug && d.operatorSlug === chk.feedId,
      )!;
      expect(row).toBeDefined();
      expect(row.wdGrade).toBe(pair.summary.weekdayGrade);
      expect(row.weGrade).toBe(pair.summary.weekendGrade);
      if (pair.summary.weekdayHEff !== null) {
        expect(Math.abs((row.wdHEff ?? 0) - pair.summary.weekdayHEff)).toBeLessThanOrEqual(0.1);
      }
      if (pair.summary.weekendHEff !== null) {
        expect(Math.abs((row.weHEff ?? 0) - pair.summary.weekendHEff)).toBeLessThanOrEqual(0.1);
      }
    }

    const timesSq = index.stations.find((s) => s.slug === "times-sq-42-st")!;
    const t0 = performance.now();
    const timesSqHub = evaluateStationHubFromShards({
      slug: timesSq.slug,
      name: timesSq.name,
      location: timesSq.location,
      shardEntries: [{ shard: mta, stopId: timesSq.feedStops!["mta-subway"] }],
      stationImportance,
    });
    const elapsedMs = performance.now() - t0;
    expect(timesSqHub.destinations.length).toBeGreaterThanOrEqual(200);
    expect(elapsedMs).toBeLessThan(1500);

    // Verify compiled & dynamic serviceLines structure and track ordering
    const timesSqCompiled = JSON.parse(
      fs.readFileSync(path.join(DATA_ROOT, "stations", "times-sq-42-st.json"), "utf8"),
    ) as StationHubSnapshot;
    const tsqLines = timesSqCompiled.serviceLines ?? [];
    expect(tsqLines.map((l) => l.shortName)).toEqual([
      "1",
      "2",
      "3",
      "7",
      "A",
      "C",
      "E",
      "N",
      "Q",
      "R",
      "W",
      "S",
    ]);
    const rLine = tsqLines.find((l) => l.shortName === "R")!;
    expect(rLine.branches.length).toBe(2);
    expect(rLine.branches.some((b) => /Forest Hills/i.test(b.directionLabel))).toBe(true);
    expect(rLine.branches.some((b) => /Bay Ridge/i.test(b.directionLabel))).toBe(true);
    const sLine = tsqLines.find((l) => l.shortName === "S")!;
    expect(sLine.branches.length).toBe(1);
    expect(sLine.branches[0]!.directionLabel).toContain("Grand Central");

    const sunnyLines = sunnyvale.serviceLines ?? [];
    expect(sunnyLines.length).toBe(1);
    expect(sunnyLines[0]!.shortName).toBe("Caltrain");
    expect(sunnyLines[0]!.branches.length).toBe(2);
    const nbBranch = sunnyLines[0]!.branches.find((b) =>
      /San Francisco 4th & King/i.test(b.directionLabel),
    )!;
    const sbBranch = sunnyLines[0]!.branches.find((b) =>
      !/San Francisco 4th & King/i.test(b.directionLabel),
    )!;
    expect(nbBranch.destSlugs.length).toBe(19);
    expect(nbBranch.destSlugs[0]).toBe("mountain-view");
    expect(nbBranch.destSlugs[nbBranch.destSlugs.length - 1]).toBe("san-francisco-4th-king");
    const brIdx = nbBranch.destSlugs.indexOf("broadway");
    expect(brIdx).toBeGreaterThan(0);
    expect(nbBranch.destSlugs[brIdx - 1]).toBe("burlingame");
    expect(nbBranch.destSlugs[brIdx + 1]).toBe("millbrae");
    expect(sbBranch.destSlugs.length).toBe(5);
    expect(sbBranch.destSlugs[0]).toBe("lawrence");

    const mvLines = mvHub.serviceLines ?? [];
    expect(mvLines.map((l) => l.shortName)).toEqual(["Caltrain", "Orange Line"]);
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
      fs.readFileSync(path.join(DATA_ROOT, "stations", "ny-moynihan.json"), "utf8"),
    ) as StationHubSnapshot;
    expect((nyPenn.serviceLines ?? []).some((l) => l.shortName === "NJCL")).toBe(true);

    const sjd = JSON.parse(
      fs.readFileSync(path.join(DATA_ROOT, "stations", "san-jose-diridon.json"), "utf8"),
    ) as StationHubSnapshot;
    const sjdGreen = (sjd.serviceLines ?? []).find((l) => l.operatorSlug === "vta")!;
    for (const br of sjdGreen.branches) {
      expect(br.directionLabel).not.toMatch(/NOT A PUBLIC STOP/i);
    }
  });
});
