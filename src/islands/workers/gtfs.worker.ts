import {
  GtfsFeed,
  type OdSummarizeResult,
  type RepresentativeDatesMap,
} from '../../core/gtfs-parser.js';
import {roundTo} from '../../core/headway.js';
import {TIER_ORDER, pickWorseDay} from '../../core/tiers.js';
import type {
  DistanceTier,
  ModeCode,
  StationDestinationRow,
  StationHubSnapshot,
  TierWinner,
} from '../../core/types.js';

/** Summarized GTFS station entry returned by the browser Web Worker. */
export interface WorkerStationOption {
  id: string;
  name: string;
  lat: number;
  lon: number;
  weekdayDeps: number;
  weekendDeps: number;
}

/** Worker response payload emitted after parsing an uploaded GTFS .zip archive. */
export interface WorkerFeedLoadedPayload {
  id: number;
  type: 'LOADED';
  feedName: string;
  routeCount: number;
  tripCount: number;
  railOnly: boolean;
  dates: {weekday: string; saturday: string; sunday: string};
  stations: WorkerStationOption[];
}

/** Worker response payload carrying a single evaluated origin-destination pair. */
export interface WorkerOdResultPayload {
  id: number;
  type: 'OD_RESULT';
  result: OdSummarizeResult;
}

/** Worker response payload carrying a synthesized station hub snapshot. */
export interface WorkerStationHubPayload {
  id: number;
  type: 'STATION_HUB';
  station: StationHubSnapshot;
}

/** Worker response payload emitted when parsing or evaluation fails. */
export interface WorkerErrorPayload {
  id: number;
  type: 'ERROR';
  message: string;
}

/** Union of all structured messages posted from the GTFS Web Worker. */
export type WorkerResponse =
  | WorkerFeedLoadedPayload
  | WorkerOdResultPayload
  | WorkerStationHubPayload
  | WorkerErrorPayload;

/** Union of all command messages accepted by the GTFS Web Worker. */
export type WorkerRequest =
  | {
      id: number;
      type: 'LOAD_ZIP';
      name: string;
      buffer: ArrayBuffer;
      railOnly: boolean;
    }
  | {
      id: number;
      type: 'EVAL_OD';
      originId: string;
      destId: string;
      allowTransfers: boolean;
    }
  | {
      id: number;
      type: 'EVAL_STATION_HUB';
      originId: string;
      allowTransfers: boolean;
      maxDestinations?: number;
    };

let activeFeed: GtfsFeed | null = null;
let activeRepDates: RepresentativeDatesMap | null = null;

function routeTypeToMode(routeType: string): ModeCode {
  const t = routeType.trim();
  if (t === '101' || t === '102') {
    return 'HSR';
  }
  if (t === '1') {
    return 'METRO';
  }
  if (t === '0' || t === '5' || t === '12') {
    return 'LRT';
  }
  if (t === '4') {
    return 'FERRY';
  }
  if (t === '2' || (t.length === 3 && t.startsWith('1'))) {
    return 'RAIL';
  }
  return 'BUS';
}

function slugifyId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'station'
  );
}

function respond(msg: WorkerResponse): void {
  globalThis.postMessage(msg);
}

