import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {
  type CuratedStationConfig,
  type CuratedTripConfig,
  type FeedDataConfig,
  type PiecewiseDepSpec,
  slugifyCity,
} from '../src/core/config-types.js';
import {loadExportedConfig} from './load-config.js';
import {
  GtfsFeed,
  haversineKm,
  makePiecewiseDepartures,
  type RepresentativeDatesMap,
} from '../src/core/gtfs-parser.js';
import {computeHEff, roundTo} from '../src/core/headway.js';
import {buildOdSummary, evaluateMultiTierPair} from '../src/core/pareto.js';
import {
  type RouteTierInfo,
  buildScheduleShard,
  evaluateStationHubFromShards,
  evaluateTripAcrossShards,
} from '../src/core/schedule-shard.js';
import {
  TIER_ORDER,
  displayGradeRank,
  tierForDistance,
} from '../src/core/tiers.js';
import type {
  DistanceTier,
  FeedScheduleShard,
  Itinerary,
  ModeCode,
  OdDayEvaluation,
  RegionId,
  StationDestinationRow,
  StationHubSnapshot,
  StationServiceLine,
  SiteIndex,
  TierWinner,
  TripComparison,
  TripSnapshot,
} from '../src/core/types.js';

const DEFAULT_FEEDS_DIR =
  process.env.WAITGRADE_FEEDS_DIR ?? join(process.cwd(), '.cache', 'feeds');

interface LoadedFeed {
  feed: GtfsFeed;
  repDates: RepresentativeDatesMap;
  cfg: FeedDataConfig;
}

interface RegistryEntry {
  code: string;
  slug: string;
  name: string;
  city: string;
  citySlug: string;
  location: string;
  region: RegionId;
  services: Set<string>;
  modes: Set<ModeCode>;
  feedStops: Record<string, string | string[]>;
  isFeatured: boolean;
  destinationCount: number;
  weekdayTrips: number;
  aliases: Set<string>;
}

function getArgFeedsDir(): string {
  const idx = process.argv.indexOf('--feeds-dir');
  if (idx !== -1 && process.argv[idx + 1]) {
    return resolve(process.argv[idx + 1]);
  }
  return resolve(DEFAULT_FEEDS_DIR);
}

function getTargetIsoDate(defaultDate: string): string {
  if (
    process.argv.includes('--auto-date') ||
    process.env.WAITGRADE_TARGET_DATE === 'auto'
  ) {
    return new Date().toISOString().slice(0, 10);
  }
  if (process.env.WAITGRADE_TARGET_DATE) {
    return process.env.WAITGRADE_TARGET_DATE.trim();
  }
  return defaultDate;
}

function titleCaseIfAllCaps(s: string): string {
  if (s.length <= 4 || s !== s.toUpperCase() || !/[A-Z]/.test(s)) {
    return s;
  }
  const keepUpper = new Set([
    'SFO',
    'NYC',
    'NY',
    'NJ',
    'NJT',
    'LIRR',
    'PATH',
    'BART',
    'MNR',
    'CTA',
    'VTA',
    'JFK',
    'EWR',
    'OTC',
    'CUS',
    'UN',
  ]);
  return s
    .split(/\s+/)
    .map((w) => {
      if (keepUpper.has(w)) {
        return w;
      }
      return w.replace(/[A-Za-z]+/g, (part) =>
        keepUpper.has(part.toUpperCase())
          ? part.toUpperCase()
          : part[0].toUpperCase() + part.slice(1).toLowerCase(),
      );
    })
    .join(' ');
}

function cleanAutoStationName(raw: string): string {
  let s = titleCaseIfAllCaps(raw.trim());
  s = s.replace(/\s+Amtrak\s+Station$/i, '');
  s = s.replace(/\s+Caltrain\s+Station$/i, '');
  if (
    !/(Union Station|Penn Station|Tokyo Station|Osaka Station|Kyoto Station|30th St Station|Grand Central Terminal|Millennium Station)$/i.test(
      s,
    )
  ) {
    s = s.replace(/\s+Station$/i, '');
  }
  return s.trim() || raw.trim();
}

function slugifyStationName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'station'
  );
}

function normalizeDirectionalLabel(s: string): string {
  return s
    .replace(/^Metro\s+/i, '')
    .replace(
      /\s*\/\s*(Downtown|Downtn|Outbound|Outbd|Inbound|Inbd|Bayview|Caltrain|Balboa Park)$/i,
      '',
    )
    .replace(/\s+(Outbound|Outbd|Inbound|Inbd|Arrive)$/i, '')
    .replace(/\s+Station$/i, '')
    .trim()
    .toLowerCase();
}

