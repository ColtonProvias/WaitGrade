import {existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import type {
  SiteIndex,
  StationHubSnapshot,
  TripSnapshot,
} from '../src/core/types.js';
import {
  createLocalWasmContext,
  type LocalWasmContext,
} from '../src/data/local-wasm.js';

/** Loaded featured trip and station snapshots for one changelog diff side. */
export interface LoadedChangelogSnapshots {
  trips: Map<string, TripSnapshot>;
  stations: Map<string, StationHubSnapshot>;
}

/** Optional loader dependency overrides for unit tests. */
export interface LoadChangelogSnapshotOptions {
  createWasmContext?: (dir: string) => Promise<LocalWasmContext>;
}

function hasScheduleShards(dir: string): boolean {
  const feedsDir = join(dir, 'feeds');
  if (!existsSync(feedsDir)) {
    return false;
  }
  return readdirSync(feedsDir).some((name) =>
    name.endsWith('.schedule.capnp.bin'),
  );
}

/**
 * Loads featured trip and station snapshots from `dir`. Uses legacy
 * `trips/*.json` / `stations/*.json` when present on disk; otherwise falls
 * back to lazy local WASM evaluation over `feeds/*.schedule.capnp.bin`.
 */
export async function loadChangelogSnapshots(
  dir: string,
  index: SiteIndex,
  readLegacyDir: <T>(dirPath: string) => Map<string, T>,
  opts: LoadChangelogSnapshotOptions = {},
): Promise<LoadedChangelogSnapshots> {
  const tripsDir = join(dir, 'trips');
  const stationsDir = join(dir, 'stations');
  const hasTripsDir = existsSync(tripsDir);
  const hasStationsDir = existsSync(stationsDir);

  let trips = hasTripsDir
    ? readLegacyDir<TripSnapshot>(tripsDir)
    : new Map<string, TripSnapshot>();
  let stations = hasStationsDir
    ? readLegacyDir<StationHubSnapshot>(stationsDir)
    : new Map<string, StationHubSnapshot>();

  const needWasmTrips = !hasTripsDir;
  const needWasmStations = !hasStationsDir;
  if ((needWasmTrips || needWasmStations) && hasScheduleShards(dir)) {
    const factory = opts.createWasmContext ?? createLocalWasmContext;
    const wasm = await factory(dir);
    if (needWasmTrips) {
      trips = new Map<string, TripSnapshot>();
      for (const ft of index.featuredTrips ?? []) {
        const snap = wasm.evaluateTrip(index, ft.originSlug, ft.destSlug);
        if (snap) {
          trips.set(`${ft.originSlug}__${ft.destSlug}`, snap);
        }
      }
    }
    if (needWasmStations) {
      stations = new Map<string, StationHubSnapshot>();
      for (const st of index.stations ?? []) {
        if (!st.isFeatured) {
          continue;
        }
        const hub = wasm.evaluateStationHub(index, st.slug);
        if (hub) {
          stations.set(hub.slug, hub);
        }
      }
    }
  }

  return {trips, stations};
}
