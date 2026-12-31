import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {
  GeoPlaceEntry,
  GeoRegionPlacesFile,
  RegionId,
} from '../src/core/types.js';
import {REPO_ROOT} from './lib/cli-utils.js';
import {resolveCueBinary} from './load-config.js';
import {
  STOP_BOUNDARY_PAD_DEG,
  buildAdminBoundariesFile,
  filterBoundariesByBboxes,
  filterBoundariesByStops,
  writeAdminBoundaries,
  type GeoBbox,
} from './geo/build-boundaries.js';
import {
  CENSUS_ZCTA_2024_URL,
  GEONAMES_CA_ZIP_URL,
  GEONAMES_CITIES500_URL,
  GEONAMES_US_ZIP_URL,
  ensureCachedZip,
  parseCaFsas,
  parseCities500,
  parseUsZctas,
  type CandidatePlace,
  type CuratedCoordRef,
} from './geo/fetch-geonames.js';
import {
  CA_METRO_REGIONS,
  MAX_METRO_STOP_DIST_KM,
  MAX_NATIONAL_STOP_DIST_KM,
  METRO_BBOX_PAD_DEG,
  METRO_REGIONS,
  buildSpatialGrid,
  cleanTsvField,
  compareLex,
  findCoveredPlaceRegion,
  haversineKm,
  loadIndexedStopPoints,
  pointInPaddedBbox,
  round5,
  slugifyPlaceKey,
  type StopPoint,
} from './geo/stop-coverage.js';
import {
  fetchWofCountryBoundaries,
  type AdminBoundaryRecord,
} from './geo/fetch-wof.js';

/** Maximum allowed byte size for each compiled regional `geo/<region>.places.json` artifact. */
export const GEO_PLACES_MAX_BYTES = 256 * 1024;

const REGION_PLACES_SOFT_CAP_BYTES = 240 * 1024;

/** Loads curated places from `config/geo/curated-places.cue` via CUE export. */
export function loadCuratedPlaces(repoRoot = REPO_ROOT): GeoPlaceEntry[] {
  const stdout = execFileSync(
    resolveCueBinary(),
    ['export', './config/geo', '-e', 'curatedPlaces', '--out', 'json'],
    {cwd: repoRoot, encoding: 'utf-8', maxBuffer: 4 * 1024 * 1024},
  );
  return JSON.parse(stdout) as GeoPlaceEntry[];
}

function toCandidate(entry: GeoPlaceEntry, minDistKm = 0): CandidatePlace {
  return {
    kind: entry.kind,
    key: entry.key,
    label: entry.label,
    region: entry.region,
    lat: round5(entry.lat),
    lon: round5(entry.lon),
    ...(entry.aliases && entry.aliases.length > 0
      ? {aliases: [...entry.aliases]}
      : {}),
    isCurated: true,
    isIndexedCity: true,
    isZcta: false,
    population: entry.population ?? (entry.kind === 'city' ? 1_000_000 : 0),
    minDistKm,
  };
}

/**
 * Merges curated places with discovered GeoNames/Census candidates while keeping
 * every curated place unconditionally (zero EU/JP or curated rows dropped).
 */
export function mergeCuratedAndDiscoveredPlaces(
  curated: readonly GeoPlaceEntry[],
  discovered: readonly CandidatePlace[],
): CandidatePlace[] {
  const deduped = new Map<string, CandidatePlace>();
  for (const entry of curated) {
    const cand = toCandidate(entry);
    deduped.set(`${cand.region}\t${cand.kind}\t${cand.key}`, cand);
  }
  for (const cand of discovered) {
    const key = `${cand.region}\t${cand.kind}\t${cand.key}`;
    const prev = deduped.get(key);
    if (!prev || candidatePriorityScore(cand) > candidatePriorityScore(prev)) {
      deduped.set(key, cand);
    }
  }
  return [...deduped.values()];
}

function candidatePriorityScore(p: CandidatePlace): number {
  if (p.isCurated) {
    return 1_000_000_000;
  }
  if (p.isIndexedCity) {
    return 950_000_000 + Math.min(100_000, p.population);
  }
  const distBonus = Math.max(0, MAX_METRO_STOP_DIST_KM - p.minDistKm) * 500;
  if (p.kind === 'city' || p.kind === 'neighborhood') {
    if (p.population >= 25_000) {
      return 800_000 + Math.min(100_000, p.population * 0.05) + distBonus;
    }
    if (p.population >= 5_000) {
      return 500_000 + Math.min(100_000, p.population * 0.1) + distBonus;
    }
    return 100_000 + p.population + distBonus;
  }
  return p.minDistKm <= 20
    ? 700_000 + Math.max(0, 20 - p.minDistKm) * 2_000
    : 300_000 + distBonus * 2;
}

function toGeoPlaceEntry(p: CandidatePlace): GeoPlaceEntry {
  return {
    kind: p.kind,
    key: p.key,
    label: p.label,
    region: p.region,
    lat: p.lat,
    lon: p.lon,
    ...(p.aliases && p.aliases.length > 0 ? {aliases: p.aliases} : {}),
    ...(p.population > 0 ? {population: Math.round(p.population)} : {}),
  };
}

