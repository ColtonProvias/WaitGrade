import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {
  ModeCode,
  RegionId,
  ServiceTierDefinition,
  StationServiceLine,
} from '../src/core/types.js';

/** Canonical stop consolidation rule merging directional or adjacent platforms. */
export interface StopMergeConfig {
  target: string;
  aliases: string[];
  name?: string;
}

/** Route classification rule mapping GTFS route IDs to a selectable fare/service tier. */
export interface RouteTierConfig extends ServiceTierDefinition {
  routeIds: string[];
  splitOnMultiAgency?: boolean;
}

/** Declarative GTFS agency feed definition loaded from `data/feeds/*.json`. */
export interface FeedDataConfig {
  id: string;
  file: string;
  url?: string;
  name: string;
  mode: ModeCode;
  region: RegionId;
  defaultCity: string;
  defaultLocode: string;
  codePrefix?: string;
  railOnly: boolean;
  excludeRouteTypes?: string[];
  mergeTransfers?: boolean;
  mergeDirectionalStops?: boolean;
  stopMerges?: StopMergeConfig[];
  autoIndexRail?: boolean;
  defaultAllowTransfers: boolean;
  locationHint?: string;
  routeTiers?: RouteTierConfig[];
  stopCities?: Record<string, string>;
  stopLocodes?: Record<string, string>;
}

/** Intermodal crosswalk or featured station entry in `data/regions/*.json`. */
export interface CrosswalkStationConfig {
  code: string;
  name: string;
  shortName?: string;
  city: string;
  subtitle?: string;
  region?: RegionId;
  aliases?: string[];
  isFeatured?: boolean;
  feedStops: Record<string, string | string[]>;
}

/** Featured trip pair definition linking two canonical station codes. */
export interface FeaturedTripConfig {
  origin: string;
  dest: string;
  comparisons?: Array<[string, string]>;
}

/** Regional hub and featured corridor definition loaded from `data/regions/*.json`. */
export interface RegionDataConfig {
  region: RegionId;
  crosswalks: CrosswalkStationConfig[];
  featuredTrips: Array<[string, string] | FeaturedTripConfig>;
}

/** Piecewise or explicit departure timetable definition in `data/curated/*.json`. */
export interface PiecewiseDepSpec {
  startHm?: [number, number];
  endHm?: [number, number];
  blocks?: Array<[number, number]>;
  explicitMin?: number[];
}

/** Curated destination row compiled into a curated station hub. */
export interface CuratedDestinationSpec {
  destCode?: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  operatorSlug: string;
  routeLabel: string;
  note?: string;
  isPartWeek?: boolean;
  wdDeps: PiecewiseDepSpec;
  wkDeps: PiecewiseDepSpec;
  dirWdDeps?: PiecewiseDepSpec;
}

/** Curated station referencing an evaluated curated multi-tier corridor. */
export interface CuratedStationTripRef {
  destCode: string;
  destName: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  operatorSlug: string;
  routeLabel: string;
  note?: string;
}

/** Declarative curated station hub entry (e.g. Tokaido Shinkansen hubs). */
export interface CuratedStationConfig {
  code: string;
  name: string;
  shortName?: string;
  city: string;
  subtitle?: string;
  region: RegionId;
  aliases?: string[];
  isFeatured: boolean;
  weekdayTrips: number;
  sampleDates: Record<string, string>;
  services: Array<{slug: string; name: string; mode: ModeCode}>;
  serviceLines?: StationServiceLine[];
  destinations: CuratedDestinationSpec[];
  tripRefs?: CuratedStationTripRef[];
}

/** Selectable service/fare tier inside a declarative curated trip corridor. */
export interface CuratedTripTierSpec {
  slug: string;
  name: string;
  tagline: string;
  durMin: number;
  wdDeps: PiecewiseDepSpec;
  wkDeps: PiecewiseDepSpec;
}

/** Declarative curated corridor entry with multi-tier timetables. */
export interface CuratedTripConfig {
  originCode: string;
  destCode: string;
  distanceKm: number;
  distanceSource: string;
  operators: string[];
  modes: ModeCode[];
  region: RegionId;
  dates: {weekday: string; saturday: string; sunday: string};
  source: string;
  tiers: CuratedTripTierSpec[];
  comparisons?: Array<[string, string]>;
}

/** Supplemental non-GTFS row merged onto an existing GTFS station snapshot. */
export interface CuratedSupplementalDestConfig {
  stationCode: string;
  destCode?: string;
  destSlug: string;
  destName: string;
  distanceKm: number;
  durMin: number;
  operator: string;
  operatorSlug: string;
  mode: ModeCode;
  routeLabel: string;
  note?: string;
  isPartWeek?: boolean;
  wdDeps: PiecewiseDepSpec;
  wkDeps: PiecewiseDepSpec;
}