globalThis.addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.type === 'LOAD_ZIP') {
      const bytes = new Uint8Array(req.buffer);
      const label = req.name.replace(/\.zip$/i, '') || 'Custom GTFS';
      const feed = new GtfsFeed(label, bytes, {railOnly: req.railOnly});
      const targetIso = new Date().toISOString().slice(0, 10);
      const repDates = feed.pickRepresentativeDates(targetIso);

      activeFeed = feed;
      activeRepDates = repDates;

      const wdCount = new Map<string, number>();
      const weCount = new Map<string, number>();

      for (const [tid, t] of feed.trips.entries()) {
        const isWd = repDates.weekday.services.has(t.serviceId);
        const isSat = repDates.saturday.services.has(t.serviceId);
        const isSun = repDates.sunday.services.has(t.serviceId);
        if (!isWd && !isSat && !isSun) {
          continue;
        }
        const stops = feed.tripStops.get(tid);
        if (!stops) {
          continue;
        }
        const seen = new Set<string>();
        for (const st of stops) {
          if (seen.has(st.canonId)) {
            continue;
          }
          seen.add(st.canonId);
          if (isWd) {
            wdCount.set(st.canonId, (wdCount.get(st.canonId) ?? 0) + 1);
          }
          if (isSat || isSun) {
            weCount.set(st.canonId, (weCount.get(st.canonId) ?? 0) + 1);
          }
        }
      }

      const allStations: WorkerStationOption[] = [];
      for (const [id, meta] of feed.canonicalMeta.entries()) {
        const wd = wdCount.get(id) ?? 0;
        const we = weCount.get(id) ?? 0;
        if (wd === 0 && we === 0 && wdCount.size > 0) {
          continue;
        }
        allStations.push({
          id,
          name: meta.name,
          lat: meta.lat,
          lon: meta.lon,
          weekdayDeps: wd,
          weekendDeps: we,
        });
      }

      allStations.sort(
        (a, b) =>
          b.weekdayDeps + b.weekendDeps - (a.weekdayDeps + a.weekendDeps) ||
          a.name.localeCompare(b.name),
      );

      respond({
        id: req.id,
        type: 'LOADED',
        feedName: feed.feedInfo.feed_publisher_name || label,
        routeCount: feed.routes.size,
        tripCount: feed.trips.size,
        railOnly: req.railOnly,
        dates: {
          weekday: repDates.weekday.date,
          saturday: repDates.saturday.date,
          sunday: repDates.sunday.date,
        },
        stations: allStations.slice(0, 600),
      });
      return;
    }

    if (!activeFeed || !activeRepDates) {
      respond({id: req.id, type: 'ERROR', message: 'No GTFS feed loaded yet.'});
      return;
    }

    if (req.type === 'EVAL_OD') {
      const result = activeFeed.summarizeOd(
        req.originId,
        req.destId,
        activeRepDates,
        {
          allowTransfers: req.allowTransfers,
        },
      );
      respond({id: req.id, type: 'OD_RESULT', result});
      return;
    }

    if (req.type === 'EVAL_STATION_HUB') {
      const originMeta = activeFeed.canonicalMeta.get(req.originId);
      if (!originMeta) {
        respond({
          id: req.id,
          type: 'ERROR',
          message: `Unknown origin stop ${req.originId}`,
        });
        return;
      }

      const maxDest = req.maxDestinations ?? 12;
      const reachCounts = new Map<
        string,
        {count: number; routeIds: Set<string>}
      >();
      const allSvcs = new Set<string>([
        ...activeRepDates.weekday.services,
        ...activeRepDates.saturday.services,
        ...activeRepDates.sunday.services,
      ]);

      for (const [tid, t] of activeFeed.trips.entries()) {
        if (!allSvcs.has(t.serviceId)) {
          continue;
        }
        const stops = activeFeed.tripStops.get(tid);
        if (!stops) {
          continue;
        }
        const oIdx = stops.findIndex((s) => s.canonId === req.originId);
        if (oIdx === -1) {
          continue;
        }
        const seen = new Set<string>();
        for (let i = oIdx + 1; i < stops.length; i++) {
          const cid = stops[i].canonId;
          if (cid === req.originId || seen.has(cid)) {
            continue;
          }
          seen.add(cid);
          let entry = reachCounts.get(cid);
          if (!entry) {
            entry = {count: 0, routeIds: new Set()};
            reachCounts.set(cid, entry);
          }
          entry.count++;
          entry.routeIds.add(t.routeId);
        }
      }

      const candidateIds = Array.from(reachCounts.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, maxDest)
        .map(([cid]) => cid);

      const destinations: StationDestinationRow[] = [];
      const serviceModes = new Set<ModeCode>();

      for (const destId of candidateIds) {
        const res = activeFeed.summarizeOd(
          req.originId,
          destId,
          activeRepDates,
          {
            allowTransfers: req.allowTransfers,
          },
        );
        const worseWe = pickWorseDay(
          res.saturday.withTransfers,
          res.sunday.withTransfers,
        );
        const routeSet = reachCounts.get(destId)?.routeIds;
        let primaryMode: ModeCode = 'BUS';
        const routeLabels: string[] = [];
        if (routeSet) {
          for (const rid of routeSet) {
            const rm = activeFeed.routes.get(rid);
            if (!rm) {
              continue;
            }
            primaryMode = routeTypeToMode(rm.routeType);
            const lbl = rm.shortName || rm.longName;
            if (lbl && routeLabels.length < 3 && !routeLabels.includes(lbl)) {
              routeLabels.push(lbl);
            }
          }
        }
        serviceModes.add(primaryMode);

        destinations.push({
          destSlug: slugifyId(res.destination),
          destName: res.destination,
          distanceKm: roundTo(res.distanceKm, 1),
          tier: res.tier,
          durMin:
            res.weekday.withTransfers.minDurMin ??
            res.sunday.withTransfers.minDurMin,
          operator: activeFeed.name,
          operatorSlug: slugifyId(activeFeed.name),
          mode: primaryMode,
          routeLabel: routeLabels.join(' · ') || activeFeed.name,
          wdGrade: res.summary.weekdayGrade,
          wdHEff: res.summary.weekdayHEff,
          weGrade: res.summary.weekendGrade,
          weHEff: res.summary.weekendHEff,
          wdCount: res.weekday.withTransfers.countRaw,
          weCount: worseWe.countRaw,
          isPartWeek:
            res.summary.weekdayGrade === '—' ||
            res.summary.weekendGrade === '—',
        });
      }

      const bestByTier: Record<DistanceTier, TierWinner | null> = {
        Urban: null,
        Regional: null,
        'Inter-City': null,
        'Long-Distance': null,
      };
      for (const tier of TIER_ORDER) {
        const operating = destinations.filter(
          (d) => d.tier === tier && d.wdGrade !== '—',
        );
        if (operating.length === 0) {
          continue;
        }
        operating.sort(
          (a, b) =>
            (a.wdHEff ?? Number.POSITIVE_INFINITY) -
            (b.wdHEff ?? Number.POSITIVE_INFINITY),
        );
        const top = operating[0];
        bestByTier[tier] = {
          route: top.routeLabel ?? top.operator,
          destination: top.destName,
          mode: top.mode,
          wdGrade: top.wdGrade,
          wdHEff: top.wdHEff,
          weGrade: top.weGrade,
          weHEff: top.weHEff,
        };
      }

      const primaryMode = Array.from(serviceModes)[0] ?? 'RAIL';
      const hub: StationHubSnapshot = {
        slug: slugifyId(originMeta.name),
        name: originMeta.name,
        shortName: originMeta.name.toUpperCase(),
        location: `${activeFeed.feedInfo.feed_publisher_name || activeFeed.name} · Uploaded GTFS`,
        services: [
          {
            slug: slugifyId(activeFeed.name),
            name: activeFeed.name,
            mode: primaryMode,
          },
        ],
        sampleDates: {[activeFeed.name]: activeRepDates.weekday.date},
        bestByTier,
        destinations,
      };

      respond({id: req.id, type: 'STATION_HUB', station: hub});
    }
  } catch (err) {
    respond({
      id: req.id,
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
    });
  }
});
