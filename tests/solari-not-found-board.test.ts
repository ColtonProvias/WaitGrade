/**
 * @fileoverview Pure unit tests for the WaitGrade 404 split-flap departure
 * board logic.
 */

import {describe, expect, it} from 'vitest';
import {
  advanceTrainQueue,
  buildSolariRoster,
  computeDrumSequence,
  createInitialTrainQueue,
  formatMinuteClock,
  formatPathForSolari,
  getTrack404Status,
  INITIAL_TRAIN_OFFSETS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  ROLLOVER_HEADWAY_MIN,
  rolloverDepartedTrains,
  SOLARI_DEST_LEN,
  STILL_NONE_THRESHOLD,
  truncateSolariLabel,
} from '../src/islands/solari-board-logic.js';

describe('formatMinuteClock', () => {
  it.each([
    [5, '00:05'],
    [1439, '23:59'],
    [1440, '00:00'],
    [-1, '23:59'],
  ])('formats minute %i as %s', (minute, expected) => {
    const result = formatMinuteClock(minute);

    expect(result).toBe(expected);
  });
});

describe('truncateSolariLabel', () => {
  it('truncates long multi-word names on a word boundary with ellipsis', () => {
    const result = truncateSolariLabel('MILLBRAE TRANSIT CENTER', 20);

    expect(result).toBe('MILLBRAE TRANSIT…');
    expect(result.length).toBeLessThanOrEqual(20);
  });

  it('keeps labels already within the character budget unchanged', () => {
    const result = truncateSolariLabel('GRAND CENTRAL', 20);

    expect(result).toBe('GRAND CENTRAL');
  });

  it('hard-truncates a single unbroken token with a trailing ellipsis', () => {
    const result = truncateSolariLabel('ABCDEFGHIJKLMNOPQRSTUVWX', 10);

    expect(result).toBe('ABCDEFGHI…');
    expect(result).toHaveLength(10);
  });
});

describe('formatPathForSolari', () => {
  it('strips outer slashes and uppercases standard missing paths', () => {
    const result = formatPathForSolari('/does-not-exist-404/');

    expect(result).toBe('DOES-NOT-EXIST-404');
  });

  it('truncates long paths on a separator boundary with ellipsis', () => {
    const longPath = '/this-is-a-very-long-station-route-name-that-overflows';

    const result = formatPathForSolari(longPath);

    expect(result.length).toBeLessThanOrEqual(SOLARI_DEST_LEN);
    expect(result).toBe('THIS-IS-A-VERY-LONG…');
  });

  it('decodes percent-encoded unicode and folds diacritics', () => {
    const encoded = '/z%C3%BCrich%20hb';

    const result = formatPathForSolari(encoded);

    expect(result).toBe('ZURICH HB');
  });

  it('handles malformed percent-encoding without throwing', () => {
    const malformed = '/bad%E0%A4%Apath';

    const result = formatPathForSolari(malformed);

    expect(result).toBe('BAD-E0-A4-APATH');
  });

  it('returns fallback text for empty or root paths', () => {
    const result = formatPathForSolari('/');

    expect(result).toBe('NOT FOUND');
  });
});

describe('computeDrumSequence', () => {
  it('returns empty sequence when already on the target character', () => {
    const seq = computeDrumSequence('A', 'A');

    expect(seq).toEqual([]);
  });

  it('returns exact short steps when distance is within maxSteps', () => {
    const seq = computeDrumSequence('A', 'D', 6);

    expect(seq).toEqual(['B', 'C', 'D']);
  });

  it('caps long drum walks to maxSteps ending on the target character', () => {
    const seq = computeDrumSequence('A', 'Z', 6);

    expect(seq).toHaveLength(6);
    expect(seq[5]).toBe('Z');
  });

  it('supports extended punctuation glyphs on the drum', () => {
    const seq = computeDrumSequence('.', '—', 6);

    expect(seq).toEqual(['…', '∞', '—']);
  });
});

