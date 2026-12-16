import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {SPEC_VERSION} from '../src/core/constants.js';
import type {
  GeoIndex,
  GeoPlaceEntry,
  GeoPlaceKind,
  GeoRegionPlacesFile,
  GeoRegionStopsFile,
  RegionId,
} from '../src/core/types.js';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  resolveCompilerBinary,
} from './lib/cli-utils.js';
import {loadExportedConfig} from './load-config.js';

const GEONAMES_US_ZIP_URL = 'https://download.geonames.org/export/zip/US.zip';
const GEONAMES_CA_ZIP_URL = 'https://download.geonames.org/export/zip/CA.zip';
const CENSUS_ZCTA_2024_URL =
  'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip';
const GEONAMES_CITIES500_URL =
  'https://download.geonames.org/export/dump/cities500.zip';

const MAX_METRO_STOP_DIST_KM = 35;
const MAX_NATIONAL_STOP_DIST_KM = 3.2;
const METRO_BBOX_PAD_DEG = 0.25;
const REGION_PLACES_SOFT_CAP_BYTES = 144 * 1024;
const EARTH_RADIUS_KM = 6371.0088;

const METRO_REGIONS = new Set<RegionId>([
  'bay-area',
  'nyc',
  'chicago',
  'boston',
  'dc-baltimore',
  'philadelphia',
  'los-angeles',
  'toronto',
  'seattle',
  'montreal',
]);

const US_METRO_REGIONS = new Set<RegionId>([
  'bay-area',
  'nyc',
  'chicago',
  'boston',
  'dc-baltimore',
  'philadelphia',
  'los-angeles',
  'seattle',
]);

const CA_METRO_REGIONS = new Set<RegionId>(['toronto', 'montreal']);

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

interface CuratedPlaceSeed {
  kind: GeoPlaceKind;
  key: string;
  label: string;
  region: RegionId;
  lat: number;
  lon: number;
  aliases?: string[];
}

