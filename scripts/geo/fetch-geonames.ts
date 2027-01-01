import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {SPEC_VERSION} from '../../src/core/constants.js';
import type {
  GeoPlaceEntry,
  GeoPlaceKind,
  RegionId,
} from '../../src/core/types.js';
import {writeZipResponseAtomically} from '../refresh-feeds-fetch.js';
import type {GeoBbox} from './build-boundaries.js';
import {
  asciiFold,
  cleanTsvField,
  findCoveredPlaceRegion,
  haversineKm,
  isValidCoord,
  round5,
  slugifyPlaceKey,
  type LoadedGeoStopsContext,
  type StopPoint,
} from './stop-coverage.js';

/** GeoNames US postal code archive URL. */
export const GEONAMES_US_ZIP_URL =
  'https://download.geonames.org/export/zip/US.zip';

/** GeoNames Canadian postal code archive URL. */
export const GEONAMES_CA_ZIP_URL =
  'https://download.geonames.org/export/zip/CA.zip';

/** US Census 2024 ZCTA Gazetteer archive URL. */
export const CENSUS_ZCTA_2024_URL =
  'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip';

/** GeoNames populated places (>500 residents) archive URL. */
export const GEONAMES_CITIES500_URL =
  'https://download.geonames.org/export/dump/cities500.zip';

const CA_ADMIN1_TO_PROV: Readonly<Record<string, string>> = {
  '01': 'AB',
  '02': 'BC',
  '03': 'MB',
  '04': 'NB',
  '05': 'NL',
  '07': 'NS',
  '08': 'ON',
  '09': 'PE',
  '10': 'QC',
  '11': 'SK',
  '12': 'YT',
  '13': 'NT',
  '14': 'NU',
};

/** Candidate gazetteer entry with priority scoring metadata. */
export interface CandidatePlace extends GeoPlaceEntry {
  isCurated: boolean;
  isIndexedCity: boolean;
  isZcta: boolean;
  population: number;
  minDistKm: number;
}

/** Reference coordinates for a curated place used to deduplicate nearby cities500 rows. */
export interface CuratedCoordRef {
  region: RegionId;
  nameNorm: string;
  lat: number;
  lon: number;
}

interface ZipMeta {
  city: string;
  state: string;
  lat: number;
  lon: number;
  isZcta: boolean;
}

/**
 * Largest accepted GeoNames or Census archive, in bytes. The largest, `cities500.zip`,
 * was 13,982,891 bytes in December 2026.
 */
const MAX_GEO_ZIP_BYTES = 64 * 1024 * 1024;

/**
 * Downloads a zip archive to `destPath` unless a valid cached copy exists, rejecting one
 * larger than `maxBytes` and writing it atomically.
 */
