import type {SPEC_VERSION} from './constants.js';
import type {DisplayGrade, ModeCode} from './generated/core-types.js';
import type {RegionId} from './types.js';

/** Geographic bounding box in WGS84 decimal degrees. */
export interface GeoBbox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/** Per-region spatial metadata and shard paths inside {@link GeoIndex}. */
export interface GeoRegionMeta {
  bbox: GeoBbox;
  stopCount: number;
  stopsFile: string;
  placesFile: string;
}

/** Lightweight spatial routing index (`v1/geo/index.json`) mapping regions and postal prefixes. */
export interface GeoIndex {
  specVersion: typeof SPEC_VERSION;
  generatedAt: string;
  regions: Partial<Record<RegionId, GeoRegionMeta>>;
  zip3ToRegion: Record<string, RegionId>;
  fsa1ToRegions: Record<string, RegionId[]>;
  postalPrefixToRegions?: Record<string, RegionId[]>;
}

/** Precompiled station record with coordinates and WaitGrade summary (`v1/geo/<region>.stops.json`). */
export interface GeoStopEntry {
  id?: string;
  slug: string;
  code: string;
  name: string;
  city: string;
  location: string;
  region: RegionId;
  lat: number;
  lon: number;
  modes: ModeCode[];
  services: string[];
  feeds: string[];
  wdGrade?: DisplayGrade;
  wd247?: boolean;
  weGrade?: DisplayGrade;
  we247?: boolean;
  wdHEff?: number | null;
  weHEff?: number | null;
  weekdayTrips: number;
}

/** Regional spatial stop file (`v1/geo/<region>.stops.json`) backing `/api/v1/near`. */
export interface GeoRegionStopsFile {
  specVersion: typeof SPEC_VERSION;
  generatedAt: string;
  region: RegionId;
  stops: GeoStopEntry[];
}

/** Gazetteer entry category for place-to-coordinate resolution on `/near`. */
export type GeoPlaceKind =
  'zip' | 'fsa' | 'postal' | 'neighborhood' | 'city' | 'landmark';

/** Precompiled place centroid entry (`v1/geo/<region>.places.json`) for browser postal/neighborhood lookup. */
export interface GeoPlaceEntry {
  kind: GeoPlaceKind;
  key: string;
  label: string;
  region: RegionId;
  lat: number;
  lon: number;
  aliases?: string[];
  population?: number;
}

/** Regional gazetteer bundle (`v1/geo/<region>.places.json`) for client-side place resolution. */
export interface GeoRegionPlacesFile {
  specVersion: typeof SPEC_VERSION;
  generatedAt: string;
  region: RegionId;
  places: GeoPlaceEntry[];
}

/** Normalized quantized query coordinates and snapped search radius returned by `/api/v1/near`. */
export interface NearQuery {
  lat: number;
  lon: number;
  radiusM: number;
}

/** Nearby transit stop record paired with straight-line distance in meters. */
export interface NearStopResult extends GeoStopEntry {
  distanceM: number;
}

/** Response envelope returned by `GET /api/v1/near`. */
export interface NearApiResponse {
  specVersion: typeof SPEC_VERSION;
  generatedAt: string;
  query: NearQuery;
  covered: boolean;
  distanceKind: 'straight-line';
  barrierCaveat: string;
  stops: NearStopResult[];
  outsideRadiusNearest: NearStopResult[];
}