const CURATED_PLACES: readonly CuratedPlaceSeed[] = [
  // Bay Area
  {
    kind: 'neighborhood',
    key: 'mission-district',
    label: 'Mission District · San Francisco, CA',
    region: 'bay-area',
    lat: 37.75993,
    lon: -122.41914,
    aliases: ['SF Mission', 'The Mission', 'Mission'],
  },
  {
    kind: 'neighborhood',
    key: 'castro-sf',
    label: 'The Castro · San Francisco, CA',
    region: 'bay-area',
    lat: 37.7609,
    lon: -122.435,
    aliases: ['Castro', 'SF Castro'],
  },
  {
    kind: 'neighborhood',
    key: 'soma-sf',
    label: 'SoMa · San Francisco, CA',
    region: 'bay-area',
    lat: 37.7785,
    lon: -122.4056,
    aliases: ['South of Market', 'SoMa SF'],
  },
  {
    kind: 'neighborhood',
    key: 'fidi-sf',
    label: 'Financial District · San Francisco, CA',
    region: 'bay-area',
    lat: 37.7946,
    lon: -122.3999,
    aliases: ['Downtown SF', 'FiDi SF'],
  },
  {
    kind: 'neighborhood',
    key: 'sunset-sf',
    label: 'Sunset District · San Francisco, CA',
    region: 'bay-area',
    lat: 37.7544,
    lon: -122.4945,
    aliases: ['Inner Sunset', 'Outer Sunset'],
  },
  {
    kind: 'neighborhood',
    key: 'richmond-district-sf',
    label: 'Richmond District · San Francisco, CA',
    region: 'bay-area',
    lat: 37.7798,
    lon: -122.4828,
    aliases: ['Inner Richmond', 'Outer Richmond'],
  },
  {
    kind: 'neighborhood',
    key: 'temescal-oakland',
    label: 'Temescal · Oakland, CA',
    region: 'bay-area',
    lat: 37.8344,
    lon: -122.2647,
    aliases: ['Temescal Oakland'],
  },
  {
    kind: 'neighborhood',
    key: 'rockridge-oakland',
    label: 'Rockridge · Oakland, CA',
    region: 'bay-area',
    lat: 37.8446,
    lon: -122.2516,
    aliases: ['Rockridge Oakland'],
  },
  {
    kind: 'landmark',
    key: 'uc-berkeley',
    label: 'UC Berkeley · Berkeley, CA',
    region: 'bay-area',
    lat: 37.8719,
    lon: -122.2585,
    aliases: ['Cal Berkeley', 'Downtown Berkeley'],
  },
  {
    kind: 'landmark',
    key: 'sfo-airport',
    label: 'San Francisco International Airport (SFO)',
    region: 'bay-area',
    lat: 37.616,
    lon: -122.3924,
    aliases: ['SFO'],
  },

  // NYC Metro
  {
    kind: 'neighborhood',
    key: 'midtown-manhattan',
    label: 'Midtown · New York, NY',
    region: 'nyc',
    lat: 40.7549,
    lon: -73.984,
    aliases: ['NYC Midtown', 'Midtown Manhattan', 'Midtown NYC'],
  },
  {
    kind: 'neighborhood',
    key: 'lower-manhattan',
    label: 'Financial District · New York, NY',
    region: 'nyc',
    lat: 40.7075,
    lon: -74.0113,
    aliases: ['Lower Manhattan', 'FiDi NYC', 'Wall Street'],
  },
  {
    kind: 'neighborhood',
    key: 'chelsea-nyc',
    label: 'Chelsea · New York, NY',
    region: 'nyc',
    lat: 40.7465,
    lon: -74.0014,
    aliases: ['Chelsea Manhattan'],
  },
  {
    kind: 'neighborhood',
    key: 'upper-west-side',
    label: 'Upper West Side · New York, NY',
    region: 'nyc',
    lat: 40.787,
    lon: -73.9754,
    aliases: ['UWS', 'Upper West Side Manhattan'],
  },
  {
    kind: 'neighborhood',
    key: 'upper-east-side',
    label: 'Upper East Side · New York, NY',
    region: 'nyc',
    lat: 40.7736,
    lon: -73.9566,
    aliases: ['UES', 'Upper East Side Manhattan'],
  },
  {
    kind: 'neighborhood',
    key: 'williamsburg-brooklyn',
    label: 'Williamsburg · Brooklyn, NY',
    region: 'nyc',
    lat: 40.7128,
    lon: -73.9571,
    aliases: ['Williamsburg'],
  },
  {
    kind: 'neighborhood',
    key: 'downtown-brooklyn',
    label: 'Downtown Brooklyn · Brooklyn, NY',
    region: 'nyc',
    lat: 40.6929,
    lon: -73.9875,
    aliases: ['Brooklyn Downtown'],
  },
  {
    kind: 'neighborhood',
    key: 'park-slope-brooklyn',
    label: 'Park Slope · Brooklyn, NY',
    region: 'nyc',
    lat: 40.6721,
    lon: -73.9815,
    aliases: ['Park Slope'],
  },
  {
    kind: 'neighborhood',
    key: 'astoria-queens',
    label: 'Astoria · Queens, NY',
    region: 'nyc',
    lat: 40.7644,
    lon: -73.9235,
    aliases: ['Astoria'],
  },
  {
    kind: 'neighborhood',
    key: 'long-island-city',
    label: 'Long Island City · Queens, NY',
    region: 'nyc',
    lat: 40.7447,
    lon: -73.9485,
    aliases: ['LIC'],
  },
  {
    kind: 'neighborhood',
    key: 'jackson-heights-queens',
    label: 'Jackson Heights · Queens, NY',
    region: 'nyc',
    lat: 40.7557,
    lon: -73.8831,
    aliases: ['Jackson Heights'],
  },
  {
    kind: 'landmark',
    key: 'jfk-airport',
    label: 'John F. Kennedy International Airport (JFK)',
    region: 'nyc',
    lat: 40.6413,
    lon: -73.7781,
    aliases: ['JFK'],
  },

  // Chicago
  {
    kind: 'neighborhood',
    key: 'logan-square',
    label: 'Logan Square · Chicago, IL',
    region: 'chicago',
    lat: 41.92337,
    lon: -87.69922,
    aliases: ['Chicago Logan Sq', 'Logan Sq'],
  },
  {
    kind: 'neighborhood',
    key: 'the-loop-chicago',
    label: 'The Loop · Chicago, IL',
    region: 'chicago',
    lat: 41.8818,
    lon: -87.6298,
    aliases: ['Chicago Loop', 'Downtown Chicago'],
  },
  {
    kind: 'neighborhood',
    key: 'wicker-park-chicago',
    label: 'Wicker Park · Chicago, IL',
    region: 'chicago',
    lat: 41.9088,
    lon: -87.6796,
    aliases: ['Wicker Park'],
  },
  {
    kind: 'neighborhood',
    key: 'lincoln-park-chicago',
    label: 'Lincoln Park · Chicago, IL',
    region: 'chicago',
    lat: 41.9214,
    lon: -87.6513,
    aliases: ['Lincoln Park'],
  },
  {
    kind: 'neighborhood',
    key: 'lakeview-chicago',
    label: 'Lakeview · Chicago, IL',
    region: 'chicago',
    lat: 41.9436,
    lon: -87.6584,
    aliases: ['Lakeview'],
  },
  {
    kind: 'neighborhood',
    key: 'west-loop-chicago',
    label: 'West Loop · Chicago, IL',
    region: 'chicago',
    lat: 41.8842,
    lon: -87.6502,
    aliases: ['West Loop', 'Fulton Market'],
  },
  {
    kind: 'neighborhood',
    key: 'hyde-park-chicago',
    label: 'Hyde Park · Chicago, IL',
    region: 'chicago',
    lat: 41.7943,
    lon: -87.5907,
    aliases: ['Hyde Park Chicago', 'UChicago'],
  },
  {
    kind: 'neighborhood',
    key: 'pilsen-chicago',
    label: 'Pilsen · Chicago, IL',
    region: 'chicago',
    lat: 41.8565,
    lon: -87.6561,
    aliases: ['Pilsen'],
  },
  {
    kind: 'landmark',
    key: 'ohare-airport',
    label: "O'Hare International Airport (ORD)",
    region: 'chicago',
    lat: 41.9742,
    lon: -87.9073,
    aliases: ['ORD', "O'Hare"],
  },

  // Boston
  {
    kind: 'neighborhood',
    key: 'back-bay-boston',
    label: 'Back Bay · Boston, MA',
    region: 'boston',
    lat: 42.3503,
    lon: -71.081,
    aliases: ['Back Bay'],
  },
  {
    kind: 'neighborhood',
    key: 'fenway-boston',
    label: 'Fenway · Boston, MA',
    region: 'boston',
    lat: 42.3429,
    lon: -71.1003,
    aliases: ['Fenway Kenmore', 'Kenmore'],
  },
  {
    kind: 'neighborhood',
    key: 'seaport-boston',
    label: 'Seaport District · Boston, MA',
    region: 'boston',
    lat: 42.3519,
    lon: -71.045,
    aliases: ['Boston Seaport', 'South Boston Waterfront'],
  },
  {
    kind: 'neighborhood',
    key: 'harvard-square',
    label: 'Harvard Square · Cambridge, MA',
    region: 'boston',
    lat: 42.3736,
    lon: -71.119,
    aliases: ['Harvard Sq'],
  },
  {
    kind: 'neighborhood',
    key: 'kendall-square',
    label: 'Kendall Square · Cambridge, MA',
    region: 'boston',
    lat: 42.3625,
    lon: -71.0862,
    aliases: ['Kendall MIT'],
  },
  {
    kind: 'neighborhood',
    key: 'davis-square',
    label: 'Davis Square · Somerville, MA',
    region: 'boston',
    lat: 42.3967,
    lon: -71.1224,
    aliases: ['Davis Sq'],
  },
  {
    kind: 'landmark',
    key: 'logan-airport',
    label: 'Boston Logan International Airport (BOS)',
    region: 'boston',
    lat: 42.3656,
    lon: -71.0096,
    aliases: ['Logan Airport', 'BOS'],
  },

  // DC-Baltimore
  {
    kind: 'neighborhood',
    key: 'dupont-circle',
    label: 'Dupont Circle · Washington, DC',
    region: 'dc-baltimore',
    lat: 38.9097,
    lon: -77.0434,
    aliases: ['Dupont Circle'],
  },
  {
    kind: 'neighborhood',
    key: 'capitol-hill-dc',
    label: 'Capitol Hill · Washington, DC',
    region: 'dc-baltimore',
    lat: 38.886,
    lon: -76.9996,
    aliases: ['Capitol Hill DC'],
  },
  {
    kind: 'neighborhood',
    key: 'navy-yard-dc',
    label: 'Navy Yard · Washington, DC',
    region: 'dc-baltimore',
    lat: 38.8765,
    lon: -77.0033,
    aliases: ['Navy Yard'],
  },
  {
    kind: 'neighborhood',
    key: 'u-street-dc',
    label: 'U Street / Shaw · Washington, DC',
    region: 'dc-baltimore',
    lat: 38.917,
    lon: -77.0289,
    aliases: ['U Street', 'Shaw DC'],
  },
  {
    kind: 'neighborhood',
    key: 'clarendon-arlington',
    label: 'Clarendon · Arlington, VA',
    region: 'dc-baltimore',
    lat: 38.8865,
    lon: -77.0947,
    aliases: ['Clarendon'],
  },
  {
    kind: 'neighborhood',
    key: 'inner-harbor-baltimore',
    label: 'Inner Harbor · Baltimore, MD',
    region: 'dc-baltimore',
    lat: 39.2858,
    lon: -76.6131,
    aliases: ['Downtown Baltimore', 'Inner Harbor'],
  },
  {
    kind: 'landmark',
    key: 'dca-airport',
    label: 'Reagan National Airport (DCA)',
    region: 'dc-baltimore',
    lat: 38.8512,
    lon: -77.0402,
    aliases: ['DCA', 'National Airport'],
  },

  // Philadelphia
  {
    kind: 'neighborhood',
    key: 'center-city-philly',
    label: 'Center City · Philadelphia, PA',
    region: 'philadelphia',
    lat: 39.9526,
    lon: -75.1652,
    aliases: ['Center City', 'Downtown Philadelphia'],
  },
  {
    kind: 'neighborhood',
    key: 'university-city-philly',
    label: 'University City · Philadelphia, PA',
    region: 'philadelphia',
    lat: 39.9522,
    lon: -75.1932,
    aliases: ['University City', 'UPenn'],
  },
  {
    kind: 'neighborhood',
    key: 'fishtown-philly',
    label: 'Fishtown · Philadelphia, PA',
    region: 'philadelphia',
    lat: 39.972,
    lon: -75.1342,
    aliases: ['Fishtown'],
  },
  {
    kind: 'neighborhood',
    key: 'south-philly',
    label: 'South Philadelphia · Philadelphia, PA',
    region: 'philadelphia',
    lat: 39.927,
    lon: -75.168,
    aliases: ['South Philly'],
  },
  {
    kind: 'neighborhood',
    key: 'old-city-philly',
    label: 'Old City · Philadelphia, PA',
    region: 'philadelphia',
    lat: 39.9502,
    lon: -75.1445,
    aliases: ['Old City'],
  },
  {
    kind: 'landmark',
    key: 'phl-airport',
    label: 'Philadelphia International Airport (PHL)',
    region: 'philadelphia',
    lat: 39.8744,
    lon: -75.2424,
    aliases: ['PHL'],
  },

  // Los Angeles
  {
    kind: 'neighborhood',
    key: 'downtown-la',
    label: 'Downtown Los Angeles, CA',
    region: 'los-angeles',
    lat: 34.0407,
    lon: -118.2468,
    aliases: ['DTLA', 'Downtown LA'],
  },
  {
    kind: 'neighborhood',
    key: 'koreatown-la',
    label: 'Koreatown · Los Angeles, CA',
    region: 'los-angeles',
    lat: 34.0597,
    lon: -118.3009,
    aliases: ['Koreatown', 'K-Town LA'],
  },
  {
    kind: 'neighborhood',
    key: 'hollywood-la',
    label: 'Hollywood · Los Angeles, CA',
    region: 'los-angeles',
    lat: 34.0983,
    lon: -118.3267,
    aliases: ['Hollywood'],
  },
  {
    kind: 'neighborhood',
    key: 'silver-lake-la',
    label: 'Silver Lake · Los Angeles, CA',
    region: 'los-angeles',
    lat: 34.0869,
    lon: -118.2702,
    aliases: ['Silver Lake'],
  },
  {
    kind: 'neighborhood',
    key: 'westwood-la',
    label: 'Westwood / UCLA · Los Angeles, CA',
    region: 'los-angeles',
    lat: 34.0635,
    lon: -118.4455,
    aliases: ['Westwood', 'UCLA'],
  },
  {
    kind: 'landmark',
    key: 'lax-airport',
    label: 'Los Angeles International Airport (LAX)',
    region: 'los-angeles',
    lat: 33.9416,
    lon: -118.4085,
    aliases: ['LAX'],
  },

  // Toronto
  {
    kind: 'neighborhood',
    key: 'downtown-toronto',
    label: 'Downtown Toronto, ON',
    region: 'toronto',
    lat: 43.6532,
    lon: -79.3832,
    aliases: ['Financial District Toronto'],
  },
  {
    kind: 'neighborhood',
    key: 'the-annex-toronto',
    label: 'The Annex · Toronto, ON',
    region: 'toronto',
    lat: 43.6696,
    lon: -79.4038,
    aliases: ['The Annex', 'Annex Toronto'],
  },
  {
    kind: 'neighborhood',
    key: 'liberty-village-toronto',
    label: 'Liberty Village · Toronto, ON',
    region: 'toronto',
    lat: 43.6383,
    lon: -79.4202,
    aliases: ['Liberty Village'],
  },
  {
    kind: 'neighborhood',
    key: 'yorkville-toronto',
    label: 'Yorkville · Toronto, ON',
    region: 'toronto',
    lat: 43.6709,
    lon: -79.3933,
    aliases: ['Yorkville', 'Bloor-Yorkville'],
  },
  {
    kind: 'neighborhood',
    key: 'leslieville-toronto',
    label: 'Leslieville · Toronto, ON',
    region: 'toronto',
    lat: 43.6626,
    lon: -79.3357,
    aliases: ['Leslieville'],
  },
  {
    kind: 'landmark',
    key: 'pearson-airport',
    label: 'Toronto Pearson International Airport (YYZ)',
    region: 'toronto',
    lat: 43.6777,
    lon: -79.6248,
    aliases: ['YYZ', 'Pearson Airport'],
  },

  // Seattle
  {
    kind: 'neighborhood',
    key: 'capitol-hill-seattle',
    label: 'Capitol Hill · Seattle, WA',
    region: 'seattle',
    lat: 47.6253,
    lon: -122.3222,
    aliases: ['Capitol Hill Seattle'],
  },
  {
    kind: 'neighborhood',
    key: 'ballard-seattle',
    label: 'Ballard · Seattle, WA',
    region: 'seattle',
    lat: 47.6687,
    lon: -122.3845,
    aliases: ['Ballard'],
  },
  {
    kind: 'neighborhood',
    key: 'u-district-seattle',
    label: 'University District · Seattle, WA',
    region: 'seattle',
    lat: 47.6615,
    lon: -122.3131,
    aliases: ['U District', 'UW Seattle'],
  },
  {
    kind: 'neighborhood',
    key: 'belltown-seattle',
    label: 'Belltown · Seattle, WA',
    region: 'seattle',
    lat: 47.6146,
    lon: -122.3452,
    aliases: ['Belltown'],
  },
  {
    kind: 'neighborhood',
    key: 'columbia-city-seattle',
    label: 'Columbia City · Seattle, WA',
    region: 'seattle',
    lat: 47.5593,
    lon: -122.2865,
    aliases: ['Columbia City'],
  },
  {
    kind: 'landmark',
    key: 'seatac-airport',
    label: 'Seattle-Tacoma International Airport (SEA)',
    region: 'seattle',
    lat: 47.4502,
    lon: -122.3088,
    aliases: ['Sea-Tac', 'SeaTac'],
  },

  // Montreal
  {
    kind: 'neighborhood',
    key: 'plateau-mont-royal',
    label: 'Plateau-Mont-Royal · Montreal, QC',
    region: 'montreal',
    lat: 45.5225,
    lon: -73.5718,
    aliases: ['Le Plateau', 'Plateau Montreal'],
  },
  {
    kind: 'neighborhood',
    key: 'mile-end-montreal',
    label: 'Mile End · Montreal, QC',
    region: 'montreal',
    lat: 45.5245,
    lon: -73.5993,
    aliases: ['Mile End'],
  },
  {
    kind: 'neighborhood',
    key: 'old-montreal',
    label: 'Old Montreal · Montreal, QC',
    region: 'montreal',
    lat: 45.5048,
    lon: -73.5535,
    aliases: ['Vieux-Montreal', 'Vieux-Montréal'],
  },
  {
    kind: 'neighborhood',
    key: 'downtown-montreal',
    label: 'Downtown Montreal, QC',
    region: 'montreal',
    lat: 45.5017,
    lon: -73.5673,
    aliases: ['Centre-Ville Montreal'],
  },
  {
    kind: 'neighborhood',
    key: 'griffintown-montreal',
    label: 'Griffintown · Montreal, QC',
    region: 'montreal',
    lat: 45.4922,
    lon: -73.5594,
    aliases: ['Griffintown'],
  },
  {
    kind: 'landmark',
    key: 'yul-airport',
    label: 'Montréal-Trudeau International Airport (YUL)',
    region: 'montreal',
    lat: 45.4706,
    lon: -73.7408,
    aliases: ['YUL', 'Dorval Airport'],
  },
];