/** Curated data bundle loaded from `data/curated/*.json`. */
export interface CuratedDataConfig {
  region: RegionId;
  stations?: CuratedStationConfig[];
  trips?: CuratedTripConfig[];
  supplementalDestinations?: CuratedSupplementalDestConfig[];
}

/** Combined validated configuration assembled from all modular files under `data/`. */
export interface LoadedDataConfig {
  targetDate: string;
  feeds: FeedDataConfig[];
  regions: RegionDataConfig[];
  curated: CuratedDataConfig[];
}

const VALID_MODES = new Set<string>([
  'HSR',
  'RAIL',
  'METRO',
  'LRT',
  'BRT',
  'BUS',
  'FERRY',
]);

const VALID_REGIONS = new Set<string>([
  'bay-area',
  'nyc',
  'chicago',
  'national',
  'japan',
]);

const CODE_PATTERN = /^[A-Z0-9]{5}-[A-Z0-9]{2,12}$/;

/** Canonical map of known US/Japan city labels to 5-character UN/LOCODE prefixes. */
export const CITY_LOCODE_MAP: Readonly<Record<string, string>> = {
  'San Francisco, CA': 'USSFO',
  'Oakland, CA': 'USOAK',
  'Berkeley, CA': 'USBKY',
  'San Jose, CA': 'USSJC',
  'Millbrae, CA': 'USMLB',
  'Daly City, CA': 'USDLC',
  'Colma, CA': 'USCLM',
  'South San Francisco, CA': 'USSSF',
  'San Bruno, CA': 'USSBR',
  'Burlingame, CA': 'USBRL',
  'San Mateo, CA': 'USSMT',
  'Belmont, CA': 'USBEL',
  'San Carlos, CA': 'USSCA',
  'Redwood City, CA': 'USRDW',
  'Menlo Park, CA': 'USMPK',
  'Palo Alto, CA': 'USPAO',
  'Mountain View, CA': 'USMTV',
  'Sunnyvale, CA': 'USSNV',
  'Santa Clara, CA': 'USSCL',
  'Morgan Hill, CA': 'USMHL',
  'San Martin, CA': 'USSMN',
  'Gilroy, CA': 'USGLR',
  'Richmond, CA': 'USRIC',
  'El Cerrito, CA': 'USELC',
  'Orinda, CA': 'USORI',
  'Lafayette, CA': 'USLFY',
  'Walnut Creek, CA': 'USWCK',
  'Pleasant Hill, CA': 'USPHC',
  'Concord, CA': 'USCCR',
  'Pittsburg, CA': 'USPTC',
  'Antioch, CA': 'USANT',
  'San Leandro, CA': 'USSNL',
  'Hayward, CA': 'USHWD',
  'Union City, CA': 'USUCT',
  'Fremont, CA': 'USFMT',
  'Castro Valley, CA': 'USCSV',
  'Dublin, CA': 'USDUB',
  'Milpitas, CA': 'USMLP',
  'Emeryville, CA': 'USEMY',
  'Campbell, CA': 'USCMB',
  'Larkspur, CA': 'USLRK',
  'San Rafael, CA': 'USSRF',
  'Novato, CA': 'USNOV',
  'Petaluma, CA': 'USPET',
  'Cotati, CA': 'USCOT',
  'Rohnert Park, CA': 'USROH',
  'Santa Rosa, CA': 'USSRS',
  'Windsor, CA': 'USWIN',
  'Brisbane, CA': 'USBRI',
  'Atherton, CA': 'USATH',
  'New York, NY': 'USNYC',
  'Hoboken, NJ': 'USHOB',
  'Jersey City, NJ': 'USJEC',
  'Harrison, NJ': 'USHAR',
  'Newark, NJ': 'USNWK',
  'New Haven, CT': 'USNHV',
  'Stamford, CT': 'USSTM',
  'Trenton, NJ': 'USTRE',
  'Chicago, IL': 'USCHI',
  'Evanston, IL': 'USEVN',
  'Skokie, IL': 'USSKO',
  'Oak Park, IL': 'USOKP',
  'Forest Park, IL': 'USFPK',
  'Rosemont, IL': 'USRSM',
  'Cicero, IL': 'USCIC',
  'Naperville, IL': 'USNPV',
  'Joliet, IL': 'USJOL',
  'Aurora, IL': 'USAUR',
  'Philadelphia, PA': 'USPHL',
  'Washington, DC': 'USWAS',
  'Boston, MA': 'USBOS',
  'Sacramento, CA': 'USSAC',
  'Los Angeles, CA': 'USLAX',
  'San Diego, CA': 'USSAN',
  'Milwaukee, WI': 'USMKE',
  'St. Louis, MO': 'USSTL',
  'Baltimore, MD': 'USBAL',
  'Seattle, WA': 'USSEA',
  'Portland, OR': 'USPDX',
  'Denver, CO': 'USDEN',
  'Tokyo, Japan': 'JPTYO',
  'Kyoto, Japan': 'JPKYO',
  'Osaka, Japan': 'JPOSA',
};