export async function ensureCachedZip(
  url: string,
  destPath: string,
  refresh: boolean,
  maxBytes: number = MAX_GEO_ZIP_BYTES,
): Promise<void> {
  if (!refresh && existsSync(destPath)) {
    const head = readFileSync(destPath).subarray(0, 4);
    if (
      head.length === 4 &&
      head[0] === 0x50 &&
      head[1] === 0x4b &&
      head[2] === 0x03 &&
      head[3] === 0x04
    ) {
      return;
    }
  }
  console.log(`[build-geo-gazetteer] Downloading ${url}...`);
  const res = await fetch(url, {
    headers: {'User-Agent': `WaitGrade-Gazetteer/${SPEC_VERSION}`},
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  await writeZipResponseAtomically(res, url, destPath, maxBytes);
}

/** Extracts a single UTF-8 text entry from a local zip archive using `unzip -p`. */
export function readZipTextEntry(zipPath: string, entryName: string): string {
  return execFileSync('unzip', ['-p', zipPath, entryName], {
    encoding: 'utf-8',
    maxBuffer: 128 * 1024 * 1024,
  });
}

function cleanCaFsaPlaceName(rawPlace: string, prov: string): string {
  const trimmed = cleanTsvField(rawPlace);
  if (trimmed.length <= 42) {
    return trimmed;
  }
  const parenIdx = trimmed.indexOf('(');
  if (parenIdx > 2) {
    const base = trimmed.slice(0, parenIdx).trim();
    const inner = trimmed.slice(parenIdx + 1, trimmed.lastIndexOf(')')).trim();
    const firstPart = inner.split('/')[0]?.trim() ?? '';
    return firstPart ? `${base} (${firstPart})` : base;
  }
  return trimmed || prov;
}

/** Parses GeoNames `US.zip` and US Census 2024 ZCTA centroids into covered candidates. */
export function parseUsZctas(
  usZipPath: string,
  zctaZipPath: string,
  stopGrid: ReadonlyMap<string, StopPoint[]>,
  bboxes: Partial<Record<RegionId, GeoBbox>>,
): CandidatePlace[] {
  const usZips = new Map<string, ZipMeta>();
  for (const line of readZipTextEntry(usZipPath, 'US.txt').split('\n')) {
    const cols = line.split('\t');
    if (cols.length < 11) {
      continue;
    }
    const zip = cols[1]?.trim() ?? '';
    const state = cols[4]?.trim() ?? '';
    if (
      !/^\d{5}$/.test(zip) ||
      state === 'AA' ||
      state === 'AE' ||
      state === 'AP'
    ) {
      continue;
    }
    const lat = Number(cols[9]);
    const lon = Number(cols[10]);
    if (!isValidCoord(lat, lon) || usZips.has(zip)) {
      continue;
    }
    usZips.set(zip, {
      city: cleanTsvField(cols[2] ?? ''),
      state,
      lat: round5(lat),
      lon: round5(lon),
      isZcta: false,
    });
  }
  for (const line of readZipTextEntry(
    zctaZipPath,
    '2024_Gaz_zcta_national.txt',
  ).split('\n')) {
    if (!line || line.startsWith('GEOID')) {
      continue;
    }
    const cols = line.split('\t');
    if (cols.length < 7) {
      continue;
    }
    const zcta = cols[0]?.trim() ?? '';
    if (!/^\d{5}$/.test(zcta)) {
      continue;
    }
    const lat = Number(cols[5]);
    const lon = Number(cols[6]);
    if (!isValidCoord(lat, lon)) {
      continue;
    }
    const prev = usZips.get(zcta);
    if (prev) {
      prev.lat = round5(lat);
      prev.lon = round5(lon);
      prev.isZcta = true;
    } else {
      usZips.set(zcta, {
        city: '',
        state: '',
        lat: round5(lat),
        lon: round5(lon),
        isZcta: true,
      });
    }
  }
  const out: CandidatePlace[] = [];
  for (const [zip, meta] of usZips) {
    if (!meta.isZcta) {
      continue;
    }
    const nearest = findCoveredPlaceRegion(
      meta.lat,
      meta.lon,
      'US',
      stopGrid,
      bboxes,
    );
    if (!nearest) {
      continue;
    }
    const cityState =
      meta.city && meta.state
        ? `${meta.city}, ${meta.state}`
        : meta.city || `ZIP ${zip}`;
    out.push({
      kind: 'zip',
      key: zip,
      label: `${zip} · ${cityState}`,
      region: nearest.region,
      lat: meta.lat,
      lon: meta.lon,
      isCurated: false,
      isIndexedCity: false,
      isZcta: true,
      population: 0,
      minDistKm: nearest.distKm,
    });
  }
  return out;
}

/** Parses GeoNames `CA.zip` FSA rows into covered Canadian metro candidates. */
export function parseCaFsas(
  caZipPath: string,
  stopGrid: ReadonlyMap<string, StopPoint[]>,
  bboxes: Partial<Record<RegionId, GeoBbox>>,
): CandidatePlace[] {
  const seen = new Set<string>();
  const out: CandidatePlace[] = [];
  for (const line of readZipTextEntry(caZipPath, 'CA.txt').split('\n')) {
    const cols = line.split('\t');
    if (cols.length < 11) {
      continue;
    }
    const fsa = (cols[1]?.trim() ?? '').toUpperCase();
    if (!/^[A-Z]\d[A-Z]$/.test(fsa) || seen.has(fsa)) {
      continue;
    }
    const lat = Number(cols[9]);
    const lon = Number(cols[10]);
    if (!isValidCoord(lat, lon)) {
      continue;
    }
    const nearest = findCoveredPlaceRegion(lat, lon, 'CA', stopGrid, bboxes);
    if (!nearest) {
      continue;
    }
    seen.add(fsa);
    const prov = cleanTsvField(cols[4] ?? '');
    const placeName = cleanCaFsaPlaceName(cols[2] ?? '', prov);
    out.push({
      kind: 'fsa',
      key: fsa,
      label: prov ? `${fsa} · ${placeName}, ${prov}` : `${fsa} · ${placeName}`,
      region: nearest.region,
      lat: round5(lat),
      lon: round5(lon),
      isCurated: false,
      isIndexedCity: false,
      isZcta: false,
      population: 0,
      minDistKm: nearest.distKm,
    });
  }
  return out;
}

/** Parses GeoNames `cities500.zip` populated places for US and Canada. */
export function parseCities500(
  citiesZipPath: string,
  stopCtx: LoadedGeoStopsContext,
  stopGrid: ReadonlyMap<string, StopPoint[]>,
  curatedCoords: readonly CuratedCoordRef[],
): CandidatePlace[] {
  const out: CandidatePlace[] = [];
  for (const line of readZipTextEntry(citiesZipPath, 'cities500.txt').split(
    '\n',
  )) {
    const cols = line.split('\t');
    if (cols.length < 15) {
      continue;
    }
    const country = cols[8]?.trim() ?? '';
    if ((country !== 'US' && country !== 'CA') || cols[6]?.trim() !== 'P') {
      continue;
    }
    const lat = Number(cols[4]);
    const lon = Number(cols[5]);
    if (!isValidCoord(lat, lon)) {
      continue;
    }
    const nearest = findCoveredPlaceRegion(
      lat,
      lon,
      country,
      stopGrid,
      stopCtx.bboxes,
    );
    if (!nearest) {
      continue;
    }
    let rawName = cleanTsvField(cols[1] ?? '');
    if (!rawName) {
      continue;
    }
    if (country === 'US' && rawName === 'New York City') {
      rawName = 'New York';
    }
    const rawAdmin1 = cols[10]?.trim() ?? '';
    const stateOrProv =
      country === 'CA'
        ? (CA_ADMIN1_TO_PROV[rawAdmin1] ?? rawAdmin1)
        : rawAdmin1;
    const population = Number(cols[14]) || 0;
    const kind: GeoPlaceKind =
      cols[7]?.trim() === 'PPLX' ? 'neighborhood' : 'city';
    const baseSlug = slugifyPlaceKey(rawName);
    const dupCurated = curatedCoords.some(
      (c) =>
        c.region === nearest.region &&
        (c.nameNorm === baseSlug ||
          (c.nameNorm.startsWith(baseSlug) &&
            haversineKm(lat, lon, c.lat, c.lon) <= 3.0)),
    );
    if (dupCurated) {
      continue;
    }
    const label = stateOrProv ? `${rawName}, ${stateOrProv}` : rawName;
    const folded = asciiFold(rawName);
    const aliases: string[] = [];
    if (folded && folded !== rawName) {
      aliases.push(stateOrProv ? `${folded}, ${stateOrProv}` : folded);
    }
    if (country === 'US' && rawName === 'New York' && stateOrProv === 'NY') {
      aliases.push('New York City, NY', 'NYC');
    }
    const regionCities = stopCtx.indexedCitiesByRegion.get(nearest.region);
    const isIndexedCity = Boolean(
      regionCities &&
      (regionCities.has(asciiFold(label).toLowerCase()) ||
        regionCities.has(asciiFold(rawName).toLowerCase())),
    );
    out.push({
      kind,
      key: stateOrProv ? `${baseSlug}-${stateOrProv.toLowerCase()}` : baseSlug,
      label,
      region: nearest.region,
      lat: round5(lat),
      lon: round5(lon),
      ...(aliases.length > 0 ? {aliases} : {}),
      isCurated: false,
      isIndexedCity,
      isZcta: false,
      population,
      minDistKm: nearest.distKm,
    });
  }
  return out;
}