function sortPlaces(items: readonly CandidatePlace[]): CandidatePlace[] {
  return [...items].sort(
    (a, b) =>
      compareLex(a.region, b.region) ||
      compareLex(a.kind, b.kind) ||
      compareLex(a.key, b.key) ||
      compareLex(a.label, b.label),
  );
}

function capRegionPlacesByJsonBudget(
  region: RegionId,
  candidates: CandidatePlace[],
): CandidatePlace[] {
  const curated = candidates.filter((c) => c.isCurated);
  const nonCurated = candidates.filter((c) => !c.isCurated);
  nonCurated.sort((a, b) => {
    const diff = candidatePriorityScore(b) - candidatePriorityScore(a);
    return (
      diff ||
      compareLex(a.kind, b.kind) ||
      compareLex(a.key, b.key) ||
      compareLex(a.label, b.label)
    );
  });

  const measureBytes = (items: readonly CandidatePlace[]): number => {
    const payload: GeoRegionPlacesFile = {
      generatedAt: '2026-12-09T00:00:00.000Z',
      specVersion: SPEC_VERSION,
      region,
      places: sortPlaces(items).map(toGeoPlaceEntry),
    };
    return Buffer.byteLength(JSON.stringify(payload), 'utf-8');
  };

  if (measureBytes(candidates) <= REGION_PLACES_SOFT_CAP_BYTES) {
    return candidates;
  }
  let lo = 0;
  let hi = nonCurated.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (
      measureBytes([...curated, ...nonCurated.slice(0, mid)]) <=
      REGION_PLACES_SOFT_CAP_BYTES
    ) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const kept = [...curated, ...nonCurated.slice(0, lo)];
  const finalBytes = measureBytes(kept);
  if (finalBytes > GEO_PLACES_MAX_BYTES) {
    throw new Error(
      `Region ${region} places JSON exceeds ${GEO_PLACES_MAX_BYTES / 1024} KB cap (${finalBytes} bytes)`,
    );
  }
  return kept;
}

function alignZip3Regions(
  candidates: readonly CandidatePlace[],
  stops: readonly StopPoint[],
  bboxes: Partial<Record<RegionId, GeoBbox>>,
): CandidatePlace[] {
  const votes = new Map<
    string,
    Map<RegionId, {count: number; minDist: number}>
  >();
  for (const c of candidates) {
    if (c.kind !== 'zip' || c.key.length < 3) {
      continue;
    }
    const zip3 = c.key.slice(0, 3);
    const regMap = votes.get(zip3) ?? new Map();
    const prev = regMap.get(c.region);
    if (prev) {
      prev.count += 1;
      prev.minDist = Math.min(prev.minDist, c.minDistKm);
    } else {
      regMap.set(c.region, {count: 1, minDist: c.minDistKm});
    }
    votes.set(zip3, regMap);
  }

  const winners = new Map<string, RegionId>();
  for (const [zip3, regMap] of votes) {
    const entries = [...regMap.entries()].sort(([ra, va], [rb, vb]) => {
      return (
        vb.count - va.count ||
        (METRO_REGIONS.has(rb) ? 1 : 0) - (METRO_REGIONS.has(ra) ? 1 : 0) ||
        va.minDist - vb.minDist ||
        compareLex(ra, rb)
      );
    });
    if (entries[0]) {
      winners.set(zip3, entries[0][0]);
    }
  }

  const nationalStops = stops.filter((s) => s.region === 'national');
  const out: CandidatePlace[] = [];
  for (const c of candidates) {
    if (c.kind === 'zip') {
      const winner = winners.get(c.key.slice(0, 3));
      const region = winner ?? c.region;
      if (region === 'national') {
        if (
          !nationalStops.some(
            (s) =>
              haversineKm(c.lat, c.lon, s.lat, s.lon) <=
              MAX_NATIONAL_STOP_DIST_KM,
          )
        ) {
          continue;
        }
      } else {
        const bbox = bboxes[region];
        if (
          bbox &&
          !pointInPaddedBbox(c.lat, c.lon, bbox, METRO_BBOX_PAD_DEG)
        ) {
          continue;
        }
      }
      out.push({...c, region});
      continue;
    }
    out.push(c);
  }
  return out;
}

async function buildWofBoundaries(
  cacheDir: string,
  stops: readonly StopPoint[],
  bboxes: readonly GeoBbox[],
  refresh: boolean,
): Promise<AdminBoundaryRecord[]> {
  const countries = ['US', 'CA', 'FR', 'DE', 'CH', 'JP'];
  const records: AdminBoundaryRecord[] = [];
  for (const country of countries) {
    const countryRecords = await fetchWofCountryBoundaries(
      country,
      cacheDir,
      refresh,
    );
    const filtered =
      stops.length > 0
        ? filterBoundariesByStops(countryRecords, stops, STOP_BOUNDARY_PAD_DEG)
        : filterBoundariesByBboxes(countryRecords, bboxes, METRO_BBOX_PAD_DEG);
    records.push(...filtered);
  }
  return records;
}

