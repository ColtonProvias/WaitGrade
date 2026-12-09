import {computeHEff, mod1440, roundTo} from './headway.js';
import {buildOdSummary} from './pareto.js';
import {pickWorseDay, tierForDistance} from './tiers.js';
import type {
  DistanceTier,
  ModeCode,
  OdDayEvaluation,
  StationDestinationRow,
  StationHubSnapshot,
} from './types.js';

/** Serializable calculator state stored inside the `#cfg=` URL hash. */
export interface CustomCalcHashState {
  origin: string;
  dest: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  wdDeps: number[];
  weDeps: number[];
}

/**
 * Parse comma/newline/whitespace-separated HH:MM or HH:MM:SS times (including >= 24:00 GTFS times)
 * into deduplicated sorted minutes in [0, 1440).
 */
export function parseDepartureTimesInput(raw: string): number[] {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const unique = new Set<number>();
  for (const tok of tokens) {
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(tok);
    if (!match) {
      continue;
    }
    const h = Number.parseInt(match[1], 10);
    const m = Number.parseInt(match[2], 10);
    const s = match[3] ? Number.parseInt(match[3], 10) : 0;
    if (h < 0 || h > 36 || m < 0 || m >= 60 || s < 0 || s >= 60) {
      continue;
    }
    let total = roundTo(mod1440(h * 60 + m + s / 60), 2);
    if (total >= 1440) {
      total = 0;
    }
    unique.add(total);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

/**
 * Format sorted minutes mod 1440 as clean HH:MM comma-separated text.
 */
export function formatDeparturesCompact(deps: readonly number[]): string {
  return deps
    .map((d) => {
      const mi = ((Math.round(d) % 1440) + 1440) % 1440;
      const hh = String(Math.floor(mi / 60)).padStart(2, '0');
      const mm = String(mi % 60).padStart(2, '0');
      return `${hh}:${mm}`;
    })
    .join(', ');
}

/**
 * Evaluate a raw departure array as an OdDayEvaluation for synthetic/what-if calculations.
 */
export function evaluateSyntheticDay(
  deps: readonly number[],
  tFastMin: number,
  tier: DistanceTier,
): OdDayEvaluation {
  const m = computeHEff(deps, tFastMin, tier);
  const dur = m.countRaw > 0 ? roundTo(tFastMin, 1) : null;
  return {
    ...m,
    minDurMin: dur,
    medianDurMin: dur,
    directKept: m.countRaw,
    transferKept: 0,
    overtakenDropped: 0,
    durCapDropped: 0,
  };
}

/**
 * Find the largest active (non-excised) gap between consecutive departures and insert one train at its midpoint.
 * Preserves the excised overnight window M so adding a single off-peak train meaningfully reduces H_eff.
 */
export function insertTrainInLargestActiveGap(
  deps: readonly number[],
  tFastMin: number,
  tier: DistanceTier,
): {nextDeps: number[]; addedMin: number | null; gapBeforeMin: number} {
  const unique = Array.from(
    new Set(
      deps.map((d) => {
        const val = roundTo(mod1440(d), 2);
        return val >= 1440 ? 0 : val;
      }),
    ),
  ).sort((a, b) => a - b);

  if (unique.length === 0) {
    // Seed a single midday train if empty
    return {nextDeps: [720], addedMin: 720, gapBeforeMin: 1440};
  }

  if (unique.length === 1) {
    const opposite = roundTo(mod1440(unique[0] + 720), 0) % 1440;
    const nextDeps = Array.from(new Set([...unique, opposite])).sort(
      (a, b) => a - b,
    );
    return {nextDeps, addedMin: opposite, gapBeforeMin: 1440};
  }

  const metrics = computeHEff(unique, tFastMin, tier);
  const ex = metrics.excisedWindow;

  // Map every departure onto active coordinates or identify active gaps directly
  const candidates: Array<{start: number; gap: number}> = [];
  for (let i = 0; i < unique.length; i++) {
    const start = unique[i];
    const end = i + 1 < unique.length ? unique[i + 1] : unique[0] + 1440;
    const gap = end - start;

    let overlapsExcised = false;
    if (ex && metrics.mMin > 1) {
      const midMod = mod1440(start + gap / 2);
      const exU = mod1440(midMod - ex[0]);
      if (exU > 0.5 && exU < metrics.mMin - 0.5 && gap > metrics.mMin * 0.65) {
        overlapsExcised = true;
      }
    }

    if (!overlapsExcised) {
      candidates.push({start, gap});
    }
  }

  // Fallback to all gaps if every gap overlapped excised (e.g., 2 trains far apart)
  const pool =
    candidates.length > 0
      ? candidates
      : unique.map((start, i) => ({
          start,
          gap:
            (i + 1 < unique.length ? unique[i + 1] : unique[0] + 1440) - start,
        }));

  let best = pool[0];
  for (const item of pool) {
    if (item.gap > best.gap) {
      best = item;
    }
  }

  const addedMin = Math.round(mod1440(best.start + best.gap / 2)) % 1440;
  const set = new Set(unique);
  set.add(addedMin);
  return {
    nextDeps: Array.from(set).sort((a, b) => a - b),
    addedMin,
    gapBeforeMin: roundTo(best.gap, 1),
  };
}

/**
 * Append departures for one additional hour after the transit-day last departure (03:30-anchored).
 */
export function extendServiceByOneHour(
  deps: readonly number[],
  explicitStepMin?: number,
): number[] {
  const unique = Array.from(
    new Set(
      deps.map((d) => {
        const val = roundTo(mod1440(d), 2);
        return val >= 1440 ? 0 : val;
      }),
    ),
  ).sort((a, b) => a - b);

  if (unique.length === 0) {
    return [420, 450, 480];
  }

  // Order by 03:30 transit day so 01:00 counts as tail of evening service
  const anchored = unique
    .map((m) => (m < 210 ? m + 1440 : m))
    .sort((a, b) => a - b);

  let step = explicitStepMin;
  if (!step || step <= 0) {
    const gaps: number[] = [];
    for (let i = 0; i < anchored.length - 1; i++) {
      const g = anchored[i + 1] - anchored[i];
      if (g >= 3 && g <= 180) {
        gaps.push(g);
      }
    }
    if (gaps.length > 0) {
      gaps.sort((a, b) => a - b);
      step = gaps[Math.floor(gaps.length / 2)];
    } else {
      step = 30;
    }
  }
  const clampedStep = Math.max(10, Math.min(60, Math.round(step)));
  const lastTrain = anchored[anchored.length - 1];
  const endTarget = lastTrain + 60;

  const out = new Set(unique);
  for (
    let t = lastTrain + clampedStep;
    t <= endTarget + 0.01;
    t += clampedStep
  ) {
    out.add(Math.round(mod1440(t)) % 1440);
  }
  return Array.from(out).sort((a, b) => a - b);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) {
    b64 += '=';
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Encodes custom calculator state into a compact `#cfg=` URL hash fragment. */
export function encodeCalculatorHash(state: CustomCalcHashState): string {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json);
  return `#cfg=${bytesToBase64Url(bytes)}`;
}

/** Decodes and validates custom calculator state from a `#cfg=` URL hash fragment. */
export function decodeCalculatorHash(hash: string): CustomCalcHashState | null {
  try {
    const clean = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!clean.startsWith('cfg=')) {
      return null;
    }
    const encoded = clean.slice(4);
    if (!encoded) {
      return null;
    }
    const bytes = base64UrlToBytes(encoded);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Partial<CustomCalcHashState>;
    if (
      typeof parsed.origin !== 'string' ||
      typeof parsed.dest !== 'string' ||
      typeof parsed.distanceKm !== 'number' ||
      typeof parsed.tFastMin !== 'number' ||
      !Array.isArray(parsed.wdDeps) ||
      !Array.isArray(parsed.weDeps)
    ) {
      return null;
    }
    return {
      origin: parsed.origin,
      dest: parsed.dest,
      distanceKm: parsed.distanceKm,
      tFastMin: parsed.tFastMin,
      mode: parsed.mode ?? 'RAIL',
      operator: parsed.operator ?? 'Custom Line',
      wdDeps: parsed.wdDeps.filter(
        (n) => typeof n === 'number' && Number.isFinite(n),
      ),
      weDeps: parsed.weDeps.filter(
        (n) => typeof n === 'number' && Number.isFinite(n),
      ),
    };
  } catch {
    return null;
  }
}

/** Synthesizes a single-corridor StationHubSnapshot for Print Studio previewing. */
export function buildCustomStationSnapshot(params: {
  originName: string;
  destName: string;
  distanceKm: number;
  tFastMin: number;
  mode: ModeCode;
  operator: string;
  wdDeps: readonly number[];
  weDeps: readonly number[];
  satDeps?: readonly number[];
  sunDeps?: readonly number[];
}): StationHubSnapshot {
  const tier = tierForDistance(params.distanceKm);
  const wdEval = evaluateSyntheticDay(params.wdDeps, params.tFastMin, tier);
  const satEval = evaluateSyntheticDay(
    params.satDeps ?? params.weDeps,
    params.tFastMin,
    tier,
  );
  const sunEval = evaluateSyntheticDay(
    params.sunDeps ?? params.weDeps,
    params.tFastMin,
    tier,
  );
  const summary = buildOdSummary(
    wdEval,
    satEval,
    sunEval,
    wdEval,
    satEval,
    sunEval,
  );
  const worseWe = pickWorseDay(satEval, sunEval);

  const row: StationDestinationRow = {
    destSlug: 'custom-destination',
    destName: params.destName.trim() || 'Destination',
    distanceKm: roundTo(params.distanceKm, 1),
    tier,
    durMin: Math.round(params.tFastMin),
    operator: params.operator.trim() || 'Custom Line',
    operatorSlug: 'custom',
    mode: params.mode,
    routeLabel: `${params.operator.trim() || 'Custom Line'} (${params.originName} → ${params.destName})`,
    note: `${wdEval.countRaw} WD · ${worseWe.countRaw} WE departures`,
    wdGrade: summary.weekdayGrade,
    wdHEff: summary.weekdayHEff,
    weGrade: summary.weekendGrade,
    weHEff: summary.weekendHEff,
    wdCount: wdEval.countRaw,
    weCount: worseWe.countRaw,
    isPartWeek: summary.weekdayGrade === '—' || summary.weekendGrade === '—',
  };

  const winner = {
    route: row.routeLabel ?? row.operator,
    destination: row.destName,
    mode: params.mode,
    wdGrade: row.wdGrade,
    wdHEff: row.wdHEff,
    weGrade: row.weGrade,
    weHEff: row.weHEff,
  };

  return {
    slug: 'custom-station',
    name: params.originName.trim() || 'Custom Station',
    shortName: (params.originName.trim() || 'CUSTOM STATION').toUpperCase(),
    location: `Custom Corridor · ${tier} Tier (${row.distanceKm} km)`,
    services: [{slug: 'custom', name: row.operator, mode: params.mode}],
    sampleDates: {[row.operator]: new Date().toISOString().slice(0, 10)},
    bestByTier: {
      Urban: tier === 'Urban' ? winner : null,
      Regional: tier === 'Regional' ? winner : null,
      'Inter-City': tier === 'Inter-City' ? winner : null,
      'Long-Distance': tier === 'Long-Distance' ? winner : null,
    },
    destinations: [row],
  };
}
