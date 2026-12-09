import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';

import {
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import type {
  FeedScheduleShard,
  OdSummary,
  SiteIndex,
  StationHubSnapshot,
  StationServiceLine,
  TripSnapshot,
} from '../src/core/types.js';
import {
  normalizeStopIdList,
  type WasmStationImportanceEntry,
  WasmShardEvaluator,
} from '../src/core/wasm-evaluator.js';

interface LatencyStats {
  minMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
}

function summarizeMs(samples: readonly number[]): LatencyStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const medianMs =
    n % 2 === 1
      ? sorted[Math.floor(n / 2)]
      : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95Idx = Math.min(n - 1, Math.floor(0.95 * (n - 1)));
  return {
    minMs: sorted[0],
    medianMs,
    p95Ms: sorted[p95Idx],
    maxMs: sorted[n - 1],
  };
}

function fmtKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function fmtMs(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

function diffNum(a: number | null, b: number | null): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null || b === null) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.abs(a - b);
}

function compareSummary(
  label: string,
  tsSum: OdSummary,
  wasmSum: OdSummary,
  diffs: string[],
): number {
  let maxDelta = 0;
  if (tsSum.weekdayGrade !== wasmSum.weekdayGrade) {
    diffs.push(
      `${label}: wdGrade TS=${tsSum.weekdayGrade} WASM=${wasmSum.weekdayGrade}`,
    );
  }
  if (tsSum.weekendGrade !== wasmSum.weekendGrade) {
    diffs.push(
      `${label}: weGrade TS=${tsSum.weekendGrade} WASM=${wasmSum.weekendGrade}`,
    );
  }
  if (tsSum.directWeekdayGrade !== wasmSum.directWeekdayGrade) {
    diffs.push(
      `${label}: dirWdGrade TS=${tsSum.directWeekdayGrade} WASM=${wasmSum.directWeekdayGrade}`,
    );
  }
  if (tsSum.directWeekendGrade !== wasmSum.directWeekendGrade) {
    diffs.push(
      `${label}: dirWeGrade TS=${tsSum.directWeekendGrade} WASM=${wasmSum.directWeekendGrade}`,
    );
  }
  if (tsSum.condenseDaily !== wasmSum.condenseDaily) {
    diffs.push(
      `${label}: condenseDaily TS=${String(tsSum.condenseDaily)} WASM=${String(wasmSum.condenseDaily)}`,
    );
  }
  for (const [k, d] of [
    ['wdHEff', diffNum(tsSum.weekdayHEff, wasmSum.weekdayHEff)],
    ['weHEff', diffNum(tsSum.weekendHEff, wasmSum.weekendHEff)],
    ['dirWdHEff', diffNum(tsSum.directWeekdayHEff, wasmSum.directWeekdayHEff)],
    ['dirWeHEff', diffNum(tsSum.directWeekendHEff, wasmSum.directWeekendHEff)],
  ] as const) {
    if (d > maxDelta) {
      maxDelta = d;
    }
    if (d > 0.001) {
      diffs.push(`${label}: ${k} delta=${d}`);
    }
  }
  return maxDelta;
}

function compareServiceLines(
  stationSlug: string,
  tsLines: readonly StationServiceLine[] | undefined,
  wasmLines: readonly StationServiceLine[] | undefined,
): string[] {
  const diffs: string[] = [];
  const a = tsLines ?? [];
  const b = wasmLines ?? [];
  if (a.length !== b.length) {
    diffs.push(
      `${stationSlug}: serviceLines len TS=${a.length} WASM=${b.length}`,
    );
    return diffs;
  }
  for (let i = 0; i < a.length; i++) {
    const la = a[i];
    const lb = b[i];
    if (
      la.id !== lb.id ||
      la.shortName !== lb.shortName ||
      la.color !== lb.color ||
      la.wdTrips !== lb.wdTrips ||
      JSON.stringify(la.branches) !== JSON.stringify(lb.branches)
    ) {
      diffs.push(
        `${stationSlug}: serviceLines[${i}] mismatch TS=${la.id}(${la.shortName}, ${la.wdTrips}, ${la.branches.length}br) vs WASM=${lb.id}(${lb.shortName}, ${lb.wdTrips}, ${lb.branches.length}br)`,
      );
    }
  }
  return diffs;
}

