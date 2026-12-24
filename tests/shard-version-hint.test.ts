import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  WasmShardEvaluator,
  withShardVersionHint,
} from '../src/core/wasm-evaluator.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const WASM_PATH = join(REPO_ROOT, 'src', 'core', 'wasm', 'waitgrade_wasm.wasm');

// A minimal FeedScheduleShard with only `schemaVersion = 2` set (136 bytes), made with
// `echo '(schemaVersion = 2)' | capnp encode schemas/schedule_shard.capnp FeedScheduleShard`.
const V2_SHARD_BASE64 =
  'AAAAABAAAAAAAAAAAgANAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

describe('withShardVersionHint', () => {
  it('adds a rebuild hint to schema version mismatches', () => {
    const hinted = withShardVersionHint(
      'bart',
      'unsupported shard schemaVersion 2',
    );
    expect(hinted).toMatch(
      /^unsupported shard schemaVersion 2 in shard 'bart'\. /,
    );
    expect(hinted).toContain('npm run compile:shards');
    expect(hinted).toContain('redeploy the Worker if the shards are newer');
  });

  it.each([
    "failed to parse Cap'n Proto message: truncated",
    'loadShard(bart) failed',
    'unsupported shard schemaVersion 2 extra',
  ])('leaves other errors unchanged: %s', (message) => {
    expect(withShardVersionHint('bart', message)).toBe(message);
  });
});

describe('WasmShardEvaluator.loadShard with an older shard', () => {
  it('throws the hinted message from the real WASM error', async () => {
    const evaluator = await WasmShardEvaluator.fromBytes(
      new Uint8Array(readFileSync(WASM_PATH)),
    );
    const v2Shard = new Uint8Array(Buffer.from(V2_SHARD_BASE64, 'base64'));
    expect(() => evaluator.loadShard('bart', v2Shard)).toThrow(
      /^unsupported shard schemaVersion 2 in shard 'bart'\. .*npm run compile:shards/,
    );
    expect(evaluator.hasShard('bart')).toBe(false);
  });
});
