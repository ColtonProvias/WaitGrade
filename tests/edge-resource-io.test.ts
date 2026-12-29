import {beforeEach, describe, expect, it, vi} from 'vitest';

const mockEnv: {
  DATA_BUCKET?: {get: ReturnType<typeof vi.fn>};
  ASSETS?: {fetch: ReturnType<typeof vi.fn>};
} = {};

vi.mock('cloudflare:workers', () => ({env: mockEnv}));

const {createKeyedLoader, createSingletonLoader, loadEdgeBytes} =
  await import('../src/data/edge-resource-io.js');

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function makeR2Json(data: unknown) {
  return {
    json: async () => data,
    arrayBuffer: async () => new Uint8Array().buffer,
  };
}

function makeR2Bytes(bytes: number[]) {
  return {
    json: async () => ({}),
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  };
}

const passAllSchema = {
  safeParse: () => ({success: true}),
};

describe('loadEdgeBytes request isolation', () => {
  beforeEach(() => {
    delete mockEnv.DATA_BUCKET;
    delete mockEnv.ASSETS;
    vi.restoreAllMocks();
  });

  it('runs concurrent reads independently when one request errors and falls back to ASSETS', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reqADef = createDeferred<ReturnType<typeof makeR2Bytes> | null>();
    const reqBDef = createDeferred<ReturnType<typeof makeR2Bytes> | null>();
    const reqA = new Request('https://waitgrade.org/a');
    const reqB = new Request('https://waitgrade.org/b');
    let callCount = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        callCount += 1;
        return callCount === 1 ? reqADef.promise : reqBDef.promise;
      }),
    };
    mockEnv.ASSETS = {
      fetch: vi.fn(
        async () => new Response(new Uint8Array([9, 8]), {status: 200}),
      ),
    };

    const pA = loadEdgeBytes(reqA, 'public/blob.bin');
    const pB = loadEdgeBytes(reqB, 'public/blob.bin');

    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);

    reqADef.reject(new Error('r2 aborted for A'));
    reqBDef.resolve(makeR2Bytes([1, 2, 3]));

    const [resA, resB] = await Promise.all([pA, pB]);
    expect(resA).toEqual(new Uint8Array([9, 8]));
    expect(resB).toEqual(new Uint8Array([1, 2, 3]));
    expect(mockEnv.ASSETS.fetch).toHaveBeenCalledTimes(1);
    expect(errLog).toHaveBeenCalledTimes(1);
  });

  it('does not share a failing read across concurrent private-path requests', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reqADef = createDeferred<ReturnType<typeof makeR2Bytes> | null>();
    const reqBDef = createDeferred<ReturnType<typeof makeR2Bytes> | null>();
    let callCount = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        callCount += 1;
        return callCount === 1 ? reqADef.promise : reqBDef.promise;
      }),
    };

    const pA = loadEdgeBytes(
      new Request('https://waitgrade.org/a'),
      'feeds/demo.schedule.capnp.bin',
    );
    const pB = loadEdgeBytes(
      new Request('https://waitgrade.org/b'),
      'feeds/demo.schedule.capnp.bin',
    );

    reqADef.reject(new Error('r2 failure for A'));
    reqBDef.resolve(makeR2Bytes([4, 5]));

    const [resA, resB] = await Promise.all([pA, pB]);
    expect(resA).toBeNull();
    expect(resB).toEqual(new Uint8Array([4, 5]));
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
    expect(errLog).toHaveBeenCalledTimes(1);
  });
});

