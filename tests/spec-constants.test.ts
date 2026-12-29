import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {SPEC_VERSION} from '../src/core/constants.js';
import {
  BOARD_BUFFER_MIN,
  CROSS_AGENCY_PENALTY_MIN,
  DIRECT_DOMINANCE_SUPPRESSION,
  HEFF_TIE_TOLERANCE_MIN,
  HUB_PENALTY_VALUES_MIN,
  MAX_SLACK_MIN,
  MISSED_CONNECTION_RISK,
  PROGRESSIVE_HOP_FRICTION_MIN,
  RESERVED_INTERCITY_DEFAULTS,
  TIMED_TRANSFER_POLICY,
  TRANSFER_LIFT_BADGE,
  WALK_DISCOMFORT_MULTIPLIER,
} from '../src/core/spec-constants.js';

const ROOT = resolve(import.meta.dirname, '..');

describe('Spec v0.4 constants parity', () => {
  it('sets SPEC_VERSION to 0.4', () => {
    expect(SPEC_VERSION).toBe('0.4');
  });

  it('matches ADR 0013 parameters in src/core/spec-constants.ts', () => {
    expect(HUB_PENALTY_VALUES_MIN).toEqual([4, 5, 7, 9]);
    expect(WALK_DISCOMFORT_MULTIPLIER).toBe(1.0);
    expect(CROSS_AGENCY_PENALTY_MIN).toEqual({
      openSameRegion: 5,
      gatedOrFareClass: 9,
    });
    expect(PROGRESSIVE_HOP_FRICTION_MIN).toEqual({
      hop1: 0,
      hop2: 4,
      hop3Plus: 8,
    });
    expect(TIMED_TRANSFER_POLICY).toEqual({
      hubPenaltyFactor: 0.5,
      hubPenaltyFloorMin: 2,
      bypassBoardBuffer: true,
    });
    expect(BOARD_BUFFER_MIN).toEqual({
      Urban: 2,
      RegionalSameFeed: 2,
      RegionalCrossFeed: 4,
      InterCity: 10,
      LongDistance: 20,
    });
    expect(MAX_SLACK_MIN).toEqual({
      Urban: 10,
      Regional: 40,
      InterCity: 120,
      LongDistance: 300,
    });
    expect(MISSED_CONNECTION_RISK).toEqual({
      headwayFactor: 0.25,
      maxPenaltyMin: 15,
      waitThresholdMin: 8,
      nextHeadwayThresholdMin: 10,
    });
    expect(DIRECT_DOMINANCE_SUPPRESSION).toEqual({
      eligibleDirectGrades: ['A', 'B'],
      minHEffGainMin: 1.0,
      minHEffGainPct: 5,
    });
    expect(HEFF_TIE_TOLERANCE_MIN).toBe(0.1);
    expect(TRANSFER_LIFT_BADGE).toEqual({
      minGradeLift: 1,
      minHEffReductionPct: 15,
      minTransferSharePct: 10,
    });
    expect(RESERVED_INTERCITY_DEFAULTS).toEqual({
      amtrakIntercityMinConnMin: 60,
      amtrakLongDistanceToNecMinConnMin: 90,
      viaRailHubMinConnMin: 45,
    });
  });

  it('matches docs/transit_frequency_spec_v0.1.md', () => {
    const specDoc = readFileSync(
      resolve(ROOT, 'docs/transit_frequency_spec_v0.1.md'),
      'utf8',
    )
      .replaceAll(/^>\s?/gm, '')
      .replaceAll(/\s+/g, ' ');
    expect(specDoc).toContain('(v0.4)');
    expect(specDoc).toContain('`10 min` Urban');
    expect(specDoc).toContain('`+5 min` open-barrier same-region');
    expect(specDoc).toContain('`+9 min` gated');
    expect(specDoc).toContain(
      '`+0 min` (hop 1), `+4 min` (hop 2), `+8 min` (hop 3+)',
    );
    expect(specDoc).toContain('`min(15, 0.25 * H_next * (8 - wait) / 8)`');
    expect(specDoc).toContain('Transfer at <Hub> · Direct alone: <Grade>');
    expect(specDoc).toContain('`60 min` Amtrak');
  });

  it('matches crates/waitgrade-core/src/transfer_policy.rs constants', () => {
    const rustPolicy = readFileSync(
      resolve(ROOT, 'crates/waitgrade-core/src/transfer_policy.rs'),
      'utf8',
    );
    expect(rustPolicy).toContain('pub const SPEC_VERSION: &str = "0.4";');
    expect(rustPolicy).toContain('pub const URBAN_MAX_SLACK_MIN: f64 = 10.0;');
    expect(rustPolicy).toContain(
      'pub const REGIONAL_MAX_SLACK_MIN: f64 = 40.0;',
    );
    expect(rustPolicy).toContain(
      'pub const INTERCITY_MAX_SLACK_MIN: f64 = 120.0;',
    );
    expect(rustPolicy).toContain(
      'pub const LONG_DISTANCE_MAX_SLACK_MIN: f64 = 300.0;',
    );
    expect(rustPolicy).toContain(
      'pub const WALK_DISCOMFORT_MULTIPLIER: f64 = 1.0;',
    );
    expect(rustPolicy).toContain(
      'pub const CROSS_AGENCY_PENALTY_OPEN_MIN: f64 = 5.0;',
    );
    expect(rustPolicy).toContain(
      'pub const CROSS_AGENCY_PENALTY_GATED_MIN: f64 = 9.0;',
    );
    expect(rustPolicy).toContain(
      'pub const PROGRESSIVE_HOP_PENALTIES_MIN: [f64; 3] = [0.0, 4.0, 8.0];',
    );
    expect(rustPolicy).toContain(
      'pub const MISSED_CONN_RISK_FACTOR: f64 = 0.25;',
    );
    expect(rustPolicy).toContain(
      'pub const MISSED_CONN_RISK_CAP_MIN: f64 = 15.0;',
    );
    const rustTripSelection = readFileSync(
      resolve(ROOT, 'crates/waitgrade-core/src/trip_selection.rs'),
      'utf8',
    );
    expect(rustTripSelection).toContain(
      'pub const HEFF_TIE_TOLERANCE_MIN: f64 = 0.1;',
    );
  });
});
