import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  LineStripSnapshot,
  SiteIndex,
  StationHubSnapshot,
  StudioBundle,
  TripSnapshot,
} from "../core/types.js";

function dataRoot(): string {
  return join(process.cwd(), "public", "data", "v1");
}

function readJsonOrNull<T>(relPath: string): T | null {
  const full = join(dataRoot(), relPath);
  if (!existsSync(full)) return null;
  return JSON.parse(readFileSync(full, "utf-8")) as T;
}

export function getSiteIndex(): SiteIndex {
  const idx = readJsonOrNull<SiteIndex>("index.json");
  if (!idx) {
    throw new Error("Missing public/data/v1/index.json — run `npm run compile:gtfs` first.");
  }
  return idx;
}

export function getAllStationSlugs(): string[] {
  const dir = join(dataRoot(), "stations");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .sort();
}

export function getStationSnapshot(slug: string): StationHubSnapshot | null {
  return readJsonOrNull<StationHubSnapshot>(`stations/${slug}.json`);
}

export function getAllTripPairs(): Array<{ originSlug: string; destSlug: string }> {
  const dir = join(dataRoot(), "trips");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const stem = f.slice(0, -5);
      const sep = stem.indexOf("__");
      return {
        originSlug: sep === -1 ? stem : stem.slice(0, sep),
        destSlug: sep === -1 ? "" : stem.slice(sep + 2),
      };
    })
    .filter((p) => p.destSlug.length > 0);
}

export function getTripSnapshot(originSlug: string, destSlug: string): TripSnapshot | null {
  return readJsonOrNull<TripSnapshot>(`trips/${originSlug}__${destSlug}.json`);
}

export function getAllLineParams(): Array<{ agency: string; lineId: string }> {
  const dir = join(dataRoot(), "lines");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const stem = f.slice(0, -5);
      const sep = stem.indexOf("__");
      return {
        agency: sep === -1 ? stem : stem.slice(0, sep),
        lineId: sep === -1 ? "" : stem.slice(sep + 2),
      };
    })
    .filter((l) => l.lineId.length > 0);
}

export function getLineSnapshot(agency: string, lineId: string): LineStripSnapshot | null {
  return readJsonOrNull<LineStripSnapshot>(`lines/${agency}__${lineId}.json`);
}

export function getStudioBundle(): StudioBundle {
  const bundle = readJsonOrNull<StudioBundle>("studio.json");
  if (!bundle) {
    throw new Error("Missing public/data/v1/studio.json — run `npm run compile:gtfs` first.");
  }
  return bundle;
}