interface StopPoint {
  region: RegionId;
  lat: number;
  lon: number;
  isMetro: boolean;
}

interface LoadedGeoStopsContext {
  stops: StopPoint[];
  bboxes: Partial<
    Record<
      RegionId,
      {minLat: number; maxLat: number; minLon: number; maxLon: number}
    >
  >;
  indexedCitiesByRegion: Map<RegionId, Set<string>>;
}

interface CandidatePlace extends GeoPlaceEntry {
  isCurated: boolean;
  isIndexedCity: boolean;
  isZcta: boolean;
  population: number;
  minDistKm: number;
}

function round5(value: number): number {
  const r = Math.round(value * 100_000) / 100_000;
  return r === 0 ? 0 : r;
}

function isValidCoord(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6)
  );
}

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dp = (lat2 - lat1) * rad;
  const dl = (lon2 - lon1) * rad;
  const sinDp = Math.sin(dp * 0.5);
  const sinDl = Math.sin(dl * 0.5);
  const a = sinDp * sinDp + Math.cos(p1) * Math.cos(p2) * sinDl * sinDl;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function slugifyPlaceKey(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'place'
  );
}

function asciiFold(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function cleanTsvField(raw: string): string {
  return raw.replace(/[\t\r\n]+/g, ' ').trim();
}

function pointInPaddedBbox(
  lat: number,
  lon: number,
  bbox: {minLat: number; maxLat: number; minLon: number; maxLon: number},
  padDeg: number,
): boolean {
  return (
    lat >= bbox.minLat - padDeg &&
    lat <= bbox.maxLat + padDeg &&
    lon >= bbox.minLon - padDeg &&
    lon <= bbox.maxLon + padDeg
  );
}

async function ensureCachedZip(
  url: string,
  destPath: string,
  refresh: boolean,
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
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (
    bytes.length < 100 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new Error(`Invalid zip archive downloaded from ${url}`);
  }
  writeFileSync(destPath, bytes);
}

function readZipTextEntry(zipPath: string, entryName: string): string {
  return execFileSync('unzip', ['-p', zipPath, entryName], {
    encoding: 'utf-8',
    maxBuffer: 128 * 1024 * 1024,
  });
}

function loadIndexedStopPoints(): LoadedGeoStopsContext {
  const geoDir = join(DEFAULT_DATA_V1_DIR, 'geo');
  const geoIndexPath = join(geoDir, 'index.json');
  const collectFromGeoDir = (dir: string): LoadedGeoStopsContext => {
    const idx = JSON.parse(
      readFileSync(join(dir, 'index.json'), 'utf-8'),
    ) as GeoIndex;
    const stops: StopPoint[] = [];
    const bboxes: Partial<
      Record<
        RegionId,
        {minLat: number; maxLat: number; minLon: number; maxLon: number}
      >
    > = {};
    const indexedCitiesByRegion = new Map<RegionId, Set<string>>();

    for (const [regId, meta] of Object.entries(idx.regions)) {
      if (!meta) {
        continue;
      }
      const region = regId as RegionId;
      bboxes[region] = meta.bbox;
      const citySet = new Set<string>();
      indexedCitiesByRegion.set(region, citySet);

      const stopsPath = join(dir, '..', meta.stopsFile);
      if (!existsSync(stopsPath)) {
        continue;
      }
      const parsed = JSON.parse(
        readFileSync(stopsPath, 'utf-8'),
      ) as GeoRegionStopsFile;
      for (const s of parsed.stops) {
        if (isValidCoord(s.lat, s.lon)) {
          stops.push({
            region,
            lat: s.lat,
            lon: s.lon,
            isMetro: METRO_REGIONS.has(region),
          });
        }
        const cityNorm = asciiFold(s.city).toLowerCase();
        if (cityNorm) {
          citySet.add(cityNorm);
          const cityBase = cityNorm.split(',')[0]?.trim();
          if (cityBase) {
            citySet.add(cityBase);
          }
        }
      }
    }
    return {stops, bboxes, indexedCitiesByRegion};
  };

  if (existsSync(geoIndexPath)) {
    const ctx = collectFromGeoDir(geoDir);
    if (ctx.stops.length > 0) {
      return ctx;
    }
  }

  const feedsDir = join(DEFAULT_DATA_V1_DIR, 'feeds');
  if (!existsSync(feedsDir)) {
    throw new Error(
      'Missing compiled stop coordinates in public/data/v1/geo/ or public/data/v1/feeds/ — run `npm run pull:data` or `npm run compile:shards` first.',
    );
  }

  const tmpOut = mkdtempSync(join(tmpdir(), 'waitgrade-gazetteer-stops-'));
  try {
    const cfg = loadExportedConfig(REPO_ROOT);
    const cfgPath = join(tmpOut, 'exported-config.json');
    const outV1 = join(tmpOut, 'v1');
    writeFileSync(cfgPath, `${JSON.stringify(cfg)}\n`, 'utf-8');
    const compilerBin = resolveCompilerBinary();
    execFileSync(
      compilerBin,
      [
        'assemble',
        '--config',
        cfgPath,
        '--shards-dir',
        feedsDir,
        '--out',
        outV1,
      ],
      {cwd: REPO_ROOT, stdio: 'pipe'},
    );
    const ctx = collectFromGeoDir(join(outV1, 'geo'));
    if (ctx.stops.length === 0) {
      throw new Error('Assembled shards produced 0 stop coordinates');
    }
    return ctx;
  } finally {
    rmSync(tmpOut, {recursive: true, force: true});
  }
}

function buildSpatialGrid(
  stops: readonly StopPoint[],
): Map<string, StopPoint[]> {
  const grid = new Map<string, StopPoint[]>();
  for (const s of stops) {
    const key = `${Math.floor(s.lat)}:${Math.floor(s.lon)}`;
    const bucket = grid.get(key);
    if (bucket) {
      bucket.push(s);
    } else {
      grid.set(key, [s]);
    }
  }
  return grid;
}

function findCoveredPlaceRegion(
  lat: number,
  lon: number,
  country: 'US' | 'CA',
  grid: ReadonlyMap<string, StopPoint[]>,
  bboxes: Partial<
    Record<
      RegionId,
      {minLat: number; maxLat: number; minLon: number; maxLon: number}
    >
  >,
  preferredRegion?: RegionId,
): {region: RegionId; distKm: number} | null {
  const allowedMetros = country === 'CA' ? CA_METRO_REGIONS : US_METRO_REGIONS;
  const cLat = Math.floor(lat);
  const cLon = Math.floor(lon);
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLonCells = Math.ceil(MAX_METRO_STOP_DIST_KM / (111.32 * cosLat));

  let bestMetro: {region: RegionId; distKm: number} | null = null;
  let bestNationalDist = Number.POSITIVE_INFINITY;
  let bestPreferredDist = Number.POSITIVE_INFINITY;

  for (let dLat = -1; dLat <= 1; dLat++) {
    for (let dLon = -dLonCells; dLon <= dLonCells; dLon++) {
      const bucket = grid.get(`${cLat + dLat}:${cLon + dLon}`);
      if (!bucket) {
        continue;
      }
      for (const s of bucket) {
        if (s.isMetro) {
          if (!allowedMetros.has(s.region)) {
            continue;
          }
          const bbox = bboxes[s.region];
          if (bbox && !pointInPaddedBbox(lat, lon, bbox, METRO_BBOX_PAD_DEG)) {
            continue;
          }
          const d = haversineKm(lat, lon, s.lat, s.lon);
          if (d > MAX_METRO_STOP_DIST_KM) {
            continue;
          }
          if (
            preferredRegion &&
            s.region === preferredRegion &&
            d < bestPreferredDist
          ) {
            bestPreferredDist = d;
          }
          if (
            !bestMetro ||
            d < bestMetro.distKm - 1e-9 ||
            (Math.abs(d - bestMetro.distKm) <= 1e-9 &&
              s.region < bestMetro.region)
          ) {
            bestMetro = {region: s.region, distKm: d};
          }
        } else if (country === 'US') {
          const d = haversineKm(lat, lon, s.lat, s.lon);
          if (d <= MAX_NATIONAL_STOP_DIST_KM && d < bestNationalDist) {
            bestNationalDist = d;
          }
        }
      }
    }
  }

  if (preferredRegion && Number.isFinite(bestPreferredDist)) {
    return {region: preferredRegion, distKm: bestPreferredDist};
  }
  if (bestMetro) {
    return bestMetro;
  }
  if (country === 'US' && Number.isFinite(bestNationalDist)) {
    return {region: 'national', distKm: bestNationalDist};
  }
  return null;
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
    if (firstPart) {
      return `${base} (${firstPart})`;
    }
    return base;
  }
  return trimmed || prov;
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
  if (p.minDistKm <= 20) {
    return 700_000 + Math.max(0, 20 - p.minDistKm) * 2_000;
  }
  return 300_000 + distBonus * 2;
}

