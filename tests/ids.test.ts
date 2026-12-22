import {describe, expect, it} from 'vitest';
import {
  CANONICAL_ENTITY_ID_RE,
  createEphemeralTestEntityId,
  formatEntityIdAsUuid,
  formatUuidAsEntityId,
  isCanonicalEntityId,
  parseCanonicalEntityId,
} from '../src/core/ids.js';

const SHARED_VECTORS: ReadonlyArray<{uuid: string; entityId: string}> = [
  {
    uuid: '00000000-0000-4000-8000-000000000000',
    entityId: '00000000010010000000000000',
  },
  {
    uuid: '550e8400-e29b-41d4-a716-446655440000',
    entityId: 'am788072kd0x99rp8hk5ah0000',
  },
  {
    uuid: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    entityId: 'yhxc22trsh1q59b71r1b5gymf4',
  },
  {
    uuid: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    entityId: 'zzzzzzzzzx7zzfzzzzzzzzzzzw',
  },
];

describe('src/core/ids', () => {
  it('encodes and decodes all 4 shared UUIDv4 test vectors with byte-for-byte parity', () => {
    for (const {uuid, entityId} of SHARED_VECTORS) {
      expect(CANONICAL_ENTITY_ID_RE.test(entityId)).toBe(true);
      expect(formatUuidAsEntityId(uuid)).toBe(entityId);
      expect(isCanonicalEntityId(entityId)).toBe(true);
      expect(formatEntityIdAsUuid(entityId)).toBe(uuid);
      const bytes = parseCanonicalEntityId(entityId);
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes?.length).toBe(16);
    }
  });

  it('rejects uppercase, wrong length, excluded Crockford letters, and legacy slugs', () => {
    expect(isCanonicalEntityId('AM788072KD0X99RP8HK5AH0000')).toBe(false);
    expect(isCanonicalEntityId('am788072kd0x99rp8hk5ah000')).toBe(false);
    expect(isCanonicalEntityId('am788072kd0x99rp8hk5ah00000')).toBe(false);
    // Crockford excludes i, l, o, u
    expect(isCanonicalEntityId('0000000001001000000000000i')).toBe(false);
    expect(isCanonicalEntityId('0000000001001000000000000l')).toBe(false);
    expect(isCanonicalEntityId('0000000001001000000000000o')).toBe(false);
    expect(isCanonicalEntityId('0000000001001000000000000u')).toBe(false);
    expect(isCanonicalEntityId('ussfo-embr')).toBe(false);
    expect(isCanonicalEntityId('caltrain')).toBe(false);
    expect(isCanonicalEntityId('')).toBe(false);
  });

  it('rejects non-canonical trailing bits on the 26th Crockford character', () => {
    // 128 bits = 25*5 + 3 bits, so bottom 2 bits of the 26th char must be zero
    expect(isCanonicalEntityId('00000000010010000000000001')).toBe(false);
    expect(isCanonicalEntityId('zzzzzzzzzx7zzfzzzzzzzzzzzx')).toBe(false);
    expect(isCanonicalEntityId('zzzzzzzzzx7zzfzzzzzzzzzzzz')).toBe(false);
    expect(parseCanonicalEntityId('zzzzzzzzzx7zzfzzzzzzzzzzzx')).toBeNull();
    expect(formatEntityIdAsUuid('zzzzzzzzzx7zzfzzzzzzzzzzzx')).toBeNull();
  });

  it('rejects non-UUIDv4 version nibbles and non-RFC-4122 variants', () => {
    // All zeros (version 0, variant 0)
    expect(isCanonicalEntityId('00000000000000000000000000')).toBe(false);
    // Version 7 UUID
    expect(() =>
      formatUuidAsEntityId('018f4b20-1234-7000-8000-000000000000'),
    ).toThrow(/v4/);
    // Variant 0b00 instead of 0b10
    expect(() =>
      formatUuidAsEntityId('550e8400-e29b-41d4-0716-446655440000'),
    ).toThrow(/v4/);
    // Variant 0b11 instead of 0b10
    expect(() =>
      formatUuidAsEntityId('550e8400-e29b-41d4-c716-446655440000'),
    ).toThrow(/v4/);
    // Malformed UUID string
    expect(() => formatUuidAsEntityId('not-a-uuid')).toThrow(/Invalid/);
  });

  it('generates valid ephemeral test IDs', () => {
    const a = createEphemeralTestEntityId();
    const b = createEphemeralTestEntityId();
    expect(isCanonicalEntityId(a)).toBe(true);
    expect(isCanonicalEntityId(b)).toBe(true);
    expect(a).not.toBe(b);
    const uuid = formatEntityIdAsUuid(a);
    expect(uuid).not.toBeNull();
    expect(formatUuidAsEntityId(uuid ?? '')).toBe(a);
  });
});