describe('buildSolariRoster', () => {
  it('falls back to /explore defaults when given an empty list', () => {
    const roster = buildSolariRoster([]);

    expect(roster.length).toBeGreaterThanOrEqual(MIN_ROSTER_SIZE);
    expect(roster.every((seed) => seed.href === '/explore')).toBe(true);
  });

  it('prefers iconic hubs before featured and remaining stations', () => {
    const input = [
      {name: 'Maple Stop', href: '/station/maple', wdGrade: 'C'},
      {
        name: 'Cedar Featured',
        href: '/station/cedar',
        wdGrade: 'B',
        isFeatured: true,
      },
      {name: 'Grand Central', href: '/station/gct', wdGrade: 'A'},
      {name: 'Tokyo Station', href: '/station/tyo', wdGrade: 'A'},
    ];

    const roster = buildSolariRoster(input);

    expect(roster[0].href).toBe('/station/gct');
    expect(roster[1].href).toBe('/station/tyo');
    expect(roster[2].href).toBe('/station/cedar');
    expect(roster[3].href).toBe('/station/maple');
  });

  it('caps curated roster size at MAX_ROSTER_SIZE', () => {
    const many = [
      {name: 'Hub 01', href: '/s/1', wdGrade: 'A'},
      {name: 'Hub 02', href: '/s/2', wdGrade: 'A'},
      {name: 'Hub 03', href: '/s/3', wdGrade: 'A'},
      {name: 'Hub 04', href: '/s/4', wdGrade: 'A'},
      {name: 'Hub 05', href: '/s/5', wdGrade: 'A'},
      {name: 'Hub 06', href: '/s/6', wdGrade: 'A'},
      {name: 'Hub 07', href: '/s/7', wdGrade: 'A'},
      {name: 'Hub 08', href: '/s/8', wdGrade: 'A'},
      {name: 'Hub 09', href: '/s/9', wdGrade: 'A'},
      {name: 'Hub 10', href: '/s/10', wdGrade: 'A'},
      {name: 'Hub 11', href: '/s/11', wdGrade: 'A'},
      {name: 'Hub 12', href: '/s/12', wdGrade: 'A'},
      {name: 'Hub 13', href: '/s/13', wdGrade: 'A'},
      {name: 'Hub 14', href: '/s/14', wdGrade: 'A'},
    ];

    const roster = buildSolariRoster(many);

    expect(roster).toHaveLength(MAX_ROSTER_SIZE);
  });
});

describe('train queue lifecycle', () => {
  it('initializes lively statuses and curated tracks at INITIAL_TRAIN_OFFSETS', () => {
    const roster = buildSolariRoster([]);
    const now = 600;

    const queue = createInitialTrainQueue(roster, now);

    expect(queue).toHaveLength(INITIAL_TRAIN_OFFSETS.length);
    expect(queue.map((slot) => slot.departMinute)).toEqual([
      600, 601, 604, 607,
    ]);
    expect(queue.map((slot) => slot.status)).toEqual([
      'DEPARTING',
      'BOARDING',
      'ON TIME',
      'ON TIME',
    ]);
    expect(queue.map((slot) => slot.track)).toEqual(['01', '07', '12', '03']);
  });

  it('marks overdue trains as DEPARTED across midnight rollover', () => {
    const roster = buildSolariRoster([]);
    const queue = createInitialTrainQueue(roster, 1439);

    const atMidnight = advanceTrainQueue(queue, 0);

    expect(atMidnight.trains[0].status).toBe('DEPARTED');
    expect(atMidnight.trains[1].status).toBe('DEPARTING');
    expect(atMidnight.trains[2].status).toBe('ON TIME');
    expect(atMidnight.departedCount).toBe(1);
  });

  it('transitions a train from BOARDING to DEPARTING on its departure minute', () => {
    const roster = buildSolariRoster([]);
    const queue = createInitialTrainQueue(roster, 1438);

    const atNextMinute = advanceTrainQueue(queue, 1439);

    expect(atNextMinute.trains[0].status).toBe('DEPARTED');
    expect(atNextMinute.trains[1].status).toBe('DEPARTING');
    expect(atNextMinute.departedCount).toBe(1);
  });

  it('rolls over departed trains and schedules replacements at ROLLOVER_HEADWAY_MIN', () => {
    const roster = buildSolariRoster([]);
    const initial = createInitialTrainQueue(roster, 600);
    const advanced = advanceTrainQueue(initial, 601);

    const rolled = rolloverDepartedTrains(advanced.trains, roster, 601, 4, 5);

    expect(rolled.rolledOver).toBe(1);
    expect(rolled.trains).toHaveLength(4);
    expect(rolled.trains[0].id).toBe(2);
    expect(rolled.trains[3].id).toBe(5);
    expect(rolled.trains[3].departMinute).toBe(607 + ROLLOVER_HEADWAY_MIN);
    expect(rolled.nextRosterIndex).toBe(5);
    expect(rolled.nextId).toBe(6);
  });

  it('recovers cleanly after a multi-minute sleep when all trains have departed', () => {
    const roster = buildSolariRoster([]);
    const initial = createInitialTrainQueue(roster, 600);
    const afterWake = advanceTrainQueue(initial, 720);

    const afterSleep = rolloverDepartedTrains(
      afterWake.trains,
      roster,
      720,
      4,
      5,
    );

    expect(afterSleep.rolledOver).toBe(4);
    expect(afterSleep.trains).toHaveLength(4);
    expect(afterSleep.trains.every((slot) => slot.status === 'ON TIME')).toBe(
      true,
    );
    expect(afterSleep.trains.map((slot) => slot.departMinute)).toEqual([
      723, 726, 729, 732,
    ]);
  });
});

describe('getTrack404Status', () => {
  it.each([
    [0, 'NO SERVICE'],
    [STILL_NONE_THRESHOLD - 1, 'NO SERVICE'],
    [STILL_NONE_THRESHOLD, 'STILL NONE'],
    [STILL_NONE_THRESHOLD + 2, 'STILL NONE'],
  ])('returns expected status after %i departures', (cycles, expected) => {
    const result = getTrack404Status(cycles);

    expect(result).toBe(expected);
  });
});