function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
  };
}

function capRegionPlacesByJsonBudget(
  region: RegionId,
  candidates: CandidatePlace[],
): CandidatePlace[] {
  const curated = candidates.filter((c) => c.isCurated);
  const nonCurated = candidates.filter((c) => !c.isCurated);

  nonCurated.sort((a, b) => {
    const pa = candidatePriorityScore(a);
    const pb = candidatePriorityScore(b);
    if (pb !== pa) {
      return pb - pa;
    }
    return (
      compareLex(a.kind, b.kind) ||
      compareLex(a.key, b.key) ||
      compareLex(a.label, b.label)
    );
  });

  const measureBytes = (items: readonly CandidatePlace[]): number => {
    const sorted = [...items].sort(
      (a, b) =>
        compareLex(a.kind, b.kind) ||
        compareLex(a.key, b.key) ||
        compareLex(a.label, b.label),
    );
    const payload: GeoRegionPlacesFile = {
      generatedAt: '2026-12-09T00:00:00.000Z',
      specVersion: SPEC_VERSION,
      region,
      places: sorted.map(toGeoPlaceEntry),
    };
    return Buffer.byteLength(JSON.stringify(payload), 'utf-8');
  };

  const fullBytes = measureBytes(candidates);
  if (fullBytes <= REGION_PLACES_SOFT_CAP_BYTES) {
    return candidates;
  }

  let lo = 0;
  let hi = nonCurated.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const bytes = measureBytes([...curated, ...nonCurated.slice(0, mid)]);
    if (bytes <= REGION_PLACES_SOFT_CAP_BYTES) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const kept = [...curated, ...nonCurated.slice(0, lo)];
  const finalBytes = measureBytes(kept);
  if (finalBytes > 150 * 1024) {
    throw new Error(
      `Region ${region} places JSON exceeds 150 KB cap even after truncation (${finalBytes} bytes)`,
    );
  }
  return kept;
}

