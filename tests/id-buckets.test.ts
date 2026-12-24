import {describe, expect, it} from 'vitest';
import {
  ALL_ID_BUCKETS,
  ID_BUCKET_COUNT,
  computeIdBucketHex,
  computeIdBucketIndex,
  idBucketRelPath,
} from '../src/core/id-buckets.js';
import {formatUuidAsEntityId} from '../src/core/ids.js';

describe('id-buckets deterministic 64-way partitioning', () => {
  it('exposes exactly 64 lowercase hex bucket names (00..3f)', () => {
    expect(ID_BUCKET_COUNT).toBe(64);
    expect(ALL_ID_BUCKETS).toHaveLength(64);
    expect(ALL_ID_BUCKETS[0]).toBe('00');
    expect(ALL_ID_BUCKETS[63]).toBe('3f');
    expect(new Set(ALL_ID_BUCKETS).size).toBe(64);
  });

  it('matches canonical UUIDv4 parity vectors on top 6 bits of byte 0', () => {
    const vectors: ReadonlyArray<[string, string]> = [
      ['00000000-0000-4000-8000-000000000000', '00'],
      ['ff000000-0000-4000-8000-000000000000', '3f'],
      ['ab000000-0000-4000-8000-000000000000', '2a'],
    ];
    for (const [uuid, expectedHex] of vectors) {
      const entityId = formatUuidAsEntityId(uuid);
      expect(computeIdBucketHex(entityId)).toBe(expectedHex);
      expect(computeIdBucketHex(`  ${entityId.toUpperCase()}  `)).toBe(
        expectedHex,
      );
      expect(idBucketRelPath(entityId)).toBe(`ids/${expectedHex}.json`);
    }
  });

  it('matches legacy and UTF-8 FNV-1a parity vectors', () => {
    const vectors: ReadonlyArray<[string, string]> = [
      ['ussjc-snv', '29'],
      ['ussfo-mlbr', '29'],
      ['caltrain', '07'],
      ['caltrain/mainline', '17'],
      ['redwood city', '1c'],
      ['東京', '2f'],
    ];
    for (const [input, expectedHex] of vectors) {
      expect(computeIdBucketHex(input)).toBe(expectedHex);
      expect(computeIdBucketHex(`  ${input.toUpperCase()} `)).toBe(expectedHex);
      expect(computeIdBucketIndex(input)).toBe(
        Number.parseInt(expectedHex, 16),
      );
    }
  });

  it('formats direct bucket hexes and raw IDs into ids/<bb>.json paths', () => {
    expect(idBucketRelPath('00')).toBe('ids/00.json');
    expect(idBucketRelPath('3F')).toBe('ids/3f.json');
    expect(idBucketRelPath('caltrain')).toBe('ids/07.json');
  });
});
