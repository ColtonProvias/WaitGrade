import {beforeEach, describe, expect, it, vi} from 'vitest';

const mockEnv: {
  DATA_BUCKET?: {get: ReturnType<typeof vi.fn>};
  ASSETS?: {fetch: ReturnType<typeof vi.fn>};
} = {};

vi.mock('cloudflare:workers', () => ({env: mockEnv}));

const {isPrivateR2OnlyRelPath, loadEdgeBytes, loadEdgeJson} =
  await import('../src/data/edge-resource-io.js');

const REQ = new Request('https://waitgrade.org/');

describe('isPrivateR2OnlyRelPath', () => {
  it('classifies private R2-only paths accurately', () => {
    expect(isPrivateR2OnlyRelPath('index.json')).toBe(true);
    expect(isPrivateR2OnlyRelPath('INDEX.JSON')).toBe(true);
    expect(isPrivateR2OnlyRelPath('registry.capnp.bin')).toBe(true);
    expect(isPrivateR2OnlyRelPath('transfers.capnp.bin')).toBe(true);
    expect(isPrivateR2OnlyRelPath('feeds/caltrain.schedule.capnp.bin')).toBe(
      true,
    );
    expect(isPrivateR2OnlyRelPath('FEEDS/CALTRAIN.SCHEDULE.CAPNP.BIN')).toBe(
      true,
    );
    expect(isPrivateR2OnlyRelPath('transfers/bay-area.capnp.bin')).toBe(true);
    expect(isPrivateR2OnlyRelPath('stray/custom.CAPNP.BIN')).toBe(true);
    expect(isPrivateR2OnlyRelPath('client-index.json')).toBe(false);
    expect(isPrivateR2OnlyRelPath('agencies.json')).toBe(false);
    expect(isPrivateR2OnlyRelPath('geo/index.json')).toBe(false);
  });
});

describe('private R2-only artifact isolation', () => {
  beforeEach(() => {
    delete mockEnv.DATA_BUCKET;
    delete mockEnv.ASSETS;
    vi.restoreAllMocks();
  });

  it('reads private artifacts from DATA_BUCKET when present', async () => {
    const get = vi.fn(async () => ({
      json: async () => ({ok: true}),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }));
    const fetchAsset = vi.fn();
    mockEnv.DATA_BUCKET = {get};
    mockEnv.ASSETS = {fetch: fetchAsset};

    expect(await loadEdgeJson(REQ, 'index.json')).toEqual({ok: true});
    expect(await loadEdgeBytes(REQ, 'registry.capnp.bin')).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(get).toHaveBeenNthCalledWith(1, 'v1/index.json');
    expect(get).toHaveBeenNthCalledWith(2, 'v1/registry.capnp.bin');
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it('refuses ASSETS fallback for private paths when DATA_BUCKET is absent', async () => {
    const fetchAsset = vi.fn(async () => new Response('leaked', {status: 200}));
    mockEnv.ASSETS = {fetch: fetchAsset};

    for (const rel of [
      'index.json',
      'registry.capnp.bin',
      'feeds/caltrain.schedule.capnp.bin',
      'transfers/bay-area.capnp.bin',
    ]) {
      expect(await loadEdgeBytes(REQ, rel)).toBeNull();
    }
    expect(await loadEdgeJson(REQ, 'index.json')).toBeNull();
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it('refuses ASSETS fallback for private paths when DATA_BUCKET errors', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchAsset = vi.fn(async () => new Response('leaked', {status: 200}));
    mockEnv.DATA_BUCKET = {
      get: vi.fn(async () => {
        throw new Error('r2 down');
      }),
    };
    mockEnv.ASSETS = {fetch: fetchAsset};

    expect(
      await loadEdgeBytes(REQ, 'feeds/caltrain.schedule.capnp.bin'),
    ).toBeNull();
    expect(await loadEdgeJson(REQ, 'index.json')).toBeNull();
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(errLog).toHaveBeenCalled();
  });

  it('allows ASSETS fallback for public paths such as client-index.json', async () => {
    const fetchAsset = vi.fn(
      async () =>
        new Response(JSON.stringify({totalStationCount: 1}), {
          status: 200,
          headers: {'content-type': 'application/json'},
        }),
    );
    mockEnv.ASSETS = {fetch: fetchAsset};

    expect(await loadEdgeJson(REQ, 'client-index.json')).toEqual({
      totalStationCount: 1,
    });
    expect(fetchAsset).toHaveBeenCalledTimes(1);
  });
});
