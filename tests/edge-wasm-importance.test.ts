import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createEphemeralTestEntityId} from '../src/core/ids.js';
import type {SiteIndex, StationHubSnapshot} from '../src/core/types.js';
import type {
  ShardSchemaVersionError as ShardSchemaVersionErrorType,
  WasmShardEvaluator,
  WasmStationImportanceEntry,
} from '../src/core/wasm-evaluator.js';
import {buildSampleStationFixture} from './lazy-wasm-fixtures.js';

type ImportanceMap = Record<string, WasmStationImportanceEntry>;

const SAMPLE_IMPORTANCE: ImportanceMap = {
  hub: {isFeatured: true, serviceCount: 3},
};

function createStatefulEvaluator(opts?: {
  throwOnShard?: string;
  SchemaErrorCtor?: typeof ShardSchemaVersionErrorType;
  onEvaluateHub?: (importance: ImportanceMap | null) => StationHubSnapshot;
}) {
  const shards = new Set<string>();
  let importance: ImportanceMap | null = null;
  let throwNextShard = opts?.throwOnShard ?? null;
  const setStationImportance = vi.fn((next: ImportanceMap) => {
    importance = next;
  });
  const clearShards = vi.fn(() => {
    shards.clear();
    importance = null;
  });
  const evaluator = {
    assertSnapshotCompatible: vi.fn(),
    supportedShardSchemaVersion: vi.fn(() => 3),
    supportedTransferGraphSchemaVersion: vi.fn(() => 2),
    clearShards,
    hasShard: vi.fn((id: string) => shards.has(id)),
    loadShard: vi.fn((id: string) => {
      if (throwNextShard && id === throwNextShard && opts?.SchemaErrorCtor) {
        throwNextShard = null;
        throw new opts.SchemaErrorCtor(
          'shard',
          'unsupported shard schemaVersion 99',
          id,
        );
      }
      shards.add(id);
    }),
    hasTransferGraphRegion: vi.fn(() => false),
    loadTransferGraphRegion: vi.fn(),
    hasTransferGraph: vi.fn(() => false),
    loadTransferGraph: vi.fn(),
    setStationImportance,
    evaluateStationHub: vi.fn(() => {
      if (opts?.onEvaluateHub) {
        return opts.onEvaluateHub(importance);
      }
      return null;
    }),
  };
  return {
    evaluator: evaluator as unknown as WasmShardEvaluator,
    spies: evaluator,
    getImportance: () => importance,
  };
}

const loadEdgeBytesMock =
  vi.fn<(request: Request, relPath: string) => Promise<Uint8Array | null>>();
const loadEdgeMetaWithTimeMock = vi.fn<
  (request: Request) => Promise<{
    value: {
      schemaVersion: number;
      transferGraphSchemaVersion: number;
      stationImportance?: ImportanceMap;
    };
    loadedAt: number;
    epoch: string;
  } | null>
>();
const resolveEdgeStationContextMock = vi.fn<
  (
    request: Request,
    stationSlug: string,
  ) => Promise<{
    station: SiteIndex['stations'][number];
    loadedAt: number;
    importance: ImportanceMap;
  } | null>
>();

async function importFreshModules(
  evaluatorFactory?: (
    SchemaErrorCtor: typeof ShardSchemaVersionErrorType,
  ) => ReturnType<typeof createStatefulEvaluator>,
) {
  vi.resetModules();
  vi.doMock('cloudflare:workers', () => ({env: {}}));
  vi.doMock('../src/core/wasm/waitgrade_wasm.wasm', () => ({default: {}}));
  const wasmMod = await import('../src/core/wasm-evaluator.js');
  const created = evaluatorFactory
    ? evaluatorFactory(wasmMod.ShardSchemaVersionError)
    : null;
  if (created) {
    vi.spyOn(wasmMod.WasmShardEvaluator, 'fromModule').mockResolvedValue(
      created.evaluator,
    );
  }
  vi.doMock('../src/data/edge-storage.js', () => ({
    ISOLATE_TTL_MS: 5 * 60 * 1000,
    isFixtureSnapshotsEnabled: () => false,
    loadEdgeBytes: loadEdgeBytesMock,
    loadEdgeJson: vi.fn(async () => null),
    loadEdgeMetaWithTime: loadEdgeMetaWithTimeMock,
    resolveEdgeAgencyId: vi.fn(async (_r: Request, id: string) => id),
    resolveEdgeStationContext: resolveEdgeStationContextMock,
    resolveEdgeStationPair: vi.fn(async () => [null, null]),
    resolveEdgeTripContext: vi.fn(async () => null),
  }));
  const loader = await import('../src/data/edge-wasm-loader.js');
  const edge = await import('../src/data/edge.js');
  return {
    loader,
    edge,
    SchemaErrorCtor: wasmMod.ShardSchemaVersionError,
    created,
  };
}

