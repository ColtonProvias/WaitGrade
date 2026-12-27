import {describe, expect, it} from 'vitest';
import {
  ALL_ID_BUCKETS,
  ID_BUCKET_COUNT,
  LEGACY_ID_BUCKET_COUNT,
  computeIdBucketHex,
  computeIdBucketIndex,
  idBucketHexWidth,
  idBucketPrefixBits,
  idBucketRelPath,
  isValidIdBucketCount,
  listIdBuckets,
} from '../src/core/id-buckets.js';
import {formatUuidAsEntityId} from '../src/core/ids.js';

describe('id-buckets configurable power-of-two partitioning', () => {
  it('exposes 256 default lowercase hex bucket names (00..ff) and legacy 64', () => {
    expect(LEGACY_ID_BUCKET_COUNT).toBe(64);
    expect(ID_BUCKET_COUNT).toBe(256);
    expect(ALL_ID_BUCKETS).toHaveLength(256);
    expect(ALL_ID_BUCKETS[0]).toBe('00');
    expect(ALL_ID_BUCKETS[255]).toBe('ff');
    expect(new Set(ALL_ID_BUCKETS).size).toBe(256);
    expect(listIdBuckets(64)).toHaveLength(64);
    expect(listIdBuckets(1024)[1023]).toBe('3ff');
    expect(listIdBuckets(4096)[4095]).toBe('fff');
    expect(idBucketPrefixBits(64)).toBe(6);
    expect(idBucketPrefixBits(256)).toBe(8);
    expect(idBucketPrefixBits(1024)).toBe(10);
    expect(idBucketPrefixBits(4096)).toBe(12);
    expect(idBucketHexWidth(64)).toBe(2);
    expect(idBucketHexWidth(256)).toBe(2);
    expect(idBucketHexWidth(512)).toBe(3);
    expect(idBucketHexWidth(4096)).toBe(3);
    expect(isValidIdBucketCount(100)).toBe(false);
    expect(isValidIdBucketCount(32)).toBe(false);
    expect(isValidIdBucketCount(8192)).toBe(false);
    expect(() => idBucketPrefixBits(100)).toThrow(RangeError);
  });

  it('matches canonical UUIDv4 parity vectors across 64, 256, 1024, and 4096 buckets', () => {
    const vectors: ReadonlyArray<[string, ReadonlyArray<[number, string]>]> = [
      [
        '00000000-0000-4000-8000-000000000000',
        [
          [64, '00'],
          [256, '00'],
          [1024, '000'],
          [4096, '000'],
        ],
      ],
      [
        'ff000000-0000-4000-8000-000000000000',
        [
          [64, '3f'],
          [256, 'ff'],
          [1024, '3fc'],
          [4096, 'ff0'],
        ],
      ],
      [
        'ab000000-0000-4000-8000-000000000000',
        [
          [64, '2a'],
          [256, 'ab'],
          [1024, '2ac'],
          [4096, 'ab0'],
        ],
      ],
      [
        'abcdef01-2345-4678-89ab-cdef01234567',
        [
          [64, '2a'],
          [256, 'ab'],
          [1024, '2af'],
          [4096, 'abc'],
        ],
      ],
    ];
    for (const [uuid, expected] of vectors) {
      const entityId = formatUuidAsEntityId(uuid);
      for (const [count, expectedHex] of expected) {
        expect(computeIdBucketHex(entityId, count)).toBe(expectedHex);
        expect(computeIdBucketHex(`  ${entityId.toUpperCase()}  `, count)).toBe(
          expectedHex,
        );
        expect(idBucketRelPath(entityId, count)).toBe(
          `ids/${expectedHex}.json`,
        );
      }
    }
  });

  it('matches legacy 64-bucket and multi-count UTF-8 FNV-1a parity vectors', () => {
    const vectors: ReadonlyArray<[string, string]> = [
      ['ussjc-snv', '29'],
      ['ussfo-mlbr', '29'],
      ['caltrain', '07'],
      ['caltrain/mainline', '17'],
      ['redwood city', '1c'],
      ['東京', '2f'],
    ];
    for (const [input, expected64Hex] of vectors) {
      expect(computeIdBucketHex(input, LEGACY_ID_BUCKET_COUNT)).toBe(
        expected64Hex,
      );
      expect(
        computeIdBucketHex(`  ${input.toUpperCase()} `, LEGACY_ID_BUCKET_COUNT),
      ).toBe(expected64Hex);
      expect(computeIdBucketIndex(input, LEGACY_ID_BUCKET_COUNT)).toBe(
        Number.parseInt(expected64Hex, 16),
      );
      for (const count of [64, 256, 1024, 4096]) {
        const idx = computeIdBucketIndex(input, count);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(count);
        expect(computeIdBucketHex(input, count)).toHaveLength(
          idBucketHexWidth(count),
        );
      }
    }
  });

  it('formats direct bucket hexes and raw IDs into ids/<hex>.json paths', () => {
    expect(idBucketRelPath('00')).toBe('ids/00.json');
    expect(idBucketRelPath('FF')).toBe('ids/ff.json');
    expect(idBucketRelPath('3ff', 1024)).toBe('ids/3ff.json');
    expect(idBucketRelPath('abc', 4096)).toBe('ids/abc.json');
    expect(idBucketRelPath('caltrain', 64)).toBe('ids/07.json');
  });
});
