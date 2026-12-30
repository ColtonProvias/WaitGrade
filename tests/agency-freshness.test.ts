import {describe, expect, it} from 'vitest';
import {
  FRESHNESS_TIER_DEFINITIONS,
  computeCalendarDaysRemaining,
  computeFeedFreshness,
} from '../src/core/agency-freshness.js';
import {REGION_IDS, REGION_META, REGIONS} from '../src/core/constants.js';
import type {AgencyDirectoryEntry} from '../src/core/types.js';

function makeEntry(
  overrides: Partial<
    Pick<AgencyDirectoryEntry, 'repDates' | 'calendarEndDate' | 'health'>
  > = {},
): Pick<AgencyDirectoryEntry, 'repDates' | 'calendarEndDate' | 'health'> {
  return {
    repDates: {
      weekday: '2026-12-09',
      saturday: '2026-12-12',
      sunday: '2026-12-13',
    },
    ...overrides,
  };
}

describe('Agency freshness & calendar expiration helpers', () => {
  const nowMs = Date.parse('2026-12-10T12:00:00Z');

  it('classifies <=14d verified feeds as Fresh and 15-45d as Aging', () => {
    const fresh = computeFeedFreshness(
      makeEntry({
        health: {
          checkedAt: '2026-12-10T06:00:00Z',
          updatedAt: '2026-12-08T06:00:00Z',
          status: 'ok',
          consecutiveFailures: 0,
        },
        calendarEndDate: '2027-03-01',
      }),
      nowMs,
    );
    expect(fresh.tier).toBe('fresh');
    expect(fresh.label).toBe('Fresh');
    expect(fresh.calendarStatus).toBe('ok');

    const agingBySnapshot = computeFeedFreshness(
      makeEntry({
        repDates: {
          weekday: '2026-11-15',
          saturday: '2026-11-14',
          sunday: '2026-11-15',
        },
      }),
      nowMs,
    );
    expect(agingBySnapshot.tier).toBe('aging');
    expect(agingBySnapshot.label).toBe('Aging');

    const agingByCalendar = computeFeedFreshness(
      makeEntry({
        health: {checkedAt: '2026-12-10T06:00:00Z', status: 'ok'},
        calendarEndDate: '2026-12-20',
      }),
      nowMs,
    );
    expect(agingByCalendar.tier).toBe('aging');
    expect(agingByCalendar.calendarStatus).toBe('expiring');
  });

  it('flags >45d age, <=7d/expired calendars, and fetch errors as Stale', () => {
    const oldFeed = computeFeedFreshness(
      makeEntry({
        repDates: {
          weekday: '2026-10-10',
          saturday: '2026-10-10',
          sunday: '2026-10-11',
        },
      }),
      nowMs,
    );
    expect(oldFeed.tier).toBe('stale');

    const expiringSoon = computeFeedFreshness(
      makeEntry({
        health: {checkedAt: '2026-12-10T00:00:00Z', status: 'ok'},
        calendarEndDate: '2026-12-14',
      }),
      nowMs,
    );
    expect(expiringSoon.tier).toBe('stale');
    expect(expiringSoon.detail).toContain('Schedule expires in');

    const expired = computeFeedFreshness(
      makeEntry({
        health: {checkedAt: '2026-12-10T00:00:00Z', status: 'ok'},
        calendarEndDate: '2026-12-01',
      }),
      nowMs,
    );
    expect(expired.tier).toBe('stale');
    expect(expired.calendarStatus).toBe('expired');
    expect(computeCalendarDaysRemaining('2026-12-01', nowMs)).toBeLessThan(0);

    const errored = computeFeedFreshness(
      makeEntry({
        health: {
          checkedAt: '2026-12-10T06:00:00Z',
          updatedAt: '2026-12-09T06:00:00Z',
          status: 'error',
          consecutiveFailures: 2,
        },
      }),
      nowMs,
    );
    expect(errored.tier).toBe('stale');
    expect(errored.hasFetchError).toBe(true);
    expect(errored.detail).toContain('Update delayed');
  });

  it('derives REGIONS and REGION_IDS monotonically from canonical REGION_META', () => {
    expect(REGIONS.length).toBe(15);
    expect(REGION_IDS.length).toBe(15);
    expect(REGIONS.map((r) => r.id)).toEqual(REGION_IDS);
    for (let i = 1; i < REGIONS.length; i++) {
      expect(REGIONS[i].order).toBeGreaterThan(REGIONS[i - 1].order);
    }
    expect(REGION_META.nyc.country).toBe('US');
    expect(REGION_META.toronto.country).toBe('CA');
    expect(REGION_META.japan.country).toBe('JP');
  });

  it('defines plain-English freshness summaries for all three tiers', () => {
    expect(FRESHNESS_TIER_DEFINITIONS.map((d) => d.tier)).toEqual([
      'fresh',
      'aging',
      'stale',
    ]);
    expect(FRESHNESS_TIER_DEFINITIONS.map((d) => d.label)).toEqual([
      'Fresh',
      'Aging',
      'Stale',
    ]);
    for (const def of FRESHNESS_TIER_DEFINITIONS) {
      expect(def.summary.length).toBeGreaterThan(10);
    }
  });

  it('distinguishes check date from an earlier schedule date', () => {
    const result = computeFeedFreshness(
      makeEntry({
        health: {
          checkedAt: '2026-12-10T06:00:00Z',
          updatedAt: '2026-12-08T06:00:00Z',
          status: 'ok',
        },
        calendarEndDate: '2027-03-01',
      }),
      nowMs,
    );

    expect(result.detail).not.toContain('Verified today (2026-12-08)');
    expect(result.detail).toContain('Checked today · schedule 2026-12-08');
  });
});
