import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {
  AgenciesDirectoryData,
  ChangelogData,
  EntityIndex,
  GeoIndex,
  SiteIndex,
} from '../src/core/types.js';
import type * as edgeStorageModule from '../src/data/edge-storage.js';
import {
  buildSampleLineAgencies,
  buildSampleLineEntityIndex,
  buildSampleLineFixture,
  spyOnLazyWasm,
} from './lazy-wasm-fixtures.js';

const AGENCY_ID = createEphemeralTestEntityId();
const LINE_ID = createEphemeralTestEntityId();
const EPOCH = '2026-12-09T00:00:00.000Z';

const requestedJsonKeys = vi.hoisted(() => [] as string[]);
const storageState = vi.hoisted(() => ({
  index: null as SiteIndex | null,
  entityIndex: null as EntityIndex | null,
  agencies: null as AgenciesDirectoryData | null,
  feedState: null as edgeStorageModule.EdgeFeedState | null,
  changelog: null as ChangelogData | null,
  geoIndex: null as GeoIndex | null,
  jsonMap: new Map<string, unknown>(),
  bytesMap: new Map<string, Uint8Array>(),
}));

vi.mock('cloudflare:workers', () => ({env: {}}));
vi.mock('../src/data/edge-storage.js', async () => {
  const {createEdgeStorageMock} = await import('./edge-storage-mock.js');
  const mock = createEdgeStorageMock(storageState);
  return {
    ...mock,
    loadEdgeJson: async <T>(r: Request, rel: string): Promise<T | null> => {
      requestedJsonKeys.push(rel);
      return (await mock.loadEdgeJson(r, rel)) as T | null;
    },
    resolveEdgeSnapshotEpoch: async () => storageState.index?.generatedAt ?? '',
  };
});

function callRoute(
  handler: (ctx: never) => Promise<Response>,
  url: string,
  params: Record<string, string>,
): Promise<Response> {
  return handler({
    request: new Request(url),
    params,
    url: new URL(url),
  } as never);
}

describe('Line API lazy WASM error handling (Issue #362)', () => {
  const shards = new Set<string>();
  const lineFixture = buildSampleLineFixture(LINE_ID, AGENCY_ID);
  let spy: ReturnType<typeof spyOnLazyWasm>;

  beforeEach(() => {
    spy = spyOnLazyWasm({
      station: null,
      trip: null,
      line: lineFixture,
      shards,
    });
    storageState.index = {
      generatedAt: EPOCH,
      specVersion: '0.4',
      stations: [],
      featuredTrips: [],
    };
    storageState.entityIndex = buildSampleLineEntityIndex(AGENCY_ID, LINE_ID);
    storageState.agencies = buildSampleLineAgencies(AGENCY_ID, EPOCH);
    storageState.jsonMap.set(`lines/${LINE_ID}.json`, lineFixture);
    requestedJsonKeys.length = 0;
  });

  afterEach(() => {
    spy.mockRestore();
    shards.clear();
    storageState.index = null;
    storageState.entityIndex = null;
    storageState.agencies = null;
    storageState.jsonMap.clear();
    storageState.bytesMap.clear();
  });

  it('returns 400 on traversal or invalid path parameters', async () => {
    const lineApi = await import('../src/pages/api/v1/line/[lineId].js');
    const linePairApi =
      await import('../src/pages/api/v1/line/[feedId]/[lineSlug].js');

    const badId = await callRoute(
      lineApi.GET as never,
      'https://waitgrade.org/api/v1/line/..%2Fsecret',
      {lineId: '../secret'},
    );
    expect(badId.status).toBe(400);

    const badPair = await callRoute(
      linePairApi.GET as never,
      'https://waitgrade.org/api/v1/line/caltrain/..',
      {feedId: 'caltrain', lineSlug: '..'},
    );
    expect(badPair.status).toBe(400);
  });

  it('returns 404 for an unknown line identifier', async () => {
    const lineApi = await import('../src/pages/api/v1/line/[lineId].js');
    const missing = await callRoute(
      lineApi.GET as never,
      'https://waitgrade.org/api/v1/line/unknown-line',
      {lineId: 'unknown-line'},
    );
    expect(missing.status).toBe(404);
  });

  it('returns 404 without reading lines/*.json when shard is missing in production mode', async () => {
    const lineApi = await import('../src/pages/api/v1/line/[lineId].js');
    const missingShard = await callRoute(
      lineApi.GET as never,
      `https://waitgrade.org/api/v1/line/${LINE_ID}`,
      {lineId: LINE_ID},
    );
    expect(missingShard.status).toBe(404);
    expect(requestedJsonKeys.filter((k) => k.startsWith('lines/'))).toEqual([]);
  });

  it('returns 503 when snapshot metadata is unavailable', async () => {
    const lineApi = await import('../src/pages/api/v1/line/[lineId].js');
    storageState.index = null;
    const unavailable = await callRoute(
      lineApi.GET as never,
      `https://waitgrade.org/api/v1/line/${LINE_ID}`,
      {lineId: LINE_ID},
    );
    expect(unavailable.status).toBe(503);
  });
});