/** Converts a display city string (e.g. `"Oakland, CA"`) to a URL-safe slug (`"oakland-ca"`). */
export function slugifyCity(city: string): string {
  return (
    city
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'location'
  );
}

function readJsonDir<T>(dir: string): Array<{file: string; data: T}> {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => ({
      file,
      data: JSON.parse(readFileSync(join(dir, file), 'utf-8')) as T,
    }));
}

/**
 * Loads and validates all modular feeds, region crosswalks, and curated configs under `data/`.
 */
export function loadDataConfig(repoRoot: string): LoadedDataConfig {
  const dataRoot = join(repoRoot, 'data');
  const rootCfgPath = join(dataRoot, 'config.json');
  const targetDate = existsSync(rootCfgPath)
    ? ((
        JSON.parse(readFileSync(rootCfgPath, 'utf-8')) as {
          targetDate?: string;
        }
      ).targetDate ?? '2026-12-09')
    : '2026-12-09';

  const feedFiles = readJsonDir<FeedDataConfig>(join(dataRoot, 'feeds'));
  const regionFiles = readJsonDir<RegionDataConfig>(join(dataRoot, 'regions'));
  const curatedFiles = readJsonDir<CuratedDataConfig>(
    join(dataRoot, 'curated'),
  );

  const feedIds = new Set<string>();
  const feeds: FeedDataConfig[] = [];
  for (const {file, data} of feedFiles) {
    if (!data.id || !data.file || !data.name) {
      throw new Error(`Invalid feed config in data/feeds/${file}`);
    }
    if (!VALID_MODES.has(data.mode)) {
      throw new Error(`Invalid mode '${data.mode}' in data/feeds/${file}`);
    }
    if (!VALID_REGIONS.has(data.region)) {
      throw new Error(`Invalid region '${data.region}' in data/feeds/${file}`);
    }
    if (!data.defaultCity || !data.defaultLocode) {
      throw new Error(
        `Missing defaultCity/defaultLocode in data/feeds/${file}`,
      );
    }
    if (feedIds.has(data.id)) {
      throw new Error(`Duplicate feed id '${data.id}' in data/feeds/${file}`);
    }
    feedIds.add(data.id);
    feeds.push(data);
  }

  const usedCodes = new Set<string>();
  const registerCode = (code: string, source: string) => {
    const clean = code.trim().toUpperCase();
    if (!CODE_PATTERN.test(clean)) {
      throw new Error(
        `Invalid station code '${code}' in ${source} (expected <CCLOC>-<STN>)`,
      );
    }
    if (usedCodes.has(clean)) {
      throw new Error(`Duplicate station code '${clean}' in ${source}`);
    }
    usedCodes.add(clean);
  };

  const regions: RegionDataConfig[] = [];
  for (const {file, data} of regionFiles) {
    if (!VALID_REGIONS.has(data.region)) {
      throw new Error(
        `Invalid region '${data.region}' in data/regions/${file}`,
      );
    }
    for (const cw of data.crosswalks ?? []) {
      if (!cw.code || !cw.name || !cw.city) {
        throw new Error(`Invalid crosswalk entry in data/regions/${file}`);
      }
      registerCode(cw.code, `data/regions/${file}`);
    }
    regions.push(data);
  }

  const curated: CuratedDataConfig[] = [];
  for (const {file, data} of curatedFiles) {
    if (!VALID_REGIONS.has(data.region)) {
      throw new Error(
        `Invalid region '${data.region}' in data/curated/${file}`,
      );
    }
    for (const st of data.stations ?? []) {
      if (!st.code || !st.name || !st.city) {
        throw new Error(`Invalid curated station in data/curated/${file}`);
      }
      registerCode(st.code, `data/curated/${file}`);
    }
    curated.push(data);
  }

  return {targetDate, feeds, regions, curated};
}
