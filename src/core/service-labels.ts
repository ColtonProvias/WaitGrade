import {formatClockHhmm} from './headway.js';

/**
 * Computes `[first, last]` formatted `HH:MM` departures along a `03:30`-anchored transit
 * service day so post-midnight owl trips sort after evening departures rather than before morning.
 * Returns `null` when `departures` is empty.
 */
export function transitFirstLast(
  departures: readonly number[],
): [string, string] | null {
  if (!departures || departures.length === 0) {
    return null;
  }
  const ordered = [...departures].sort((a, b) => {
    const aa = (((a - 210) % 1440) + 1440) % 1440;
    const bb = (((b - 210) % 1440) + 1440) % 1440;
    return aa - bb;
  });
  return [
    formatClockHhmm(ordered[0]),
    formatClockHhmm(ordered[ordered.length - 1]),
  ];
}

/** Grammatically matched lowercase and capitalized nouns for a station or route's transit mode(s). */
export interface ModeNouns {
  /** Plural lowercase noun: `trains`, `buses`, `ferries`, or `departures`. */
  plural: string;
  /** Singular lowercase noun: `train`, `bus`, `ferry`, or `departure`. */
  singular: string;
  /** Uppercase bar pill label suffix: `TRAINS`, `BUSES`, `FERRIES`, or `DEPARTURES`. */
  pillUpper: string;
}

/**
 * Resolves mode-appropriate nouns (`trains` / `buses` / `ferries` / `departures`) from a
 * corridor or station's set of transit modes. Mixed modes (for example rail + BRT/ferry) use
 * the neutral fallback `departures`.
 */
export function modeNounsForModes(modes?: readonly string[] | null): ModeNouns {
  const uniq = new Set(
    (modes ?? []).map((m) => m.trim().toUpperCase()).filter(Boolean),
  );
  const isRailLike = (m: string) =>
    m === 'HSR' ||
    m === 'RAIL' ||
    m === 'METRO' ||
    m === 'LRT' ||
    m === 'LIGHT-RAIL' ||
    m === 'TRAM';
  const isBusLike = (m: string) => m === 'BRT' || m === 'BUS';

  if (uniq.size === 1) {
    const [only] = Array.from(uniq);
    if (isBusLike(only)) {
      return {plural: 'buses', singular: 'bus', pillUpper: 'BUSES'};
    }
    if (only === 'FERRY') {
      return {plural: 'ferries', singular: 'ferry', pillUpper: 'FERRIES'};
    }
    if (isRailLike(only)) {
      return {plural: 'trains', singular: 'train', pillUpper: 'TRAINS'};
    }
  }
  if (uniq.size > 1) {
    const all = Array.from(uniq);
    if (all.every(isRailLike)) {
      return {plural: 'trains', singular: 'train', pillUpper: 'TRAINS'};
    }
    if (all.every(isBusLike)) {
      return {plural: 'buses', singular: 'bus', pillUpper: 'BUSES'};
    }
    if (all.every((m) => m === 'FERRY')) {
      return {plural: 'ferries', singular: 'ferry', pillUpper: 'FERRIES'};
    }
    return {
      plural: 'departures',
      singular: 'departure',
      pillUpper: 'DEPARTURES',
    };
  }
  return {plural: 'departures', singular: 'departure', pillUpper: 'DEPARTURES'};
}