/**
 * Builds deterministic `config/geo/places.tsv` combining GeoNames US/CA postal codes,
 * US Census 2024 ZCTA centroids, GeoNames cities500 places, and curated metro transit
 * neighborhoods aligned by country and covered by `/api/v1/near`.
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
  console.log(
    `[build-geo-gazetteer] Loaded ${stopCtx.stops.length} indexed GTFS stop coordinates.`,
  );

  // 1. Parse US.zip + US Census 2024 ZCTA centroids
  interface ZipMeta {
    city: string;
    state: string;
    lat: number;
    lon: number;
    isZcta: boolean;
  }
  const usZips = new Map<string, ZipMeta>();
  const usTxt = readZipTextEntry(usZipPath, 'US.txt');
  for (const line of usTxt.split('\n')) {
    if (!line) {
      continue;
    }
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
    if (!isValidCoord(lat, lon)) {
      continue;
    }
    const city = cleanTsvField(cols[2] ?? '');
    if (!usZips.has(zip)) {
      usZips.set(zip, {
        city,
        state,
        lat: round5(lat),
        lon: round5(lon),
        isZcta: false,
      });
    }
  }

  const zctaTxt = readZipTextEntry(zctaZipPath, '2024_Gaz_zcta_national.txt');
  for (const line of zctaTxt.split('\n')) {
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

  const candidates: CandidatePlace[] = [];
  const curatedCoords: Array<{
    region: RegionId;
    nameNorm: string;
    lat: number;
    lon: number;
  }> = [];

  // 2. Curated transit neighborhoods & landmarks
  for (const seed of CURATED_PLACES) {
    const seedCountry: 'US' | 'CA' = CA_METRO_REGIONS.has(seed.region)
      ? 'CA'
      : 'US';
    const match = findCoveredPlaceRegion(
      seed.lat,
      seed.lon,
      seedCountry,
      stopGrid,
      stopCtx.bboxes,
      seed.region,
    );
    if (!match) {
      continue;
    }
    const entry: CandidatePlace = {
      kind: seed.kind,
      key: seed.key,
      label: seed.label,
      region: seed.region,
      lat: round5(seed.lat),
      lon: round5(seed.lon),
      ...(seed.aliases && seed.aliases.length > 0
        ? {aliases: [...seed.aliases]}
        : {}),
      isCurated: true,
      isIndexedCity: true,
      isZcta: false,
      population: 1_000_000,
      minDistKm: match.distKm,
    };
    candidates.push(entry);
    curatedCoords.push({
      region: seed.region,
      nameNorm: slugifyPlaceKey(seed.label.split('·')[0] ?? seed.key),
      lat: entry.lat,
      lon: entry.lon,
    });
  }

  // 3. Filter US ZCTAs within metro coverage (<=35 km + padded bbox) or national (<=3.2 km)
  for (const [zip, meta] of usZips) {
    if (!meta.isZcta) {
      continue;
    }
    const nearest = findCoveredPlaceRegion(
      meta.lat,
      meta.lon,
      'US',
      stopGrid,
      stopCtx.bboxes,
    );
    if (!nearest) {
      continue;
    }
    const cityState =
      meta.city && meta.state
        ? `${meta.city}, ${meta.state}`
        : meta.city || `ZIP ${zip}`;
    candidates.push({
      kind: 'zip',
      key: zip,
      label: `${zip} · ${cityState}`,
      region: nearest.region,
      lat: meta.lat,
      lon: meta.lon,
      isCurated: false,
      isIndexedCity: false,
      isZcta: meta.isZcta,
      population: 0,
      minDistKm: nearest.distKm,
    });
  }

  // 4. Parse CA.zip FSAs (strictly mapped to Canadian metros: toronto / montreal)
  const caTxt = readZipTextEntry(caZipPath, 'CA.txt');
  const seenFsa = new Set<string>();
  for (const line of caTxt.split('\n')) {
    if (!line) {
      continue;
    }
    const cols = line.split('\t');
    if (cols.length < 11) {
      continue;
    }
    const fsa = (cols[1]?.trim() ?? '').toUpperCase();
    if (!/^[A-Z]\d[A-Z]$/.test(fsa) || seenFsa.has(fsa)) {
      continue;
    }
    const lat = Number(cols[9]);
    const lon = Number(cols[10]);
    if (!isValidCoord(lat, lon)) {
      continue;
    }
    const nearest = findCoveredPlaceRegion(
      lat,
      lon,
      'CA',
      stopGrid,
      stopCtx.bboxes,
    );
    if (!nearest) {
      continue;
    }
    seenFsa.add(fsa);
    const prov = cleanTsvField(cols[4] ?? '');
    const placeName = cleanCaFsaPlaceName(cols[2] ?? '', prov);
    const label = prov
      ? `${fsa} · ${placeName}, ${prov}`
      : `${fsa} · ${placeName}`;
    candidates.push({
      kind: 'fsa',
      key: fsa,
      label,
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

  // 5. Parse GeoNames cities500.zip (US + CA, country-aligned)
  const citiesTxt = readZipTextEntry(citiesZipPath, 'cities500.txt');
  for (const line of citiesTxt.split('\n')) {
    if (!line) {
      continue;
    }
    const cols = line.split('\t');
    if (cols.length < 15) {
      continue;
    }
    const country = cols[8]?.trim() ?? '';
    const featureClass = cols[6]?.trim() ?? '';
    const featureCode = cols[7]?.trim() ?? '';
    if ((country !== 'US' && country !== 'CA') || featureClass !== 'P') {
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
    const kind: GeoPlaceKind = featureCode === 'PPLX' ? 'neighborhood' : 'city';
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

    const key = stateOrProv
      ? `${baseSlug}-${stateOrProv.toLowerCase()}`
      : baseSlug;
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
    const labelLower = asciiFold(label).toLowerCase();
    const rawLower = asciiFold(rawName).toLowerCase();
    const isIndexedCity =
      (kind === 'city' || kind === 'neighborhood') &&
      Boolean(
        regionCities &&
        (regionCities.has(labelLower) || regionCities.has(rawLower)),
      );

    candidates.push({
      kind,
      key,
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

  // 6. Align zip3ToRegion so all ZIPs sharing a 3-digit prefix live in the same region
  const zip3Votes = new Map<
    string,
    Map<RegionId, {count: number; minDist: number}>
  >();
  for (const c of candidates) {
    if (c.kind !== 'zip' || c.key.length < 3) {
      continue;
    }
    const zip3 = c.key.slice(0, 3);
    let regMap = zip3Votes.get(zip3);
    if (!regMap) {
      regMap = new Map();
      zip3Votes.set(zip3, regMap);
    }
    const prev = regMap.get(c.region);
    if (prev) {
      prev.count += 1;
      if (c.minDistKm < prev.minDist) {
        prev.minDist = c.minDistKm;
      }
    } else {
      regMap.set(c.region, {count: 1, minDist: c.minDistKm});
    }
  }

  const alignedZip3 = new Map<string, RegionId>();
  for (const [zip3, regMap] of zip3Votes) {
    const entries = [...regMap.entries()];
    entries.sort(([ra, va], [rb, vb]) => {
      if (vb.count !== va.count) {
        return vb.count - va.count;
      }
      const aMetro = METRO_REGIONS.has(ra) ? 1 : 0;
      const bMetro = METRO_REGIONS.has(rb) ? 1 : 0;
      if (bMetro !== aMetro) {
        return bMetro - aMetro;
      }
      if (va.minDist !== vb.minDist) {
        return va.minDist - vb.minDist;
      }
      return compareLex(ra, rb);
    });
    if (entries[0]) {
      alignedZip3.set(zip3, entries[0][0]);
    }
  }

  const nationalStops = stopCtx.stops.filter((s) => s.region === 'national');
  const alignedCandidates: CandidatePlace[] = [];
  for (const c of candidates) {
    if (c.kind === 'zip') {
      const winner = alignedZip3.get(c.key.slice(0, 3));
      if (winner) {
        c.region = winner;
      }
      if (c.region === 'national') {
        const coveredNat = nationalStops.some(
          (s) =>
            haversineKm(c.lat, c.lon, s.lat, s.lon) <=
            MAX_NATIONAL_STOP_DIST_KM,
        );
        if (!coveredNat) {
          continue;
        }
      } else {
        const bbox = stopCtx.bboxes[c.region];
        if (
          bbox &&
          !pointInPaddedBbox(c.lat, c.lon, bbox, METRO_BBOX_PAD_DEG)
        ) {
          continue;
        }
      }
    }
    alignedCandidates.push(c);
  }

  // 7. Deduplicate within (region, kind, key), keeping highest priority
  const dedupedByKey = new Map<string, CandidatePlace>();
  for (const c of alignedCandidates) {
    const mapKey = `${c.region}\t${c.kind}\t${c.key}`;
    const prev = dedupedByKey.get(mapKey);
    if (!prev || candidatePriorityScore(c) > candidatePriorityScore(prev)) {
      dedupedByKey.set(mapKey, c);
    }
  }

  // 8. Group by region, cap to stay <= 150 KB per compiled geo/<region>.places.json, and sort
  const byRegion = new Map<RegionId, CandidatePlace[]>();
  for (const c of dedupedByKey.values()) {
    const list = byRegion.get(c.region);
    if (list) {
      list.push(c);
    } else {
      byRegion.set(c.region, [c]);
    }
  }

  const finalRows: CandidatePlace[] = [];
  const regionStats: Array<{region: string; count: number; bytes: number}> = [];
  const sortedRegions = [...byRegion.keys()].sort(compareLex);

  for (const region of sortedRegions) {
    const rawList = byRegion.get(region) ?? [];
    const kept = capRegionPlacesByJsonBudget(region, rawList);
    finalRows.push(...kept);
    const sortedKept = [...kept].sort(
      (a, b) =>
        compareLex(a.kind, b.kind) ||
        compareLex(a.key, b.key) ||
        compareLex(a.label, b.label),
    );
    const payload: GeoRegionPlacesFile = {
      generatedAt: '2026-12-09T00:00:00.000Z',
      specVersion: SPEC_VERSION,
      region,
      places: sortedKept.map(toGeoPlaceEntry),
    };
    const jsonBytes = Buffer.byteLength(JSON.stringify(payload), 'utf-8');
    regionStats.push({region, count: kept.length, bytes: jsonBytes});
  }

  finalRows.sort(
    (a, b) =>
      compareLex(a.region, b.region) ||
      compareLex(a.kind, b.kind) ||
      compareLex(a.key, b.key) ||
      compareLex(a.label, b.label),
  );

  const lines: string[] = ['kind\tkey\tlabel\tregion\tlat\tlon\taliases'];
  for (const r of finalRows) {
    const aliasesCol = r.aliases ? r.aliases.map(cleanTsvField).join('|') : '';
    lines.push(
      [
        r.kind,
        cleanTsvField(r.key),
        cleanTsvField(r.label),
        r.region,
        String(r.lat),
        String(r.lon),
        aliasesCol,
      ].join('\t'),
    );
  }

  const outDir = join(REPO_ROOT, 'config', 'geo');
  mkdirSync(outDir, {recursive: true});
  const tsvPath = join(outDir, 'places.tsv');
  writeFileSync(tsvPath, `${lines.join('\n')}\n`, 'utf-8');

  for (const st of regionStats) {
    console.log(
      `[build-geo-gazetteer] ${st.region}: ${st.count} places (~${(st.bytes / 1024).toFixed(1)} KB JSON)`,
    );
  }
  console.log(
    `[build-geo-gazetteer] Wrote ${finalRows.length} total places across ${regionStats.length} regions -> ${tsvPath}`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  const refresh = process.argv.includes('--refresh');
  buildGeoGazetteer(refresh).catch((err) => {
    console.error('[build-geo-gazetteer] Failed:', err);
    process.exit(1);
  });
}
