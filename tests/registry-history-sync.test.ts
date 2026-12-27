import {describe, expect, it} from 'vitest';
import {
  buildRegistryBackupRelPath,
  executePublishPhases,
  filterPrunableR2Paths,
  isProtectedR2Path,
  partitionPublishPhases,
  REGISTRY_BIN_REL_PATH,
} from '../scripts/publish-r2.js';
import {META_JSON_REL_PATH} from '../scripts/publish-r2-registry.js';

describe('Registry history backup & phased R2 publishing', () => {
  it('orders R2 publish into Phase 1 data files, Phase 2 pointers, Phase 2b meta.json, Phase 3 stale deletes, then manifest.json last', async () => {
    const phases = partitionPublishPhases([
      'manifest.json',
      META_JSON_REL_PATH,
      'index.json',
      'client-index.json',
      'entity-index.json',
      REGISTRY_BIN_REL_PATH,
      'geo/index.json',
      'geo/bay-area.stops.json',
      'geo/bay-area.places.json',
      'regions/bay-area.search.json',
      'agencies.json',
      'changelog.json',
      'trips/a__b.json',
      'feed-state.json',
      'feeds/bart.schedule.capnp.bin',
      'stations/ussfo-embr.json',
      'ids/0a.json',
      'locations/00000000010010000000000104.json',
      'station-importance.json',
      'featured-trips.json',
      'transfers/bay-area.capnp.bin',
      'transfers/cross-region.capnp.bin',
    ]);
    expect(phases.hasMetaFile).toBe(true);
    expect(phases.pointerFiles).toEqual([
      'agencies.json',
      'changelog.json',
      'client-index.json',
      'entity-index.json',
      'feed-state.json',
      'geo/index.json',
      'index.json',
      'registry.capnp.bin',
    ]);
    expect(phases.dataFiles).toEqual([
      'featured-trips.json',
      'feeds/bart.schedule.capnp.bin',
      'geo/bay-area.places.json',
      'geo/bay-area.stops.json',
      'ids/0a.json',
      'locations/00000000010010000000000104.json',
      'regions/bay-area.search.json',
      'station-importance.json',
      'stations/ussfo-embr.json',
      'transfers/bay-area.capnp.bin',
      'transfers/cross-region.capnp.bin',
      'trips/a__b.json',
    ]);

    const backupRel = buildRegistryBackupRelPath(
      'ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      new Date('2026-12-22T15:30:00.000Z'),
    );
    expect(backupRel).toBe(
      'registry-history/2026-12-22-abcdef012345.capnp.bin',
    );
    expect(() => buildRegistryBackupRelPath('not-a-sha')).toThrow(
      /Invalid SHA-256/,
    );
    expect(isProtectedR2Path(backupRel)).toBe(true);
    expect(isProtectedR2Path(`/${backupRel}`)).toBe(true);
    expect(isProtectedR2Path('stations/old.json')).toBe(false);
    expect(
      filterPrunableR2Paths([
        backupRel,
        'stations/old.json',
        'registry-history/2026-12-21-001122334455.capnp.bin',
      ]),
    ).toEqual(['stations/old.json']);

    const events: string[] = [];
    await executePublishPhases({
      filesToUploadRel: [
        'manifest.json',
        META_JSON_REL_PATH,
        'index.json',
        'client-index.json',
        REGISTRY_BIN_REL_PATH,
        'geo/index.json',
        'geo/bay-area.stops.json',
        'regions/bay-area.search.json',
        'feed-state.json',
        'feeds/bart.schedule.capnp.bin',
        'ids/0a.json',
        'locations/00000000010010000000000104.json',
        'station-importance.json',
        'featured-trips.json',
        'stations/ussfo-embr.json',
        'transfers/bay-area.capnp.bin',
        'transfers/cross-region.capnp.bin',
      ],
      staleToDelete: [
        'stations/old.json',
        'registry-history/2026-12-21-001122334455.capnp.bin',
      ],
      concurrency: 2,
      beforePointerRollout: async () => {
        events.push(`put:${backupRel}`);
      },
      uploadFile: async (rel) => {
        events.push(`put:${rel}`);
      },
      uploadMeta: async () => {
        events.push(`put:${META_JSON_REL_PATH}`);
      },
      deleteFile: async (rel) => {
        events.push(`del:${rel}`);
      },
      uploadManifest: async () => {
        events.push('put:manifest.json');
      },
    });

    const dataIdxMax = Math.max(
      events.indexOf('put:featured-trips.json'),
      events.indexOf('put:feeds/bart.schedule.capnp.bin'),
      events.indexOf('put:geo/bay-area.stops.json'),
      events.indexOf('put:ids/0a.json'),
      events.indexOf('put:locations/00000000010010000000000104.json'),
      events.indexOf('put:regions/bay-area.search.json'),
      events.indexOf('put:station-importance.json'),
      events.indexOf('put:stations/ussfo-embr.json'),
      events.indexOf('put:transfers/bay-area.capnp.bin'),
      events.indexOf('put:transfers/cross-region.capnp.bin'),
    );
    const backupIdx = events.indexOf(`put:${backupRel}`);
    const clientIndexIdx = events.indexOf('put:client-index.json');
    const feedStateIdx = events.indexOf('put:feed-state.json');
    const geoIndexIdx = events.indexOf('put:geo/index.json');
    const indexIdx = events.indexOf('put:index.json');
    const registryIdx = events.indexOf('put:registry.capnp.bin');
    const metaIdx = events.indexOf(`put:${META_JSON_REL_PATH}`);
    const pointerIdxMin = Math.min(
      clientIndexIdx,
      feedStateIdx,
      geoIndexIdx,
      indexIdx,
      registryIdx,
    );
    const pointerIdxMax = Math.max(
      clientIndexIdx,
      feedStateIdx,
      geoIndexIdx,
      indexIdx,
      registryIdx,
    );
    const delIdx = events.indexOf('del:stations/old.json');
    const manifestIdx = events.indexOf('put:manifest.json');

    expect(dataIdxMax).toBeLessThan(backupIdx);
    expect(backupIdx).toBeLessThan(pointerIdxMin);
    expect(clientIndexIdx).toBeLessThan(feedStateIdx);
    expect(feedStateIdx).toBeLessThan(geoIndexIdx);
    expect(geoIndexIdx).toBeLessThan(indexIdx);
    expect(indexIdx).toBeLessThan(registryIdx);
    expect(pointerIdxMax).toBeLessThan(metaIdx);
    expect(metaIdx).toBeLessThan(delIdx);
    expect(delIdx).toBeLessThan(manifestIdx);
    expect(manifestIdx).toBe(events.length - 1);
    expect(events.some((ev) => ev.startsWith('del:registry-history/'))).toBe(
      false,
    );
  });
});