/**
 * Formats gazetteer place rows as a deterministic 8-column TSV with an optional
 * trailing `population` column (blank when non-positive, rounded integer when positive).
 */
export function formatPlacesTsv(rows: readonly CandidatePlace[]): string {
  const lines = ['kind\tkey\tlabel\tregion\tlat\tlon\taliases\tpopulation'];
  for (const r of sortPlaces(rows)) {
    const aliasesCol = r.aliases ? r.aliases.map(cleanTsvField).join('|') : '';
    const popCol = r.population > 0 ? String(Math.round(r.population)) : '';
    lines.push(
      [
        r.kind,
        cleanTsvField(r.key),
        cleanTsvField(r.label),
        r.region,
        String(r.lat),
        String(r.lon),
        aliasesCol,
        popCol,
      ].join('\t'),
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Builds deterministic `.cache/geo/places.tsv` and `.cache/geo/admin-boundaries.json`
 * from `config/geo/curated-places.cue`, GeoNames/Census postal datasets, and WOF polygons.
 */
export async function buildGeoGazetteer(refresh = false): Promise<void> {
  const cacheDir = join(REPO_ROOT, '.cache', 'geo');
  mkdirSync(cacheDir, {recursive: true});
  const usZipPath = join(cacheDir, 'US.zip');
  const caZipPath = join(cacheDir, 'CA.zip');
  const zctaZipPath = join(cacheDir, '2024_Gaz_zcta_national.zip');
  const citiesZipPath = join(cacheDir, 'cities500.zip');

  await Promise.all([
    ensureCachedZip(GEONAMES_US_ZIP_URL, usZipPath, refresh),
    ensureCachedZip(GEONAMES_CA_ZIP_URL, caZipPath, refresh),
    ensureCachedZip(CENSUS_ZCTA_2024_URL, zctaZipPath, refresh),
    ensureCachedZip(GEONAMES_CITIES500_URL, citiesZipPath, refresh),
  ]);

  const stopCtx = loadIndexedStopPoints();
  const stopGrid = buildSpatialGrid(stopCtx.stops);
  const curated = loadCuratedPlaces(REPO_ROOT);

  const curatedRefs: CuratedCoordRef[] = curated.map((entry) => ({
    region: entry.region,
    nameNorm: slugifyPlaceKey(entry.label.split('·')[0] ?? entry.key),
    lat: round5(entry.lat),
    lon: round5(entry.lon),
  }));

  const curatedWithDist = curated.map((entry) => {
    const country: 'US' | 'CA' = CA_METRO_REGIONS.has(entry.region)
      ? 'CA'
      : 'US';
    const match = findCoveredPlaceRegion(
      entry.lat,
      entry.lon,
      country,
      stopGrid,
      stopCtx.bboxes,
      entry.region,
    );
    return toCandidate(entry, match?.distKm ?? 0);
  });

  const discovered = [
    ...parseUsZctas(usZipPath, zctaZipPath, stopGrid, stopCtx.bboxes),
    ...parseCaFsas(caZipPath, stopGrid, stopCtx.bboxes),
    ...parseCities500(citiesZipPath, stopCtx, stopGrid, curatedRefs),
  ];
  const aligned = alignZip3Regions(discovered, stopCtx.stops, stopCtx.bboxes);
  const merged = mergeCuratedAndDiscoveredPlaces(curated, [
    ...curatedWithDist,
    ...aligned,
  ]);

  const byRegion = new Map<RegionId, CandidatePlace[]>();
  for (const c of merged) {
    const list = byRegion.get(c.region) ?? [];
    list.push(c);
    byRegion.set(c.region, list);
  }

  const finalRows: CandidatePlace[] = [];
  for (const region of [...byRegion.keys()].sort(compareLex)) {
    finalRows.push(
      ...capRegionPlacesByJsonBudget(region, byRegion.get(region) ?? []),
    );
  }

  const tsvPath = join(cacheDir, 'places.tsv');
  writeFileSync(tsvPath, formatPlacesTsv(finalRows), 'utf-8');
  console.log(
    `[build-geo-gazetteer] Wrote ${finalRows.length} total places -> ${tsvPath}`,
  );

  const bboxList = Object.values(stopCtx.bboxes).filter((b): b is GeoBbox =>
    Boolean(b),
  );
  const wofRecords = await buildWofBoundaries(
    cacheDir,
    stopCtx.stops,
    bboxList,
    refresh,
  );
  if (
    wofRecords.length > 0 ||
    !existsSync(join(cacheDir, 'admin-boundaries.json'))
  ) {
    const boundariesPath = join(cacheDir, 'admin-boundaries.json');
    writeAdminBoundaries(boundariesPath, buildAdminBoundariesFile(wofRecords));
    console.log(
      `[build-geo-gazetteer] Wrote ${wofRecords.length} boundaries -> ${boundariesPath}`,
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  buildGeoGazetteer(process.argv.includes('--refresh')).catch((err) => {
    console.error('[build-geo-gazetteer] Failed:', err);
    process.exit(1);
  });
}
