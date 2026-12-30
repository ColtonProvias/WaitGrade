import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  parseFeedStateJson,
  serializeFeedStateJson,
} from '../scripts/feed-state.js';
import {
  buildNextFeedStateFile,
  computeCompilerSourceSha256,
  computeRegionConfigSha256Map,
} from '../scripts/refresh-feeds-state.js';
import {SPEC_VERSION} from '../src/core/constants.js';

function withTempDir(prefix: string, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    run(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

describe('changelog trigger state digests', () => {
  it('round-trips compilerSha256 and sorted regionConfigSha256 in feed-state JSON', () => {
    const raw = serializeFeedStateJson({
      specVersion: '0.4',
      compilerSha256: 'abc123',
      regionConfigSha256: {nyc: 'n1', 'bay-area': 'b1'},
      feeds: {},
    });

    const parsed = parseFeedStateJson(raw);

    expect(parsed.compilerSha256).toBe('abc123');
    expect(parsed.regionConfigSha256).toEqual({'bay-area': 'b1', nyc: 'n1'});
    expect(Object.keys(parsed.regionConfigSha256 ?? {})).toEqual([
      'bay-area',
      'nyc',
    ]);
  });

  it('ignores non-compiler UI source edits in computeCompilerSourceSha256', () => {
    withTempDir('wg-comp-hash-', (dir) => {
      mkdirSync(join(dir, 'crates/waitgrade-core/src'), {recursive: true});
      mkdirSync(join(dir, 'src/styles'), {recursive: true});
      writeFileSync(join(dir, 'crates/waitgrade-core/src/lib.rs'), 'fn a() {}');
      writeFileSync(join(dir, 'src/styles/app.css'), 'body { color: red; }');
      const before = computeCompilerSourceSha256(dir);

      writeFileSync(join(dir, 'src/styles/app.css'), 'body { color: blue; }');
      const afterUiEdit = computeCompilerSourceSha256(dir);

      expect(afterUiEdit).toBe(before);
    });
  });

  it('changes computeCompilerSourceSha256 when compiler source changes', () => {
    withTempDir('wg-comp-hash-', (dir) => {
      mkdirSync(join(dir, 'crates/waitgrade-core/src'), {recursive: true});
      writeFileSync(join(dir, 'crates/waitgrade-core/src/lib.rs'), 'fn a() {}');
      const before = computeCompilerSourceSha256(dir);

      writeFileSync(join(dir, 'crates/waitgrade-core/src/lib.rs'), 'fn b() {}');
      const afterCoreEdit = computeCompilerSourceSha256(dir);

      expect(afterCoreEdit).not.toBe(before);
    });
  });

  it('excludes co-located test files from computeCompilerSourceSha256', () => {
    withTempDir('wg-comp-hash-', (dir) => {
      mkdirSync(join(dir, 'crates/waitgrade-wasm/src'), {recursive: true});
      mkdirSync(join(dir, 'schemas'), {recursive: true});
      writeFileSync(
        join(dir, 'crates/waitgrade-wasm/src/lib.rs'),
        'fn lib() {}',
      );
      writeFileSync(
        join(dir, 'crates/waitgrade-wasm/src/alloc_gate_tests.rs'),
        'fn t1() {}',
      );
      writeFileSync(join(dir, 'schemas/validate_capnp_test.sh'), 'echo 1');
      const before = computeCompilerSourceSha256(dir);

      writeFileSync(
        join(dir, 'crates/waitgrade-wasm/src/alloc_gate_tests.rs'),
        'fn t2() {}',
      );
      writeFileSync(join(dir, 'schemas/validate_capnp_test.sh'), 'echo 2');
      const afterTestEdits = computeCompilerSourceSha256(dir);

      expect(afterTestEdits).toBe(before);
    });
  });

  it('isolates region config digests when an unrelated region or transfer changes', () => {
    const baseCfg = {
      feeds: [
        {id: 'bart', region: 'bay-area'},
        {id: 'mta-subway', region: 'nyc'},
      ],
      regions: [
        {region: 'bay-area', crosswalks: [], featuredTrips: []},
        {region: 'nyc', crosswalks: [], featuredTrips: []},
      ],
      transfers: [
        {
          fromFeed: 'bart',
          fromStopId: 'A',
          toFeed: 'bart',
          toStopId: 'B',
          walkMin: 2,
          kind: 'same-complex' as const,
        },
      ],
    };
    const before = computeRegionConfigSha256Map(baseCfg);

    const afterBayTransferEdit = computeRegionConfigSha256Map({
      ...baseCfg,
      transfers: [{...baseCfg.transfers[0], walkMin: 5}],
    });

    expect(afterBayTransferEdit['bay-area']).not.toBe(before['bay-area']);
    expect(afterBayTransferEdit.nyc).toBe(before.nyc);
  });

  it('keeps region config digests invariant under transfer reordering', () => {
    const transferA = {
      fromFeed: 'bart',
      fromStopId: 'A',
      toFeed: 'bart',
      toStopId: 'B',
      walkMin: 2,
      kind: 'same-complex' as const,
    };
    const transferB = {
      fromFeed: 'bart',
      fromStopId: 'C',
      toFeed: 'bart',
      toStopId: 'D',
      walkMin: 4,
      kind: 'same-complex' as const,
    };
    const baseCfg = {
      feeds: [{id: 'bart', region: 'bay-area'}],
      regions: [{region: 'bay-area', crosswalks: [], featuredTrips: []}],
    };
    const forward = computeRegionConfigSha256Map({
      ...baseCfg,
      transfers: [transferA, transferB],
    });

    const reversed = computeRegionConfigSha256Map({
      ...baseCfg,
      transfers: [transferB, transferA],
    });

    expect(reversed['bay-area']).toBe(forward['bay-area']);
  });

  it('builds a sorted FeedStateFile with global, compiler, and region digests', () => {
    withTempDir('wg-next-state-', (dir) => {
      mkdirSync(join(dir, 'crates/waitgrade-core/src'), {recursive: true});
      writeFileSync(join(dir, 'crates/waitgrade-core/src/lib.rs'), 'fn a() {}');
      const cfg = {
        feeds: [
          {id: 'bart', region: 'bay-area'},
          {id: 'mta-subway', region: 'nyc'},
        ],
        regions: [
          {region: 'nyc', crosswalks: [], featuredTrips: []},
          {region: 'bay-area', crosswalks: [], featuredTrips: []},
        ],
        transfers: [],
      };
      const feeds = {
        'mta-subway': {
          zipSha256: 'z2',
          configSha256: 'c2',
          bytes: 100,
          checkedAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
          status: 'ok' as const,
        },
        bart: {
          zipSha256: 'z1',
          configSha256: 'c1',
          bytes: 100,
          checkedAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
          status: 'ok' as const,
        },
      };

      const nextState = buildNextFeedStateFile(cfg, feeds, dir);

      expect(nextState.specVersion).toBe(SPEC_VERSION);
      expect(nextState.configSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(nextState.compilerSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(Object.keys(nextState.regionConfigSha256 ?? {})).toEqual([
        'bay-area',
        'nyc',
      ]);
      expect(Object.keys(nextState.feeds)).toEqual(['bart', 'mta-subway']);
    });
  });
});