describe('entity alias resolution', () => {
  it('resolves canonical UUIDs, uppercase UUIDs, and legacy aliases for agencies and lines', async () => {
    const {resolveAgencyInEntityIndex, resolveLineInEntityIndex} =
      await import('../src/data/edge-aliases.js');
    const entityIndex = {
      schemaVersion: 1 as const,
      agencies: {
        am788072kd0x99rp8hk5ah0000: {
          feedId: 'caltrain',
          aliases: ['caltrain', 'jpb'],
        },
      },
      agencyAliases: {
        caltrain: 'am788072kd0x99rp8hk5ah0000',
        jpb: 'am788072kd0x99rp8hk5ah0000',
      },
      lines: {
        yhxc22trsh1q59b71r1b5gymf4: {
          feedId: 'caltrain',
          lineSlug: 'mainline',
          agencyId: 'am788072kd0x99rp8hk5ah0000',
          aliases: ['caltrain/mainline'],
        },
      },
      lineAliases: {
        'caltrain/mainline': 'yhxc22trsh1q59b71r1b5gymf4',
      },
    };

    const canonicalAgency = resolveAgencyInEntityIndex(
      entityIndex,
      'am788072kd0x99rp8hk5ah0000',
    );
    expect(canonicalAgency?.isCanonicalMatch).toBe(true);
    expect(canonicalAgency?.feedId).toBe('caltrain');

    const upperAgency = resolveAgencyInEntityIndex(
      entityIndex,
      'AM788072KD0X99RP8HK5AH0000',
    );
    expect(upperAgency?.isCanonicalMatch).toBe(false);
    expect(upperAgency?.entityId).toBe('am788072kd0x99rp8hk5ah0000');

    const legacyAgency = resolveAgencyInEntityIndex(entityIndex, 'caltrain');
    expect(legacyAgency?.isCanonicalMatch).toBe(false);
    expect(legacyAgency?.entityId).toBe('am788072kd0x99rp8hk5ah0000');

    const canonicalLine = resolveLineInEntityIndex(
      entityIndex,
      'yhxc22trsh1q59b71r1b5gymf4',
    );
    expect(canonicalLine?.isCanonicalMatch).toBe(true);
    expect(canonicalLine?.lineSlug).toBe('mainline');

    const upperLine = resolveLineInEntityIndex(
      entityIndex,
      'YHXC22TRSH1Q59B71R1B5GYMF4',
    );
    expect(upperLine?.isCanonicalMatch).toBe(false);
    expect(upperLine?.entityId).toBe('yhxc22trsh1q59b71r1b5gymf4');

    const legacyLine = resolveLineInEntityIndex(
      entityIndex,
      'caltrain',
      'mainline',
    );
    expect(legacyLine?.isCanonicalMatch).toBe(false);
    expect(legacyLine?.entityId).toBe('yhxc22trsh1q59b71r1b5gymf4');

    const agencyUuidLine = resolveLineInEntityIndex(
      entityIndex,
      'am788072kd0x99rp8hk5ah0000',
      'mainline',
    );
    expect(agencyUuidLine?.isCanonicalMatch).toBe(false);
    expect(agencyUuidLine?.entityId).toBe('yhxc22trsh1q59b71r1b5gymf4');

    expect(resolveAgencyInEntityIndex(entityIndex, 'unknown')).toBeNull();
    expect(
      resolveLineInEntityIndex(entityIndex, 'caltrain', 'unknown'),
    ).toBeNull();
  });

  it('resolves station canonical UUID, id, and case-insensitive aliases', async () => {
    const {resolveStationInIndex} = await import('../src/data/edge-aliases.js');
    const siteIndex = {
      generatedAt: '2026-12-22T00:00:00Z',
      specVersion: '0.3' as const,
      stations: [
        {
          id: 'am788072kd0x99rp8hk5ah0000',
          code: 'USSFO-EMBR',
          slug: 'am788072kd0x99rp8hk5ah0000',
          name: 'SF Embarcadero',
          city: 'San Francisco',
          citySlug: 'ussfo',
          location: 'San Francisco, CA',
          services: ['BART'],
          modes: ['METRO' as const],
          destinationCount: 40,
          weekdayTrips: 500,
          aliases: ['ussfo-embr', 'embr', 'embarcadero'],
        },
      ],
      featuredTrips: [],
    };

    expect(
      resolveStationInIndex(siteIndex, 'am788072kd0x99rp8hk5ah0000')?.slug,
    ).toBe('am788072kd0x99rp8hk5ah0000');
    expect(resolveStationInIndex(siteIndex, 'ussfo-embr')?.slug).toBe(
      'am788072kd0x99rp8hk5ah0000',
    );
    expect(resolveStationInIndex(siteIndex, 'EMBR')?.slug).toBe(
      'am788072kd0x99rp8hk5ah0000',
    );
    expect(resolveStationInIndex(siteIndex, 'missing')).toBeNull();
  });
});