function applyFeedNormalization(feed: GtfsFeed, cfg: FeedDataConfig): void {
  const tripCounts = new Map<string, number>();
  const activeStops = new Set<string>();
  for (const stops of feed.tripStops.values()) {
    const seen = new Set<string>();
    for (const s of stops) {
      activeStops.add(s.canonId);
      if (!seen.has(s.canonId)) {
        seen.add(s.canonId);
        tripCounts.set(s.canonId, (tripCounts.get(s.canonId) ?? 0) + 1);
      }
    }
  }

  const explicitTargets = new Set<string>();
  if (cfg.stopMerges && cfg.stopMerges.length > 0) {
    const remap = new Map<string, string>();
    const names = new Map<string, string>();
    for (const rule of cfg.stopMerges) {
      explicitTargets.add(rule.target);
      for (const alias of rule.aliases) {
        if (alias !== rule.target) {
          remap.set(alias, rule.target);
        }
      }
      if (rule.name) {
        names.set(rule.target, rule.name);
      }
    }
    feed.applyStopCanonicalMap(remap, names);
  }

  if (cfg.mergeTransfers && feed.transfers.length > 0) {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x) ?? x;
      if (p === x) {
        return x;
      }
      const r = find(p);
      parent.set(x, r);
      return r;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) {
        parent.set(rb, ra);
      }
    };

    for (const cid of feed.canonicalMeta.keys()) {
      parent.set(cid, cid);
    }
    for (const tr of feed.transfers) {
      const a = feed.stopToCanon.get(tr.fromStopId) ?? tr.fromStopId;
      const b = feed.stopToCanon.get(tr.toStopId) ?? tr.toStopId;
      if (a !== b && feed.canonicalMeta.has(a) && feed.canonicalMeta.has(b)) {
        union(a, b);
      }
    }

    const comps = new Map<string, string[]>();
    for (const cid of feed.canonicalMeta.keys()) {
      const root = find(cid);
      let list = comps.get(root);
      if (!list) {
        list = [];
        comps.set(root, list);
      }
      list.push(cid);
    }

    const trRemap = new Map<string, string>();
    for (const members of comps.values()) {
      if (members.length <= 1) {
        continue;
      }
      members.sort((a, b) => {
        const aExp = explicitTargets.has(a) ? 1 : 0;
        const bExp = explicitTargets.has(b) ? 1 : 0;
        if (aExp !== bExp) {
          return bExp - aExp;
        }
        const diff = (tripCounts.get(b) ?? 0) - (tripCounts.get(a) ?? 0);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      const rep = members[0];
      for (const m of members) {
        if (m !== rep) {
          trRemap.set(m, rep);
        }
      }
    }
    if (trRemap.size > 0) {
      feed.applyStopCanonicalMap(trRemap);
    }
  }

  if (cfg.mergeDirectionalStops) {
    const groups: Array<{
      norm: string;
      lat: number;
      lon: number;
      ids: string[];
    }> = [];
    for (const cid of Array.from(activeStops).sort()) {
      const meta = feed.canonicalMeta.get(cid);
      if (!meta) {
        continue;
      }
      const nk = normalizeDirectionalLabel(meta.name);
      if (!nk) {
        continue;
      }
      let match:
        {norm: string; lat: number; lon: number; ids: string[]} | undefined;
      for (const g of groups) {
        if (
          g.norm === nk &&
          haversineKm(g.lat, g.lon, meta.lat, meta.lon) < 0.22
        ) {
          match = g;
          break;
        }
      }
      if (!match) {
        match = {norm: nk, lat: meta.lat, lon: meta.lon, ids: []};
        groups.push(match);
      }
      match.ids.push(cid);
    }

    const dirRemap = new Map<string, string>();
    for (const g of groups) {
      if (g.ids.length <= 1) {
        continue;
      }
      g.ids.sort((a, b) => {
        const aExp = explicitTargets.has(a) ? 1 : 0;
        const bExp = explicitTargets.has(b) ? 1 : 0;
        if (aExp !== bExp) {
          return bExp - aExp;
        }
        const diff = (tripCounts.get(b) ?? 0) - (tripCounts.get(a) ?? 0);
        return diff !== 0 ? diff : a.localeCompare(b);
      });
      const rep = g.ids[0];
      for (const m of g.ids) {
        if (m !== rep) {
          dirRemap.set(m, rep);
        }
      }
    }
    if (dirRemap.size > 0) {
      feed.applyStopCanonicalMap(dirRemap);
    }
  }
}

function summarizeBestByTier(
  rows: readonly StationDestinationRow[],
): StationHubSnapshot['bestByTier'] {
  const best = {
    Urban: null,
    Regional: null,
    'Inter-City': null,
    'Long-Distance': null,
  } as Record<DistanceTier, TierWinner | null>;

  for (const tier of TIER_ORDER) {
    const eligible = rows.filter((r) => r.tier === tier && r.wdGrade !== '—');
    if (eligible.length === 0) {
      continue;
    }
    const sorted = [...eligible].sort((a, b) => {
      const gr = displayGradeRank(a.wdGrade) - displayGradeRank(b.wdGrade);
      if (gr !== 0) {
        return gr;
      }
      const weGr = displayGradeRank(a.weGrade) - displayGradeRank(b.weGrade);
      if (weGr !== 0) {
        return weGr;
      }
      const aw = a.wdHEff ?? Number.POSITIVE_INFINITY;
      const bw = b.wdHEff ?? Number.POSITIVE_INFINITY;
      if (aw !== bw) {
        return aw - bw;
      }
      return (
        (a.weHEff ?? Number.POSITIVE_INFINITY) -
        (b.weHEff ?? Number.POSITIVE_INFINITY)
      );
    });
    const w = sorted[0];
    best[tier] = {
      route: w.routeLabel ?? w.operator,
      destination: w.destName,
      mode: w.mode,
      wdGrade: w.wdGrade,
      wdHEff: w.wdHEff,
      weGrade: w.weGrade,
      weHEff: w.weHEff,
    };
  }
  return best;
}

function depSpecToMinutes(spec: PiecewiseDepSpec): number[] {
  if (spec.explicitMin) {
    return [...spec.explicitMin];
  }
  if (spec.startHm && spec.endHm && spec.blocks) {
    return makePiecewiseDepartures(spec.startHm, spec.endHm, spec.blocks);
  }
  return [];
}