function measureDistWorkerGzipBytes(repoRoot: string): number | null {
  const distServer = join(repoRoot, 'dist', 'server');
  if (!existsSync(distServer)) {
    return null;
  }
  let totalGzip = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.name.endsWith('.mjs') ||
        entry.name.endsWith('.js') ||
        entry.name.endsWith('.wasm')
      ) {
        totalGzip += gzipSync(readFileSync(full), {level: 9}).byteLength;
      }
    }
  };
  walk(distServer);
  return totalGzip;
}

async function main(): Promise<void> {
  const repoRoot = resolve(import.meta.dirname, '..');
  const v1Dir = join(repoRoot, 'public', 'data', 'v1');
  const feedsJsonDir = join(v1Dir, 'feeds');
  const benchCapnpDir = join(repoRoot, 'target', 'bench-shards');
  const wasmPath = join(repoRoot, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');

  if (!existsSync(wasmPath)) {
    throw new Error(
      `Missing ${wasmPath}. Run "npm run build:wasm" before benchmarking.`,
    );
  }
  mkdirSync(benchCapnpDir, {recursive: true});

  console.log("=== 1. Converting 13 schedule shards JSON -> Cap'n Proto ===");
  execFileSync(
    'cargo',
    [
      'run',
      '--release',
      '-p',
      'waitgrade-core',
      '--bin',
      'shard_convert',
      '--',
      '--dir',
      feedsJsonDir,
      benchCapnpDir,
    ],
    {cwd: repoRoot, stdio: 'inherit'},
  );

  const jsonFiles = readdirSync(feedsJsonDir)
    .filter((f) => f.endsWith('.schedule.json'))
    .sort();
  const jsonTextByFeed = new Map<string, string>();
  const jsonShardByFeed = new Map<string, FeedScheduleShard>();
  const capnpBytesByFeed = new Map<string, Uint8Array>();

  console.log('\n=== 2. Schedule Shard Size Comparison (all 13 feeds) ===');
  console.log(
    [
      'Feed'.padEnd(14),
      'JSON Raw'.padStart(10),
      'JSON Gz'.padStart(10),
      'Capnp Raw'.padStart(11),
      'Capnp Gz'.padStart(10),
      'Raw Ratio'.padStart(10),
      'Gz Ratio'.padStart(10),
    ].join(' | '),
  );
  console.log('-'.repeat(90));

  let totJsonRaw = 0;
  let totJsonGz = 0;
  let totCapRaw = 0;
  let totCapGz = 0;

  for (const fname of jsonFiles) {
    const feedId = fname.replace(/\.schedule\.json$/, '');
    const jsonBuf = readFileSync(join(feedsJsonDir, fname));
    const jsonText = jsonBuf.toString('utf8');
    const capnpBuf = readFileSync(
      join(benchCapnpDir, `${feedId}.schedule.capnp.bin`),
    );
    const jsonGz = gzipSync(jsonBuf, {level: 9}).byteLength;
    const capGz = gzipSync(capnpBuf, {level: 9}).byteLength;

    totJsonRaw += jsonBuf.byteLength;
    totJsonGz += jsonGz;
    totCapRaw += capnpBuf.byteLength;
    totCapGz += capGz;

    jsonTextByFeed.set(feedId, jsonText);
    jsonShardByFeed.set(feedId, JSON.parse(jsonText) as FeedScheduleShard);
    capnpBytesByFeed.set(feedId, new Uint8Array(capnpBuf));

    console.log(
      [
        feedId.padEnd(14),
        fmtKb(jsonBuf.byteLength).padStart(10),
        fmtKb(jsonGz).padStart(10),
        fmtKb(capnpBuf.byteLength).padStart(11),
        fmtKb(capGz).padStart(10),
        `${(jsonBuf.byteLength / capnpBuf.byteLength).toFixed(2)}x`.padStart(
          10,
        ),
        `${(jsonGz / capGz).toFixed(2)}x`.padStart(10),
      ].join(' | '),
    );
  }
  console.log('-'.repeat(90));
  console.log(
    [
      'TOTAL'.padEnd(14),
      fmtKb(totJsonRaw).padStart(10),
      fmtKb(totJsonGz).padStart(10),
      fmtKb(totCapRaw).padStart(11),
      fmtKb(totCapGz).padStart(10),
      `${(totJsonRaw / totCapRaw).toFixed(2)}x`.padStart(10),
      `${(totJsonGz / totCapGz).toFixed(2)}x`.padStart(10),
    ].join(' | '),
  );

  const wasmBytes = readFileSync(wasmPath);
  const wasmGzBytes = gzipSync(wasmBytes, {level: 9}).byteLength;
  const baseWorkerGz = measureDistWorkerGzipBytes(repoRoot);
  console.log('\n=== 3. WASM Module & Workers Bundle Budget ===');
  console.log(
    `waitgrade_wasm.wasm: ${fmtKb(wasmBytes.byteLength)} raw / ${fmtKb(wasmGzBytes)} gzip (limit check: < 500 KB gz)`,
  );
  if (baseWorkerGz !== null) {
    const projected = baseWorkerGz + wasmGzBytes;
    console.log(
      `Existing dist/server JS gzip: ${fmtKb(baseWorkerGz)} -> Projected Worker + WASM gzip: ${fmtKb(projected)} / 3072.0 KB Free limit (${((projected / (3 * 1024 * 1024)) * 100).toFixed(1)}%)`,
    );
  }

  const compiledWasmModule = await WebAssembly.compile(
    new Uint8Array(wasmBytes),
  );
  const siteIndex = JSON.parse(
    readFileSync(join(v1Dir, 'index.json'), 'utf8'),
  ) as SiteIndex;

  const stationBySlug = new Map(siteIndex.stations.map((s) => [s.slug, s]));
  const tsImportanceMap = new Map<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >();
  const wasmImportanceObj: Record<string, WasmStationImportanceEntry> = {};
  for (const st of siteIndex.stations) {
    tsImportanceMap.set(st.slug, {
      isFeatured: st.isFeatured,
      serviceCount: st.services.length,
    });
    wasmImportanceObj[st.slug] = {
      isFeatured: st.isFeatured,
      serviceCount: st.services.length,
    };
  }

  const warmEvaluator = await WasmShardEvaluator.fromModule(compiledWasmModule);
  warmEvaluator.setStationImportance(wasmImportanceObj);
  const ensureWasmShards = (
    evalr: WasmShardEvaluator,
    feedIds: readonly string[],
  ) => {
    for (const fid of feedIds) {
      if (!evalr.hasShard(fid)) {
        const bytes = capnpBytesByFeed.get(fid);
        if (!bytes) {
          throw new Error(`Missing capnp bytes for feed ${fid}`);
        }
        evalr.loadShard(fid, bytes);
      }
    }
  };

  console.log('\n=== 4. Cold-Start & Warm Latency Benchmarks (N=30) ===');
  const hubTargets = [
    'usnyc-tsq',
    'usnyc-nyp',
    'ussfo-mlbr',
    'ussjc-snv',
  ] as const;

  const WARM_ITERS = 30;
  for (const slug of hubTargets) {
    const st = stationBySlug.get(slug);
    if (!st || !st.feedStops) {
      throw new Error(`Benchmark station ${slug} missing feedStops`);
    }
    const feedIds = st.feeds ?? Object.keys(st.feedStops);
    const feedStops = st.feedStops;

    // Cold TS: parse shard JSONs freshly (new object -> misses WeakMap derived index) + eval
    const tColdTsStart = performance.now();
    const coldTsEntries = feedIds.map((fid) => ({
      shard: JSON.parse(jsonTextByFeed.get(fid) as string) as FeedScheduleShard,
      stopId: feedStops[fid],
    }));
    evaluateStationHubFromShards({
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: coldTsEntries,
      stationImportance: tsImportanceMap,
      transferUpgradeLimit: 12,
    });
    const coldTsMs = performance.now() - tColdTsStart;

    // Cold WASM (from precompiled Worker WebAssembly.Module: instantiate + load_shard + eval)
    const tColdModStart = performance.now();
    const coldModEval = await WasmShardEvaluator.fromModule(compiledWasmModule);
    coldModEval.setStationImportance(wasmImportanceObj);
    ensureWasmShards(coldModEval, feedIds);
    coldModEval.evaluateStationHub({
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: feedIds.map((fid) => ({
        feedId: fid,
        stopIds: normalizeStopIdList(feedStops[fid]),
      })),
      transferUpgradeLimit: 12,
    });
    const coldModMs = performance.now() - tColdModStart;
    const wasmMemKb = coldModEval.memoryByteLength() / 1024;

    // Warm TS (WeakMap derived index hit)
    const warmTsEntries = feedIds.map((fid) => ({
      shard: jsonShardByFeed.get(fid) as FeedScheduleShard,
      stopId: feedStops[fid],
    }));
    evaluateStationHubFromShards({
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: warmTsEntries,
      stationImportance: tsImportanceMap,
      transferUpgradeLimit: 12,
    });
    const tsWarmSamples: number[] = [];
    for (let i = 0; i < WARM_ITERS; i++) {
      const t0 = performance.now();
      evaluateStationHubFromShards({
        code: st.code,
        slug: st.slug,
        name: st.name,
        location: st.location,
        city: st.city,
        citySlug: st.citySlug,
        shardEntries: warmTsEntries,
        stationImportance: tsImportanceMap,
        transferUpgradeLimit: 12,
      });
      tsWarmSamples.push(performance.now() - t0);
    }

    // Warm WASM
    ensureWasmShards(warmEvaluator, feedIds);
    const hubReq = {
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: feedIds.map((fid) => ({
        feedId: fid,
        stopIds: normalizeStopIdList(feedStops[fid]),
      })),
      transferUpgradeLimit: 12,
    };
    warmEvaluator.evaluateStationHub(hubReq);
    const wasmWarmSamples: number[] = [];
    for (let i = 0; i < WARM_ITERS; i++) {
      const t0 = performance.now();
      warmEvaluator.evaluateStationHub(hubReq);
      wasmWarmSamples.push(performance.now() - t0);
    }

    const tsStats = summarizeMs(tsWarmSamples);
    const wasmStats = summarizeMs(wasmWarmSamples);
    console.log(
      `HUB ${slug} (${feedIds.join('+')}): Cold TS=${fmtMs(coldTsMs)} vs WASM(mod+load)=${fmtMs(coldModMs)} | Warm med TS=${fmtMs(tsStats.medianMs)} WASM=${fmtMs(wasmStats.medianMs)} (${(tsStats.medianMs / wasmStats.medianMs).toFixed(2)}x) | p95 TS=${fmtMs(tsStats.p95Ms)} WASM=${fmtMs(wasmStats.p95Ms)} | WASM mem=${wasmMemKb.toFixed(0)} KB`,
    );
  }

  const tripTargets: ReadonlyArray<readonly [string, string]> = [
    ['usnyc-tsq', 'usnyc-usq'],
    ['usnyc-nyp', 'usnwk-nwk'],
    ['usnyc-nyp', 'uswas-was'],
    ['uschi-clk', 'uschi-ord'],
    ['ussfo-powl', 'usoak-mcar'],
  ];

  for (const [oSlug, dSlug] of tripTargets) {
    const oSt = stationBySlug.get(oSlug);
    const dSt = stationBySlug.get(dSlug);
    if (!oSt?.feedStops || !dSt?.feedStops) {
      throw new Error(`Missing feedStops for ${oSlug} -> ${dSlug}`);
    }
    const oFs = oSt.feedStops;
    const dFs = dSt.feedStops;
    const sharedFeeds = Object.keys(oFs).filter((fid) => fid in dFs);

    const tColdTs = performance.now();
    const coldTsEntries = sharedFeeds.map((fid) => ({
      shard: JSON.parse(jsonTextByFeed.get(fid) as string) as FeedScheduleShard,
      origStopId: oFs[fid],
      destStopId: dFs[fid],
    }));
    evaluateTripAcrossShards({
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: coldTsEntries,
    });
    const coldTsMs = performance.now() - tColdTs;

    const tColdMod = performance.now();
    const coldMod = await WasmShardEvaluator.fromModule(compiledWasmModule);
    ensureWasmShards(coldMod, sharedFeeds);
    coldMod.evaluateTrip({
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: sharedFeeds.map((fid) => ({
        feedId: fid,
        origStopIds: normalizeStopIdList(oFs[fid]),
        destStopIds: normalizeStopIdList(dFs[fid]),
      })),
    });
    const coldModMs = performance.now() - tColdMod;

    const warmTsEntries = sharedFeeds.map((fid) => ({
      shard: jsonShardByFeed.get(fid) as FeedScheduleShard,
      origStopId: oFs[fid],
      destStopId: dFs[fid],
    }));
    evaluateTripAcrossShards({
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: warmTsEntries,
    });
    const tsSamples: number[] = [];
    for (let i = 0; i < WARM_ITERS; i++) {
      const t0 = performance.now();
      evaluateTripAcrossShards({
        originCode: oSt.code,
        originSlug: oSt.slug,
        originName: oSt.name,
        destCode: dSt.code,
        destSlug: dSt.slug,
        destName: dSt.name,
        shardEntries: warmTsEntries,
      });
      tsSamples.push(performance.now() - t0);
    }

    ensureWasmShards(warmEvaluator, sharedFeeds);
    const req = {
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: sharedFeeds.map((fid) => ({
        feedId: fid,
        origStopIds: normalizeStopIdList(oFs[fid]),
        destStopIds: normalizeStopIdList(dFs[fid]),
      })),
    };
    warmEvaluator.evaluateTrip(req);
    const wasmSamples: number[] = [];
    for (let i = 0; i < WARM_ITERS; i++) {
      const t0 = performance.now();
      warmEvaluator.evaluateTrip(req);
      wasmSamples.push(performance.now() - t0);
    }

    const tsStats = summarizeMs(tsSamples);
    const wasmStats = summarizeMs(wasmSamples);
    console.log(
      `O-D ${oSlug}->${dSlug} (${sharedFeeds.join('+')}): Cold TS=${fmtMs(coldTsMs)} vs WASM(mod+load)=${fmtMs(coldModMs)} | Warm med TS=${fmtMs(tsStats.medianMs)} WASM=${fmtMs(wasmStats.medianMs)} (${(tsStats.medianMs / wasmStats.medianMs).toFixed(2)}x) | p95 TS=${fmtMs(tsStats.p95Ms)} WASM=${fmtMs(wasmStats.p95Ms)}`,
    );
  }

  console.log(
    '\n=== 5. Exhaustive TS vs WASM Parity Audit (all GTFS featured stations & trips) ===',
  );
  const diffs: string[] = [];
  let maxDeltaHEff = 0;
  let stationsChecked = 0;
  let tripsChecked = 0;

  for (const st of siteIndex.stations) {
    if (!st.isFeatured || !st.feedStops) {
      continue;
    }
    const feedIds = st.feeds ?? Object.keys(st.feedStops);
    const feedStops = st.feedStops;
    ensureWasmShards(warmEvaluator, feedIds);

    const tsSnap: StationHubSnapshot = evaluateStationHubFromShards({
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: feedIds.map((fid) => ({
        shard: jsonShardByFeed.get(fid) as FeedScheduleShard,
        stopId: feedStops[fid],
      })),
      stationImportance: tsImportanceMap,
      transferUpgradeLimit: 12,
    });

    const wasmSnap: StationHubSnapshot = warmEvaluator.evaluateStationHub({
      code: st.code,
      slug: st.slug,
      name: st.name,
      location: st.location,
      city: st.city,
      citySlug: st.citySlug,
      shardEntries: feedIds.map((fid) => ({
        feedId: fid,
        stopIds: normalizeStopIdList(feedStops[fid]),
      })),
      transferUpgradeLimit: 12,
    });

    if (
      JSON.stringify(tsSnap.services) !== JSON.stringify(wasmSnap.services) ||
      JSON.stringify(tsSnap.sampleDates) !==
        JSON.stringify(wasmSnap.sampleDates)
    ) {
      diffs.push(`${st.slug}: services or sampleDates mismatch`);
    }
    if (
      JSON.stringify(tsSnap.bestByTier) !== JSON.stringify(wasmSnap.bestByTier)
    ) {
      diffs.push(`${st.slug}: bestByTier mismatch`);
    }
    if (tsSnap.destinations.length !== wasmSnap.destinations.length) {
      diffs.push(
        `${st.slug}: destinations.length TS=${tsSnap.destinations.length} WASM=${wasmSnap.destinations.length}`,
      );
    } else {
      for (let i = 0; i < tsSnap.destinations.length; i++) {
        const a = tsSnap.destinations[i];
        const b = wasmSnap.destinations[i];
        if (
          a.destSlug !== b.destSlug ||
          a.wdGrade !== b.wdGrade ||
          a.weGrade !== b.weGrade ||
          a.wdCount !== b.wdCount ||
          a.weCount !== b.weCount ||
          a.durMin !== b.durMin ||
          a.isPartWeek !== b.isPartWeek
        ) {
          diffs.push(
            `${st.slug}: dest[${i}] mismatch TS=${a.destSlug}(${a.wdGrade}/${a.weGrade}) vs WASM=${b.destSlug}(${b.wdGrade}/${b.weGrade})`,
          );
        }
        const dWd = diffNum(a.wdHEff, b.wdHEff);
        const dWe = diffNum(a.weHEff, b.weHEff);
        maxDeltaHEff = Math.max(maxDeltaHEff, dWd, dWe);
        if (dWd > 0.001 || dWe > 0.001) {
          diffs.push(`${st.slug}->${a.destSlug}: hEff delta (${dWd}, ${dWe})`);
        }
      }
    }
    diffs.push(
      ...compareServiceLines(
        st.slug,
        tsSnap.serviceLines,
        wasmSnap.serviceLines,
      ),
    );
    stationsChecked++;
  }

  for (const ft of siteIndex.featuredTrips) {
    const oSt = stationBySlug.get(ft.originSlug);
    const dSt = stationBySlug.get(ft.destSlug);
    if (!oSt?.feedStops || !dSt?.feedStops) {
      continue;
    }
    const oFs = oSt.feedStops;
    const dFs = dSt.feedStops;
    const sharedFeeds = Object.keys(oFs).filter((fid) => fid in dFs);
    if (sharedFeeds.length === 0) {
      continue;
    }

    ensureWasmShards(warmEvaluator, sharedFeeds);
    const tsTrip: TripSnapshot | null = evaluateTripAcrossShards({
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: sharedFeeds.map((fid) => ({
        shard: jsonShardByFeed.get(fid) as FeedScheduleShard,
        origStopId: oFs[fid],
        destStopId: dFs[fid],
      })),
    });

    const wasmTrip: TripSnapshot | null = warmEvaluator.evaluateTrip({
      originCode: oSt.code,
      originSlug: oSt.slug,
      originName: oSt.name,
      destCode: dSt.code,
      destSlug: dSt.slug,
      destName: dSt.name,
      shardEntries: sharedFeeds.map((fid) => ({
        feedId: fid,
        origStopIds: normalizeStopIdList(oFs[fid]),
        destStopIds: normalizeStopIdList(dFs[fid]),
      })),
    });

    if (!tsTrip || !wasmTrip) {
      if (tsTrip !== wasmTrip) {
        diffs.push(`${ft.tripSlug}: null mismatch`);
      }
      continue;
    }

    if (
      tsTrip.tier !== wasmTrip.tier ||
      Math.abs(tsTrip.distanceKm - wasmTrip.distanceKm) > 0.001 ||
      JSON.stringify(tsTrip.operators) !== JSON.stringify(wasmTrip.operators) ||
      JSON.stringify(tsTrip.modes) !== JSON.stringify(wasmTrip.modes) ||
      tsTrip.fastestDurMin !== wasmTrip.fastestDurMin ||
      tsTrip.medianDurMin !== wasmTrip.medianDurMin
    ) {
      diffs.push(`${ft.tripSlug}: top-level trip metadata mismatch`);
    }

    maxDeltaHEff = Math.max(
      maxDeltaHEff,
      compareSummary(
        `${ft.tripSlug}:combined`,
        tsTrip.combined.summary,
        wasmTrip.combined.summary,
        diffs,
      ),
      compareSummary(
        `${ft.tripSlug}:directOnly`,
        tsTrip.directOnlySummary,
        wasmTrip.directOnlySummary,
        diffs,
      ),
    );

    if (tsTrip.tiers.length !== wasmTrip.tiers.length) {
      diffs.push(
        `${ft.tripSlug}: tiers.length TS=${tsTrip.tiers.length} WASM=${wasmTrip.tiers.length}`,
      );
    } else {
      for (let i = 0; i < tsTrip.tiers.length; i++) {
        const ta = tsTrip.tiers[i];
        const tb = wasmTrip.tiers[i];
        if (ta.slug !== tb.slug || ta.name !== tb.name) {
          diffs.push(`${ft.tripSlug}: tier[${i}] ${ta.slug} != ${tb.slug}`);
        }
        maxDeltaHEff = Math.max(
          maxDeltaHEff,
          compareSummary(
            `${ft.tripSlug}:${ta.slug}`,
            ta.summary,
            tb.summary,
            diffs,
          ),
        );
      }
    }
    tripsChecked++;
  }

  console.log(
    `Checked ${stationsChecked} GTFS featured stations and ${tripsChecked} GTFS featured trips.`,
  );
  console.log(`max |delta hEff| = ${maxDeltaHEff.toFixed(6)}`);
  console.log(`Total parity diffs = ${diffs.length}`);
  if (diffs.length > 0) {
    for (const d of diffs.slice(0, 20)) {
      console.error(`  DIFF: ${d}`);
    }
    process.exit(1);
  }
}

void main();