describe('syncWasmStationImportance memoization and reset (#187)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    loadEdgeBytesMock.mockReset();
    loadEdgeMetaWithTimeMock.mockReset();
    resolveEdgeStationContextMock.mockReset();
    loadEdgeBytesMock.mockResolvedValue(new Uint8Array([1, 2, 3]));
    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 3, transferGraphSchemaVersion: 2},
      loadedAt: 1_700_000_000_000,
      epoch: 'epoch-1',
    });
  });

  it('memoizes repeated calls for the same evaluator instance and loadedAt > 0', async () => {
    const {loader} = await importFreshModules();
    const {evaluator, spies} = createStatefulEvaluator();

    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 1000);
    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 1000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(1);

    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 2000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
  });

  it('never memoizes loadedAt === 0 fallback metadata', async () => {
    const {loader} = await importFreshModules();
    const {evaluator, spies} = createStatefulEvaluator();

    loader.syncWasmStationImportance(evaluator, {}, 0);
    loader.syncWasmStationImportance(evaluator, {}, 0);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
  });

  it('re-syncs with identical loadedAt after ShardSchemaVersionError resets caches', async () => {
    const {loader, SchemaErrorCtor} = await importFreshModules();
    const {evaluator, spies, getImportance} = createStatefulEvaluator({
      throwOnShard: 'bad-feed',
      SchemaErrorCtor,
    });
    const req = new Request('https://waitgrade.org/test');

    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 5000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(1);

    const loaded = await loader.ensureWasmShardLoaded(
      req,
      evaluator,
      'bad-feed',
    );
    expect(loaded).toBe(false);
    expect(spies.clearShards).toHaveBeenCalledTimes(1);
    expect(getImportance()).toBeNull();

    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 5000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
    expect(getImportance()).toEqual(SAMPLE_IMPORTANCE);
  });

  it('re-syncs with identical loadedAt after snapshot epoch advance resets caches', async () => {
    const {loader} = await importFreshModules();
    const {evaluator, spies, getImportance} = createStatefulEvaluator();
    const req = new Request('https://waitgrade.org/test');

    expect(await loader.ensureWasmShardLoaded(req, evaluator, 'caltrain')).toBe(
      true,
    );
    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 5000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(1);

    loadEdgeMetaWithTimeMock.mockResolvedValue({
      value: {schemaVersion: 3, transferGraphSchemaVersion: 2},
      loadedAt: 5000,
      epoch: 'epoch-2',
    });
    expect(await loader.ensureWasmShardLoaded(req, evaluator, 'caltrain')).toBe(
      true,
    );
    expect(spies.clearShards).toHaveBeenCalledTimes(1);
    expect(getImportance()).toBeNull();

    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 5000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
    expect(getImportance()).toEqual(SAMPLE_IMPORTANCE);
  });

  it('does not memoize when setStationImportance throws', async () => {
    const {loader} = await importFreshModules();
    const {evaluator, spies} = createStatefulEvaluator();
    spies.setStationImportance.mockImplementationOnce(() => {
      throw new Error('wasm trap');
    });

    expect(() =>
      loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 7000),
    ).toThrow('wasm trap');
    loader.syncWasmStationImportance(evaluator, SAMPLE_IMPORTANCE, 7000);
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
  });

  it('re-syncs when a different evaluator instance receives the same loadedAt', async () => {
    const {loader} = await importFreshModules();
    const first = createStatefulEvaluator();
    const second = createStatefulEvaluator();

    loader.syncWasmStationImportance(first.evaluator, SAMPLE_IMPORTANCE, 9000);
    loader.syncWasmStationImportance(second.evaluator, SAMPLE_IMPORTANCE, 9000);

    expect(first.spies.setStationImportance).toHaveBeenCalledTimes(1);
    expect(second.spies.setStationImportance).toHaveBeenCalledTimes(1);
  });

  it('re-syncs importance inside resolveOrEvaluateStationEdge after schema-error reset with unchanged loadedAt', async () => {
    const stationId = createEphemeralTestEntityId();
    const badStationId = createEphemeralTestEntityId();
    const fixture = buildSampleStationFixture(stationId);
    const observedImportances: Array<ImportanceMap | null> = [];
    const {edge, created} = await importFreshModules((SchemaErrorCtor) =>
      createStatefulEvaluator({
        throwOnShard: 'bad-feed',
        SchemaErrorCtor,
        onEvaluateHub: (imp) => {
          expect(imp).not.toBeNull();
          observedImportances.push(imp);
          return fixture;
        },
      }),
    );
    if (!created) {
      throw new Error('expected stateful evaluator');
    }
    const {spies} = created;
    const req = new Request('https://waitgrade.org/station');
    const fixedLoadedAt = 1_700_000_000_000;

    const goodStation: SiteIndex['stations'][number] = {
      code: 'CTB',
      slug: stationId,
      name: 'Burlingame',
      city: 'Burlingame',
      citySlug: 'burlingame-ca',
      location: 'Burlingame, CA',
      services: ['Caltrain'],
      modes: ['RAIL'],
      destinationCount: 1,
      weekdayTrips: 60,
      feeds: ['caltrain'],
      feedStops: {caltrain: 'burlingame'},
      isFeatured: true,
    };
    const badStation: SiteIndex['stations'][number] = {
      ...goodStation,
      code: 'BAD',
      slug: badStationId,
      feeds: ['bad-feed'],
      feedStops: {'bad-feed': 'bad-stop'},
    };

    resolveEdgeStationContextMock.mockImplementation(async (_r, slug) => ({
      station: slug === badStationId ? badStation : goodStation,
      loadedAt: fixedLoadedAt,
      importance: SAMPLE_IMPORTANCE,
    }));

    expect(await edge.resolveOrEvaluateStationEdge(req, stationId)).toEqual(
      fixture,
    );
    expect(spies.setStationImportance).toHaveBeenCalledTimes(1);

    expect(await edge.resolveOrEvaluateStationEdge(req, stationId)).toEqual(
      fixture,
    );
    expect(spies.setStationImportance).toHaveBeenCalledTimes(1);

    expect(
      await edge.resolveOrEvaluateStationEdge(req, badStationId),
    ).toBeNull();
    expect(spies.clearShards).toHaveBeenCalledTimes(1);

    expect(await edge.resolveOrEvaluateStationEdge(req, stationId)).toEqual(
      fixture,
    );
    expect(spies.setStationImportance).toHaveBeenCalledTimes(2);
    expect(observedImportances).toEqual([
      SAMPLE_IMPORTANCE,
      SAMPLE_IMPORTANCE,
      SAMPLE_IMPORTANCE,
    ]);
  });
});