function toDayEvalFromDepartures(
  deps: readonly number[],
  durMin: number,
  tier: DistanceTier,
): OdDayEvaluation {
  const m = computeHEff(deps, durMin, tier);
  return {
    ...m,
    minDurMin: m.countRaw > 0 ? durMin : null,
    medianDurMin: m.countRaw > 0 ? durMin : null,
    directKept: m.countRaw,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

function buildCuratedTrip(
  cfg: CuratedTripConfig,
  origEntry: RegistryEntry,
  destEntry: RegistryEntry,
): TripSnapshot {
  const tier = tierForDistance(cfg.distanceKm);
  const wdCandidates: Itinerary[] = [];
  const wkCandidates: Itinerary[] = [];

  for (const tSpec of cfg.tiers) {
    const wdDeps = depSpecToMinutes(tSpec.wdDeps);
    const wkDeps = depSpecToMinutes(tSpec.wkDeps);
    wdDeps.forEach((d, idx) => {
      wdCandidates.push({
        depMin: d,
        arrMin: d + tSpec.durMin,
        isDirect: true,
        tripId: `${tSpec.slug}_wd_${idx}`,
        serviceTier: tSpec.slug,
      });
    });
    wkDeps.forEach((d, idx) => {
      wkCandidates.push({
        depMin: d,
        arrMin: d + tSpec.durMin,
        isDirect: true,
        tripId: `${tSpec.slug}_wk_${idx}`,
        serviceTier: tSpec.slug,
      });
    });
  }

  const multi = evaluateMultiTierPair({
    tier,
    wdCandidates,
    satCandidates: wkCandidates,
    sunCandidates: wkCandidates,
    combinedMeta: {
      slug: 'combined',
      name: 'Best route',
      tagline: 'Combined · fastest available',
    },
    tierDefs: cfg.tiers.map((t) => ({
      slug: t.slug,
      name: t.name,
      tagline: t.tagline,
    })),
  });

  return {
    originCode: origEntry.code,
    originSlug: origEntry.slug,
    originName: origEntry.name,
    destCode: destEntry.code,
    destSlug: destEntry.slug,
    destName: destEntry.name,
    distanceKm: cfg.distanceKm,
    distanceSource: cfg.distanceSource,
    tier,
    operators: cfg.operators,
    modes: cfg.modes,
    fastestDurMin: multi.combined.weekday.minDurMin,
    medianDurMin: multi.combined.weekday.medianDurMin,
    combined: multi.combined,
    tiers: multi.tiers,
    directOnlySummary: multi.directOnlySummary,
    dates: cfg.dates,
    source: cfg.source,
  };
}

function buildCuratedStation(
  cfg: CuratedStationConfig,
  entry: RegistryEntry,
  registryByCode: ReadonlyMap<string, RegistryEntry>,
  tripSnapshots: ReadonlyMap<string, TripSnapshot>,
): StationHubSnapshot {
  const rows: StationDestinationRow[] = [];

  for (const ref of cfg.tripRefs ?? []) {
    const dEntry = registryByCode.get(ref.destCode.toUpperCase());
    if (!dEntry) {
      continue;
    }
    const trip = tripSnapshots.get(`${entry.slug}__${dEntry.slug}`);
    if (!trip) {
      continue;
    }
    rows.push({
      destSlug: dEntry.slug,
      destName: dEntry.name,
      distanceKm: ref.distanceKm,
      tier: trip.tier,
      durMin: ref.tFastMin,
      operator: ref.operator,
      operatorSlug: ref.operatorSlug,
      mode: ref.mode,
      routeLabel: ref.routeLabel,
      note: ref.note,
      wdGrade: trip.combined.summary.weekdayGrade,
      wdHEff: trip.combined.summary.weekdayHEff,
      weGrade: trip.combined.summary.weekendGrade,
      weHEff: trip.combined.summary.weekendHEff,
      wdCount: trip.combined.weekday.countRaw,
      weCount: trip.combined.sunday.countRaw,
      isPartWeek: false,
    });
  }

  for (const d of cfg.destinations) {
    const destEntry = d.destCode
      ? registryByCode.get(d.destCode.toUpperCase())
      : undefined;
    const destSlug = destEntry?.slug ?? d.destSlug;
    const tier = tierForDistance(d.distanceKm);
    const wdDay = toDayEvalFromDepartures(
      depSpecToMinutes(d.wdDeps),
      d.tFastMin,
      tier,
    );
    const wkDay = toDayEvalFromDepartures(
      depSpecToMinutes(d.wkDeps),
      d.tFastMin,
      tier,
    );
    const summary = buildOdSummary(wdDay, wkDay, wkDay);
    const dirDay = d.dirWdDeps
      ? toDayEvalFromDepartures(depSpecToMinutes(d.dirWdDeps), d.tFastMin, tier)
      : undefined;

    rows.push({
      destSlug,
      destName: destEntry?.name ?? d.destName,
      distanceKm: roundTo(d.distanceKm, 1),
      tier,
      durMin: Math.round(d.tFastMin),
      operator: d.operator,
      operatorSlug: d.operatorSlug,
      mode: d.mode,
      routeLabel: d.routeLabel,
      note: d.note,
      wdGrade: summary.weekdayGrade,
      wdHEff: summary.weekdayHEff,
      weGrade: summary.weekendGrade,
      weHEff: summary.weekendHEff,
      wdCount: wdDay.countRaw,
      weCount: wkDay.countRaw,
      isPartWeek: Boolean(d.isPartWeek),
      directWdGrade: dirDay ? dirDay.displayGrade : undefined,
      directWdHEff:
        dirDay && dirDay.hEff !== null ? roundTo(dirDay.hEff, 1) : undefined,
    });
  }

  return {
    code: entry.code,
    slug: entry.slug,
    name: entry.name,
    shortName: (cfg.shortName ?? entry.name).toUpperCase(),
    location: entry.location,
    city: entry.city,
    citySlug: entry.citySlug,
    services: cfg.services,
    sampleDates: cfg.sampleDates,
    bestByTier: summarizeBestByTier(rows),
    destinations: rows,
    ...(cfg.serviceLines ? {serviceLines: cfg.serviceLines} : {}),
  };
}

function countStopStatsFromFeed(
  feed: GtfsFeed,
  repDates: RepresentativeDatesMap,
  excludeRouteTypes: readonly string[],
): {totalCounts: Map<string, number>; wdCounts: Map<string, number>} {
  const excluded = new Set([...excludeRouteTypes, '3']);
  const wdSvcs = new Set(repDates.weekday.services);
  const activeSvcs = new Set([
    ...repDates.weekday.services,
    ...repDates.saturday.services,
    ...repDates.sunday.services,
  ]);
  const totalCounts = new Map<string, number>();
  const wdCounts = new Map<string, number>();

  for (const [tid, t] of feed.trips.entries()) {
    if (!activeSvcs.has(t.serviceId)) {
      continue;
    }
    const rm = feed.routes.get(t.routeId);
    if (rm && excluded.has(rm.routeType.trim())) {
      continue;
    }
    const rawStops = feed.tripStops.get(tid);
    if (!rawStops || rawStops.length < 2) {
      continue;
    }
    const isWd = wdSvcs.has(t.serviceId);
    const seen = new Set<string>();
    for (const st of rawStops) {
      if (seen.has(st.canonId)) {
        continue;
      }
      seen.add(st.canonId);
      totalCounts.set(st.canonId, (totalCounts.get(st.canonId) ?? 0) + 1);
      if (isWd) {
        wdCounts.set(st.canonId, (wdCounts.get(st.canonId) ?? 0) + 1);
      }
    }
  }
  return {totalCounts, wdCounts};
}

function countStopStatsFromShard(shard: FeedScheduleShard): {
  stops: Array<{id: string; name: string; totalCount: number; wdCount: number}>;
} {
  const totalCounts = Array.from({length: shard.stops.length}, () => 0);
  const wdCounts = Array.from({length: shard.stops.length}, () => 0);

  const accum = (tuples: FeedScheduleShard['weekday'], isWd: boolean) => {
    for (let i = 0; i < tuples.length; i++) {
      const pat = shard.patterns[tuples[i][1]];
      if (!pat) {
        continue;
      }
      const seen = new Set<number>();
      for (let j = 0; j < pat.length; j++) {
        const sIdx = pat[j];
        if (!seen.has(sIdx)) {
          seen.add(sIdx);
          totalCounts[sIdx]++;
          if (isWd) {
            wdCounts[sIdx]++;
          }
        }
      }
    }
  };
  accum(shard.weekday, true);
  accum(shard.saturday, false);
  accum(shard.sunday, false);

  return {
    stops: shard.stops.map((st, idx) => ({
      id: st.id,
      name: st.name,
      totalCount: totalCounts[idx],
      wdCount: wdCounts[idx],
    })),
  };
}

function computeStationWeekdayTrips(
  entry: RegistryEntry,
  shards: ReadonlyMap<string, FeedScheduleShard>,
): number {
  let total = 0;
  for (const [fId, rawIds] of Object.entries(entry.feedStops)) {
    const sh = shards.get(fId);
    if (!sh) {
      continue;
    }
    const idSet = new Set(Array.isArray(rawIds) ? rawIds : [rawIds]);
    const stopIdxSet = new Set<number>();
    for (let i = 0; i < sh.stops.length; i++) {
      if (idSet.has(sh.stops[i].id)) {
        stopIdxSet.add(i);
      }
    }
    if (stopIdxSet.size === 0) {
      continue;
    }
    const patMatch = new Set<number>();
    for (let pIdx = 0; pIdx < sh.patterns.length; pIdx++) {
      const pat = sh.patterns[pIdx];
      for (let j = 0; j < pat.length; j++) {
        if (stopIdxSet.has(pat[j])) {
          patMatch.add(pIdx);
          break;
        }
      }
    }
    for (let i = 0; i < sh.weekday.length; i++) {
      if (patMatch.has(sh.weekday[i][1])) {
        total++;
      }
    }
  }
  return total;
}

function assignAutoStationCode(
  cfg: FeedDataConfig,
  stopId: string,
  city: string,
  usedCodes: Set<string>,
  cityLocodeMap: Readonly<Record<string, string>>,
): string {
  const explicitLocode = cfg.stopLocodes?.[stopId];
  const rawLocode = explicitLocode ?? cityLocodeMap[city] ?? cfg.defaultLocode;
  const locode = rawLocode
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5)
    .padEnd(5, 'X');
  const prefix = (cfg.codePrefix ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanedStop = stopId
    .toUpperCase()
    .replace(/^PLACE[_-]?/, '')
    .replace(/[^A-Z0-9]/g, '');
  const baseStn = (prefix + (cleanedStop || 'STN')).slice(0, 12);

  let code = `${locode}-${baseStn}`;
  let seq = 2;
  while (usedCodes.has(code)) {
    const suffix = String(seq++);
    const trunc = baseStn.slice(0, Math.max(2, 12 - suffix.length));
    code = `${locode}-${trunc}${suffix}`;
  }
  usedCodes.add(code);
  return code;
}

function main() {
  const tStart = Date.now();
  const repoRoot = resolve(import.meta.dirname, '..');
  const fromShards = process.argv.includes('--from-shards');
  const feedsDir = getArgFeedsDir();
  const outRoot = join(repoRoot, 'public', 'data', 'v1');

  const config = loadExportedConfig(repoRoot);
  const targetDate = getTargetIsoDate(config.targetDate);
  console.log(
    `[compile-gtfs] Mode=${fromShards ? 'from-shards' : 'gtfs-zip'} | Target date=${targetDate} | Feeds=${config.feeds.length}`,
  );

  // Load either precompiled schedule shards (BEFORE clearing outRoot) or raw GTFS archives
  const loadedFeeds = new Map<string, LoadedFeed>();
  const existingShards = new Map<string, FeedScheduleShard>();

  if (fromShards) {
    for (const cfg of config.feeds) {
      const shardPath = join(outRoot, 'feeds', `${cfg.id}.schedule.json`);
      if (!existsSync(shardPath)) {
        throw new Error(
          `Missing precompiled shard for '--from-shards': ${shardPath}`,
        );
      }
      const shard = JSON.parse(
        readFileSync(shardPath, 'utf-8'),
      ) as FeedScheduleShard;
      existingShards.set(cfg.id, shard);
    }
  } else {
    for (const cfg of config.feeds) {
      const zipPath = join(feedsDir, cfg.file);
      const bytes = new Uint8Array(readFileSync(zipPath));
      const feed = new GtfsFeed(cfg.name, bytes, {
        railOnly: cfg.railOnly,
        excludeRouteTypes: cfg.excludeRouteTypes,
      });
      applyFeedNormalization(feed, cfg);
      const repDates = feed.pickRepresentativeDates(targetDate);
      loadedFeeds.set(cfg.id, {feed, repDates, cfg});
      console.log(
        `[feed] ${cfg.name}: ${feed.trips.size} trips | WD=${repDates.weekday.date} (${repDates.weekday.tripCount})`,
      );
    }
  }

  rmSync(outRoot, {recursive: true, force: true});
  mkdirSync(join(outRoot, 'stations'), {recursive: true});
  mkdirSync(join(outRoot, 'trips'), {recursive: true});
  mkdirSync(join(outRoot, 'feeds'), {recursive: true});

  const feedCfgMap = new Map(config.feeds.map((f) => [f.id, f]));
  const availableStopsByFeed = new Map<string, Set<string>>();
  for (const cfg of config.feeds) {
    const set = new Set<string>();
    const sh = existingShards.get(cfg.id);
    const lf = loadedFeeds.get(cfg.id);
    if (sh) {
      for (const s of sh.stops) {
        set.add(s.id);
      }
    } else if (lf) {
      for (const cid of lf.feed.canonicalMeta.keys()) {
        set.add(cid);
      }
    }
    availableStopsByFeed.set(cfg.id, set);
  }

  const usedCodes = new Set<string>();
  const claimedAliases = new Set<string>();
  const registry = new Map<string, RegistryEntry>();
  const registryByCode = new Map<string, RegistryEntry>();
  const feedStopToSlug = new Map<string, string>();

  const registerAlias = (entry: RegistryEntry, rawAlias: string) => {
    const clean = rawAlias.trim().toLowerCase();
    if (!clean || clean === entry.slug || claimedAliases.has(clean)) {
      return;
    }
    claimedAliases.add(clean);
    entry.aliases.add(clean);
  };

  const assignFeedStop = (
    entry: RegistryEntry,
    feedId: string,
    stopIdOrIds: string | readonly string[],
  ) => {
    const incoming =
      typeof stopIdOrIds === 'string' ? [stopIdOrIds] : [...stopIdOrIds];
    const existingRaw = entry.feedStops[feedId];
    const existingList = !existingRaw
      ? []
      : typeof existingRaw === 'string'
        ? [existingRaw]
        : existingRaw;
    const merged = Array.from(new Set([...existingList, ...incoming]));
    if (merged.length === 1) {
      entry.feedStops[feedId] = merged[0];
    } else if (merged.length > 1) {
      entry.feedStops[feedId] = merged;
    }
    for (const sid of merged) {
      feedStopToSlug.set(`${feedId}:${sid}`, entry.slug);
    }
  };

  // A. Register regional crosswalk & featured hubs
  for (const reg of config.regions) {
    for (const cw of reg.crosswalks) {
      const code = cw.code.trim().toUpperCase();
      const slug = code.toLowerCase();
      usedCodes.add(code);

      const services = new Set<string>();
      const modes = new Set<ModeCode>();
      const entry: RegistryEntry = {
        code,
        slug,
        name: cw.name,
        city: cw.city,
        citySlug: slugifyCity(cw.city),
        location: cw.subtitle ? `${cw.city} · ${cw.subtitle}` : cw.city,
        region: cw.region ?? reg.region,
        services,
        modes,
        feedStops: {},
        isFeatured: Boolean(cw.isFeatured),
        destinationCount: 0,
        weekdayTrips: 0,
        aliases: new Set<string>(),
      };

      for (const [fId, rawIds] of Object.entries(cw.feedStops)) {
        const fCfg = feedCfgMap.get(fId);
        const stopPool = availableStopsByFeed.get(fId);
        if (!fCfg || !stopPool) {
          continue;
        }
        const list = Array.isArray(rawIds) ? rawIds : [rawIds];
        const validIds = list.filter((sId) => stopPool.has(sId));
        if (validIds.length === 0) {
          console.warn(
            `[warn] Crosswalk ${code} stop(s) ${list.join(',')} not found in ${fId}`,
          );
          continue;
        }
        services.add(fCfg.name);
        modes.add(fCfg.mode);
        assignFeedStop(entry, fId, validIds);
      }

      for (const al of cw.aliases ?? []) {
        registerAlias(entry, al);
      }
      registerAlias(entry, slugifyStationName(cw.name));

      registry.set(slug, entry);
      registryByCode.set(code, entry);
    }
  }

  // B. Register declarative curated stations
  const curatedStationConfigs: Array<{
    cfg: CuratedStationConfig;
    entry: RegistryEntry;
  }> = [];
  for (const cur of config.curated) {
    for (const st of cur.stations ?? []) {
      const code = st.code.trim().toUpperCase();
      const slug = code.toLowerCase();
      usedCodes.add(code);
      const entry: RegistryEntry = {
        code,
        slug,
        name: st.name,
        city: st.city,
        citySlug: slugifyCity(st.city),
        location: st.subtitle ? `${st.city} · ${st.subtitle}` : st.city,
        region: st.region,
        services: new Set(st.services.map((s) => s.name)),
        modes: new Set(st.services.map((s) => s.mode)),
        feedStops: {},
        isFeatured: st.isFeatured,
        destinationCount: st.destinations.length + (st.tripRefs?.length ?? 0),
        weekdayTrips: st.weekdayTrips,
        aliases: new Set<string>(),
      };
      for (const al of st.aliases ?? []) {
        registerAlias(entry, al);
      }
      registerAlias(entry, slugifyStationName(st.name));
      registry.set(slug, entry);
      registryByCode.set(code, entry);
      curatedStationConfigs.push({cfg: st, entry});
    }
  }

  // C. Auto-discover every remaining active rail/metro stop across all 13 feeds
  for (const cfg of config.feeds) {
    const stopList: Array<{
      id: string;
      name: string;
      totalCount: number;
      wdCount: number;
    }> = [];

    const sh = existingShards.get(cfg.id);
    const lf = loadedFeeds.get(cfg.id);
    if (sh) {
      stopList.push(...countStopStatsFromShard(sh).stops);
    } else if (lf) {
      const stats = countStopStatsFromFeed(
        lf.feed,
        lf.repDates,
        cfg.excludeRouteTypes ?? [],
      );
      for (const [cid, totalCount] of stats.totalCounts.entries()) {
        const meta = lf.feed.canonicalMeta.get(cid);
        if (!meta) {
          continue;
        }
        stopList.push({
          id: cid,
          name: meta.name,
          totalCount,
          wdCount: stats.wdCounts.get(cid) ?? 0,
        });
      }
    }

    stopList.sort(
      (a, b) =>
        b.totalCount - a.totalCount ||
        b.wdCount - a.wdCount ||
        a.id.localeCompare(b.id),
    );

    if (cfg.autoIndexRail === false) {
      continue;
    }

    for (const st of stopList) {
      if (st.totalCount <= 0) {
        continue;
      }
      if (feedStopToSlug.has(`${cfg.id}:${st.id}`)) {
        continue;
      }
      const city = cfg.stopCities?.[st.id] ?? cfg.defaultCity;
      const code = assignAutoStationCode(
        cfg,
        st.id,
        city,
        usedCodes,
        config.cityLocodeMap,
      );
      const slug = code.toLowerCase();
      const cleanName = cleanAutoStationName(st.name);
      const entry: RegistryEntry = {
        code,
        slug,
        name: cleanName,
        city,
        citySlug: slugifyCity(city),
        location: `${city} · ${cfg.name}`,
        region: cfg.region,
        services: new Set([cfg.name]),
        modes: new Set([cfg.mode]),
        feedStops: {[cfg.id]: st.id},
        isFeatured: false,
        destinationCount: 0,
        weekdayTrips: 0,
        aliases: new Set<string>(),
      };
      registerAlias(entry, slugifyStationName(cleanName));
      registry.set(slug, entry);
      registryByCode.set(code, entry);
      feedStopToSlug.set(`${cfg.id}:${st.id}`, slug);
    }
  }

  // D. Build or update FeedScheduleShards with UN/LOCODE station slugs/codes and routeTiers
  const feedShards = new Map<string, FeedScheduleShard>();
  const feedMeta: SiteIndex['feedMeta'] = {};

  const sortedFeeds = [...config.feeds].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  for (const cfg of sortedFeeds) {
    const stopSlugById = new Map<string, string>();
    const stopCodeById = new Map<string, string>();
    const stopNameById = new Map<string, string>();
    for (const entry of registry.values()) {
      const rawIds = entry.feedStops[cfg.id];
      if (!rawIds) {
        continue;
      }
      const ids = Array.isArray(rawIds) ? rawIds : [rawIds];
      for (const stopId of ids) {
        stopSlugById.set(stopId, entry.slug);
        stopCodeById.set(stopId, entry.code);
        stopNameById.set(stopId, entry.name);
      }
    }

    const tierByRouteId = new Map<string, RouteTierInfo>();
    for (const rt of cfg.routeTiers ?? []) {
      for (const rid of rt.routeIds) {
        tierByRouteId.set(rid, {
          slug: rt.slug,
          name: rt.name,
          tagline: rt.tagline,
        });
      }
    }

    let shard: FeedScheduleShard;
    const prevShard = existingShards.get(cfg.id);
    if (prevShard) {
      shard = {
        ...prevShard,
        allowTransfers: cfg.defaultAllowTransfers,
        stops: prevShard.stops.map((st) => {
          const regSlug = feedStopToSlug.get(`${cfg.id}:${st.id}`);
          const entry = regSlug ? registry.get(regSlug) : undefined;
          return {
            ...st,
            slug: entry?.slug ?? st.slug,
            ...(entry?.code ? {code: entry.code} : {}),
            name: entry?.name ?? st.name,
          };
        }),
        routes: prevShard.routes.map((r) => {
          const t = tierByRouteId.get(r.id);
          if (t) {
            return {
              ...r,
              tierSlug: t.slug,
              tierName: t.name,
              tierTagline: t.tagline,
            };
          }
          const copy = {...r};
          delete copy.tierSlug;
          delete copy.tierName;
          delete copy.tierTagline;
          return copy;
        }),
      };
    } else {
      const lf = loadedFeeds.get(cfg.id);
      if (!lf) {
        continue;
      }
      shard = buildScheduleShard({
        feedId: cfg.id,
        name: cfg.name,
        defaultMode: cfg.mode,
        allowTransfers: cfg.defaultAllowTransfers,
        feed: lf.feed,
        repDates: lf.repDates,
        stopSlugById,
        stopCodeById,
        stopNameById,
        excludeRouteTypes: Array.from(
          new Set([...(cfg.excludeRouteTypes ?? []), '3']),
        ),
        routeTierClassifier:
          tierByRouteId.size > 0
            ? (r) => tierByRouteId.get(r.routeId) ?? null
            : undefined,
      });
    }

    feedShards.set(cfg.id, shard);
    feedMeta[cfg.id] = {
      name: cfg.name,
      dates: shard.dates,
      stopCount: shard.stops.length,
      tripCount:
        shard.weekday.length + shard.saturday.length + shard.sunday.length,
    };
  }

  // E. Compute exact weekdayTrips & reachable destinationCount across all stations
  const shardStopLookup = new Map<string, Map<string, number>>();
  for (const [fId, sh] of feedShards.entries()) {
    const m = new Map<string, number>();
    for (let i = 0; i < sh.stops.length; i++) {
      m.set(sh.stops[i].id, i);
    }
    shardStopLookup.set(fId, m);
  }

  const stationImportance = new Map<
    string,
    {isFeatured?: boolean; serviceCount: number}
  >();
  for (const r of registry.values()) {
    stationImportance.set(r.slug, {
      isFeatured: r.isFeatured,
      serviceCount: r.services.size,
    });
    if (Object.keys(r.feedStops).length > 0) {
      r.weekdayTrips = computeStationWeekdayTrips(r, feedShards);
    }
  }

  // Non-featured reachable destination count via pattern sequences
  for (const entry of registry.values()) {
    if (entry.isFeatured || Object.keys(entry.feedStops).length === 0) {
      continue;
    }
    const reached = new Set<string>();
    for (const [fId, rawIds] of Object.entries(entry.feedStops)) {
      const sh = feedShards.get(fId);
      const stopMap = shardStopLookup.get(fId);
      if (!sh || !stopMap) {
        continue;
      }
      const ids = Array.isArray(rawIds) ? rawIds : [rawIds];
      const origSet = new Set<number>();
      for (const sId of ids) {
        const idx = stopMap.get(sId);
        if (idx !== undefined) {
          origSet.add(idx);
        }
      }
      if (origSet.size === 0) {
        continue;
      }
      for (const pat of sh.patterns) {
        for (let p = 0; p < pat.length; p++) {
          if (!origSet.has(pat[p])) {
            continue;
          }
          for (let j = p + 1; j < pat.length; j++) {
            const dIdx = pat[j];
            if (!origSet.has(dIdx) && sh.stops[dIdx]) {
              reached.add(sh.stops[dIdx].slug);
            }
          }
          break;
        }
      }
    }
    entry.destinationCount = reached.size;
  }

  // F. Compile Featured Station Snapshots (GTFS hubs)
  const stationSnapshotMap = new Map<string, StationHubSnapshot>();
  for (const entry of registry.values()) {
    if (!entry.isFeatured || Object.keys(entry.feedStops).length === 0) {
      continue;
    }
    const shardEntries: Array<{
      shard: FeedScheduleShard;
      stopId: string | readonly string[];
    }> = [];
    for (const fId of Object.keys(entry.feedStops).sort()) {
      const stopId = entry.feedStops[fId];
      const sh = feedShards.get(fId);
      if (sh) {
        shardEntries.push({shard: sh, stopId});
      }
    }
    if (shardEntries.length === 0) {
      continue;
    }

    const snap = evaluateStationHubFromShards({
      code: entry.code,
      slug: entry.slug,
      name: entry.name,
      location: entry.location,
      city: entry.city,
      citySlug: entry.citySlug,
      shardEntries,
      stationImportance,
      transferUpgradeLimit: 12,
    });
    entry.destinationCount = snap.destinations.length;
    stationSnapshotMap.set(snap.slug, snap);
  }

  // Apply declarative supplemental non-GTFS rows (e.g. ACE Rail at San Jose Diridon)
  for (const cur of config.curated) {
    for (const sup of cur.supplementalDestinations ?? []) {
      const targetEntry = registryByCode.get(sup.stationCode.toUpperCase());
      if (!targetEntry) {
        continue;
      }
      const snap = stationSnapshotMap.get(targetEntry.slug);
      if (!snap) {
        continue;
      }
      const tier = tierForDistance(sup.distanceKm);
      const wdDay = toDayEvalFromDepartures(
        depSpecToMinutes(sup.wdDeps),
        sup.durMin,
        tier,
      );
      const wkDay = toDayEvalFromDepartures(
        depSpecToMinutes(sup.wkDeps),
        sup.durMin,
        tier,
      );
      const summary = buildOdSummary(wdDay, wkDay, wkDay);
      const row: StationDestinationRow = {
        destSlug: sup.destSlug,
        destName: sup.destName,
        distanceKm: sup.distanceKm,
        tier,
        durMin: sup.durMin,
        operator: sup.operator,
        operatorSlug: sup.operatorSlug,
        mode: sup.mode,
        routeLabel: sup.routeLabel,
        note: sup.note,
        wdGrade: summary.weekdayGrade,
        wdHEff: summary.weekdayHEff,
        weGrade: summary.weekendGrade,
        weHEff: summary.weekendHEff,
        wdCount: wdDay.countRaw,
        weCount: wkDay.countRaw,
        isPartWeek: Boolean(sup.isPartWeek),
      };
      snap.destinations.push(row);
      snap.bestByTier = summarizeBestByTier(snap.destinations);
      if (!snap.services.some((s) => s.slug === sup.operatorSlug)) {
        snap.services.push({
          slug: sup.operatorSlug,
          name: sup.operator,
          mode: sup.mode,
        });
      }
      const aceLine: StationServiceLine = {
        id: `${sup.operatorSlug}__main`,
        operatorSlug: sup.operatorSlug,
        operator: sup.operator,
        mode: sup.mode,
        shortName: sup.operator,
        color: '#0F766E',
        textColor: '#FFFFFF',
        wdTrips: wdDay.countRaw,
        branches: [
          {
            directionLabel: sup.destName,
            destSlugs: [sup.destSlug],
            position: 'before',
          },
        ],
      };
      snap.serviceLines = [...(snap.serviceLines ?? []), aceLine];
      targetEntry.services.add(sup.operator);
      targetEntry.modes.add(sup.mode);
      targetEntry.destinationCount = snap.destinations.length;
    }
  }

  // G. Compile Featured Trip Snapshots (GTFS regions + Curated HSR)
  const tripSnapshots = new Map<string, TripSnapshot>();
  const tripRegions = new Map<string, RegionId>();
  const comparisonSpecs = new Map<string, Array<[string, string]>>();

  for (const reg of config.regions) {
    for (const item of reg.featuredTrips) {
      const originCode = Array.isArray(item) ? item[0] : item.origin;
      const destCode = Array.isArray(item) ? item[1] : item.dest;
      const comps = Array.isArray(item) ? undefined : item.comparisons;

      const origEntry = registryByCode.get(originCode.toUpperCase());
      const destEntry = registryByCode.get(destCode.toUpperCase());
      if (!origEntry || !destEntry) {
        console.warn(
          `[warn] Featured trip ${originCode} -> ${destCode} references unknown code`,
        );
        continue;
      }

      const shardEntries: Array<{
        shard: FeedScheduleShard;
        origStopId: string | readonly string[];
        destStopId: string | readonly string[];
      }> = [];
      for (const fId of Object.keys(origEntry.feedStops).sort()) {
        const oStop = origEntry.feedStops[fId];
        const dStop = destEntry.feedStops[fId];
        const sh = feedShards.get(fId);
        if (dStop && sh) {
          shardEntries.push({shard: sh, origStopId: oStop, destStopId: dStop});
        }
      }

      const trip = evaluateTripAcrossShards({
        originCode: origEntry.code,
        originSlug: origEntry.slug,
        originName: origEntry.name,
        destCode: destEntry.code,
        destSlug: destEntry.slug,
        destName: destEntry.name,
        shardEntries,
      });
      if (!trip) {
        console.warn(
          `[warn] Featured trip ${origEntry.slug} -> ${destEntry.slug} produced zero trips`,
        );
        continue;
      }
      const tripKey = `${origEntry.slug}__${destEntry.slug}`;
      tripSnapshots.set(tripKey, trip);
      tripRegions.set(tripKey, reg.region);
      if (comps && comps.length > 0) {
        comparisonSpecs.set(tripKey, comps);
      }
    }
  }

  // Curated HSR trips
  for (const cur of config.curated) {
    for (const tCfg of cur.trips ?? []) {
      const origEntry = registryByCode.get(tCfg.originCode.toUpperCase());
      const destEntry = registryByCode.get(tCfg.destCode.toUpperCase());
      if (!origEntry || !destEntry) {
        continue;
      }
      const trip = buildCuratedTrip(tCfg, origEntry, destEntry);
      const tripKey = `${origEntry.slug}__${destEntry.slug}`;
      tripSnapshots.set(tripKey, trip);
      tripRegions.set(tripKey, tCfg.region);
      if (tCfg.comparisons && tCfg.comparisons.length > 0) {
        comparisonSpecs.set(tripKey, tCfg.comparisons);
      }
    }
  }

  // Curated stations (Tokyo, Kyoto, Shin-Osaka)
  for (const {cfg, entry} of curatedStationConfigs) {
    const snap = buildCuratedStation(cfg, entry, registryByCode, tripSnapshots);
    entry.destinationCount = snap.destinations.length;
    stationSnapshotMap.set(snap.slug, snap);
  }

  // Attach contextual trip comparisons
  for (const [tripKey, pairs] of comparisonSpecs.entries()) {
    const trip = tripSnapshots.get(tripKey);
    if (!trip) {
      continue;
    }
    const comps: TripComparison[] = [];
    for (const [oCode, dCode] of pairs) {
      const cKey = `${oCode.toLowerCase()}__${dCode.toLowerCase()}`;
      const other = tripSnapshots.get(cKey);
      if (!other) {
        continue;
      }
      comps.push({
        label: `${other.originName} → ${other.destName}`,
        meta: `${other.operators[0]} · ${other.tier}`,
        tripSlug: `${other.originSlug}/${other.destSlug}`,
        wdGrade: other.combined.summary.weekdayGrade,
        weGrade: other.combined.summary.weekendGrade,
        wdHEff: other.combined.summary.weekdayHEff,
        weHEff: other.combined.summary.weekendHEff,
      });
    }
    if (comps.length > 0) {
      trip.comparisons = comps;
    }
  }

  // H. Write all compact JSON shards & snapshots
  let maxFileBytes = 0;
  let totalBytes = 0;
  let fileCount = 0;
  const writeJson = (relPath: string, data: unknown, maxBytes = 200 * 1024) => {
    const full = join(outRoot, relPath);
    const jsonStr = JSON.stringify(data);
    const size = Buffer.byteLength(jsonStr, 'utf-8');
    if (size > maxBytes) {
      throw new Error(
        `Shard ${relPath} exceeds ${(maxBytes / 1024).toFixed(0)} KB cap (${size} bytes)`,
      );
    }
    writeFileSync(full, jsonStr);
    fileCount++;
    totalBytes += size;
    if (size > maxFileBytes) {
      maxFileBytes = size;
    }
  };

  for (const slug of Array.from(stationSnapshotMap.keys()).sort()) {
    const st = stationSnapshotMap.get(slug);
    if (st) {
      writeJson(`stations/${st.slug}.json`, st, 350 * 1024);
    }
  }
  for (const key of Array.from(tripSnapshots.keys()).sort()) {
    const trip = tripSnapshots.get(key);
    if (trip) {
      writeJson(`trips/${key}.json`, trip, 250 * 1024);
    }
  }
  for (const fId of Array.from(feedShards.keys()).sort()) {
    const shard = feedShards.get(fId);
    if (shard) {
      writeJson(`feeds/${fId}.schedule.json`, shard, 2200 * 1024);
    }
  }

  if (feedShards.size > 0) {
    const feedsOutDir = join(outRoot, 'feeds');
    const shardConvertBin = join(
      repoRoot,
      'target',
      'release',
      'shard_convert',
    );
    if (existsSync(shardConvertBin)) {
      execFileSync(shardConvertBin, ['--dir', feedsOutDir, feedsOutDir], {
        cwd: repoRoot,
        stdio: 'pipe',
      });
    } else {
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
          feedsOutDir,
          feedsOutDir,
        ],
        {cwd: repoRoot, stdio: 'pipe'},
      );
    }
  }

  const sortedRegistry = Array.from(registry.values()).sort((a, b) => {
    if (a.isFeatured !== b.isFeatured) {
      return a.isFeatured ? -1 : 1;
    }
    if (b.weekdayTrips !== a.weekdayTrips) {
      return b.weekdayTrips - a.weekdayTrips;
    }
    return a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug);
  });

  let maxRepDate = targetDate;
  for (const meta of Object.values(feedMeta)) {
    for (const d of [
      meta.dates.weekday,
      meta.dates.saturday,
      meta.dates.sunday,
    ]) {
      if (d > maxRepDate) {
        maxRepDate = d;
      }
    }
  }

  const index: SiteIndex = {
    generatedAt: `${maxRepDate}T00:00:00.000Z`,
    specVersion: '0.1',
    feedMeta,
    stations: sortedRegistry.map((r) => {
      const sortedAliases = Array.from(r.aliases).sort();
      const sortedFeedKeys = Object.keys(r.feedStops).sort();
      const sortedFeedStops: Record<string, string | string[]> = {};
      for (const fk of sortedFeedKeys) {
        sortedFeedStops[fk] = r.feedStops[fk];
      }
      return {
        code: r.code,
        slug: r.slug,
        name: r.name,
        city: r.city,
        citySlug: r.citySlug,
        location: r.location,
        region: r.region,
        services: Array.from(r.services).sort(),
        modes: Array.from(r.modes).sort(),
        destinationCount: r.destinationCount,
        weekdayTrips: r.weekdayTrips,
        feeds: sortedFeedKeys.length > 0 ? sortedFeedKeys : ['curated'],
        ...(sortedFeedKeys.length > 0 ? {feedStops: sortedFeedStops} : {}),
        ...(sortedAliases.length > 0 ? {aliases: sortedAliases} : {}),
        isFeatured: r.isFeatured,
      };
    }),
    featuredTrips: Array.from(tripSnapshots.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, t]) => ({
        tripSlug: key.replace('__', '/'),
        originCode: t.originCode,
        originSlug: t.originSlug,
        originName: t.originName,
        destCode: t.destCode,
        destSlug: t.destSlug,
        destName: t.destName,
        distanceKm: t.distanceKm,
        tier: t.tier,
        region: tripRegions.get(key) ?? 'national',
        wdGrade: t.combined.summary.weekdayGrade,
        weGrade: t.combined.summary.weekendGrade,
        operators: t.operators,
        hasTiers: t.tiers.length > 0,
      })),
  };
  writeJson('index.json', index, 1500 * 1024);

  const uniqueCodeCount = new Set(index.stations.map((s) => s.code)).size;
  if (uniqueCodeCount !== index.stations.length) {
    throw new Error(
      `Station code collision detected (${uniqueCodeCount} unique vs ${index.stations.length} stations)`,
    );
  }

  console.log(
    `Compiled ${fileCount} JSON files (${index.stations.length} stations, ${tripSnapshots.size} featured trips, ${feedShards.size} schedule shards) into ${basename(outRoot)}/ (${(totalBytes / 1024).toFixed(1)} KB total, max ${(maxFileBytes / 1024).toFixed(1)} KB) in ${((Date.now() - tStart) / 1000).toFixed(2)}s`,
  );

  const kyotoToTokyo = tripSnapshots.get('jpkyo-kyo__jptyo-tyo');
  if (kyotoToTokyo) {
    console.log(
      `Kyoto->Tokyo options: ${kyotoToTokyo.combined.name}=${kyotoToTokyo.combined.summary.weekdayGrade} (${kyotoToTokyo.combined.summary.weekdayHEff}m) | ` +
        kyotoToTokyo.tiers
          .map(
            (t) =>
              `${t.name}=${t.summary.weekdayGrade}(${t.summary.weekdayHEff}m)`,
          )
          .join(', '),
    );
  }
}

main();