describe('createSingletonLoader request isolation and generation guard', () => {
  beforeEach(() => {
    delete mockEnv.DATA_BUCKET;
    delete mockEnv.ASSETS;
    vi.restoreAllMocks();
  });

  it('isolates concurrent cold requests and serves warm requests from TTL cache', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reqADef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const reqBDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    let calls = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        calls += 1;
        return calls === 1 ? reqADef.promise : reqBDef.promise;
      }),
    };

    const loader = createSingletonLoader<{v: string}>(
      'meta.json',
      passAllSchema,
    );
    const pA = loader.loadValue(new Request('https://waitgrade.org/a'));
    const pB = loader.loadValue(new Request('https://waitgrade.org/b'));

    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);

    reqADef.reject(new Error('transient A failure'));
    reqBDef.resolve(makeR2Json({v: 'ok'}));

    expect(await pA).toBeNull();
    expect(await pB).toEqual({v: 'ok'});
    expect(errLog).toHaveBeenCalledTimes(1);

    const warm = await loader.loadValue(
      new Request('https://waitgrade.org/warm'),
    );
    expect(warm).toEqual({v: 'ok'});
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
  });

  it('prevents stale pre-reset resolutions from overwriting cache or firing onLoad', async () => {
    const staleDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const freshDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const onLoad = vi.fn();
    let calls = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        calls += 1;
        return calls === 1 ? staleDef.promise : freshDef.promise;
      }),
    };

    const loader = createSingletonLoader<{v: string}>(
      'meta.json',
      passAllSchema,
      {onLoad},
    );

    const pStale = loader.loadValue(new Request('https://waitgrade.org/stale'));
    loader.reset();

    const pFresh = loader.loadValue(new Request('https://waitgrade.org/fresh'));
    freshDef.resolve(makeR2Json({v: 'new'}));
    expect(await pFresh).toEqual({v: 'new'});
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onLoad).toHaveBeenCalledWith({v: 'new'});

    staleDef.resolve(makeR2Json({v: 'old'}));
    expect(await pStale).toEqual({v: 'old'});
    expect(onLoad).toHaveBeenCalledTimes(1);

    const warm = await loader.loadValue(
      new Request('https://waitgrade.org/warm'),
    );
    expect(warm).toEqual({v: 'new'});
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
  });

  it('does not repopulate cache after reset when no newer load ran yet', async () => {
    const staleDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const onLoad = vi.fn();
    let calls = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        calls += 1;
        return calls === 1
          ? staleDef.promise
          : Promise.resolve(makeR2Json({v: 'after-reset'}));
      }),
    };

    const loader = createSingletonLoader<{v: string}>(
      'meta.json',
      passAllSchema,
      {onLoad},
    );

    const pStale = loader.loadValue(new Request('https://waitgrade.org/stale'));
    loader.reset();
    staleDef.resolve(makeR2Json({v: 'old'}));
    expect(await pStale).toEqual({v: 'old'});
    expect(onLoad).not.toHaveBeenCalled();

    const next = await loader.loadValue(
      new Request('https://waitgrade.org/next'),
    );
    expect(next).toEqual({v: 'after-reset'});
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onLoad).toHaveBeenCalledWith({v: 'after-reset'});
  });
});

describe('createKeyedLoader request isolation and generation guard', () => {
  beforeEach(() => {
    delete mockEnv.DATA_BUCKET;
    delete mockEnv.ASSETS;
    vi.restoreAllMocks();
  });

  it('isolates concurrent cold requests and hits TTL cache when warm', async () => {
    const errLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reqADef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const reqBDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    let calls = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        calls += 1;
        return calls === 1 ? reqADef.promise : reqBDef.promise;
      }),
    };

    const loader = createKeyedLoader<{id: string}>({
      pathForKey: (k) => `ids/${k}.json`,
      schema: passAllSchema,
      validateKey: (k) => /^[0-9a-f]{2}$/.test(k),
      maxEntries: 4,
    });

    const pA = loader.load(new Request('https://waitgrade.org/a'), '0a');
    const pB = loader.load(new Request('https://waitgrade.org/b'), '0a');
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);

    reqADef.reject(new Error('r2 read failed for A'));
    reqBDef.resolve(makeR2Json({id: 'fresh'}));

    expect(await pA).toBeNull();
    expect(await pB).toEqual({id: 'fresh'});
    expect(errLog).toHaveBeenCalledTimes(1);

    expect(
      await loader.load(new Request('https://waitgrade.org/warm'), '0a'),
    ).toEqual({id: 'fresh'});
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
  });

  it('blocks stale pre-reset resolutions from overwriting cache entries', async () => {
    const staleDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    const freshDef = createDeferred<ReturnType<typeof makeR2Json> | null>();
    let calls = 0;

    mockEnv.DATA_BUCKET = {
      get: vi.fn(() => {
        calls += 1;
        return calls === 1 ? staleDef.promise : freshDef.promise;
      }),
    };

    const loader = createKeyedLoader<{id: string}>({
      pathForKey: (k) => `ids/${k}.json`,
      schema: passAllSchema,
      validateKey: (k) => /^[0-9a-f]{2}$/.test(k),
      maxEntries: 4,
    });

    const pStale = loader.load(
      new Request('https://waitgrade.org/stale'),
      '0b',
    );
    loader.reset();

    const pFresh = loader.load(
      new Request('https://waitgrade.org/fresh'),
      '0b',
    );
    freshDef.resolve(makeR2Json({id: 'new'}));
    expect(await pFresh).toEqual({id: 'new'});

    staleDef.resolve(makeR2Json({id: 'old'}));
    expect(await pStale).toEqual({id: 'old'});

    expect(
      await loader.load(new Request('https://waitgrade.org/warm'), '0b'),
    ).toEqual({id: 'new'});
    expect(mockEnv.DATA_BUCKET.get).toHaveBeenCalledTimes(2);
  });
});
