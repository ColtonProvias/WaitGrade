import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {GEO_PLACES_MAX_BYTES as GAZETTEER_GEO_PLACES_MAX_BYTES} from './build-geo-gazetteer.js';
import {REPO_ROOT} from './lib/cli-utils.js';
import {MAX_META_JSON_BYTES} from './publish-r2-registry.js';
import * as snapshotCaps from './snapshot-caps.js';

const RUST_CAP_FILES = [
  'tools/gtfs-compiler/src/snapshot_caps.rs',
  'tools/gtfs-compiler/src/id_buckets.rs',
] as const;

const TS_CAPS_FILE = 'scripts/snapshot-caps.ts';

function evalUsizeExpr(expr: string, filePath: string, name: string): number {
  const parts = expr.split('*').map((p) => p.trim());
  let product = 1;
  for (const part of parts) {
    const cleaned = part.replaceAll('_', '');
    if (!/^\d+$/.test(cleaned)) {
      throw new Error(
        `Unsupported Rust usize constant expression for ${name} in ${filePath}: ${expr}`,
      );
    }
    product *= Number(cleaned);
  }
  return product;
}

/**
 * Parses `pub const <NAME>: usize = <EXPR>;` declarations from Rust source text,
 * supporting decimal literals with `_` separators and `*` products.
 */
function parseRustUsizeConsts(
  source: string,
  filePath = '<memory>',
): Map<string, number> {
  const out = new Map<string, number>();
  const re = /^\s*pub\s+const\s+([A-Z0-9_]+)\s*:\s*usize\s*=\s*([^;]+);/gm;
  for (const match of source.matchAll(re)) {
    const name = match[1];
    const expr = match[2];
    if (name && expr) {
      out.set(name, evalUsizeExpr(expr.trim(), filePath, name));
    }
  }
  return out;
}

/**
 * Verifies every constant in `tsCaps` matches a Rust `pub const ...: usize`
 * definition across `rustSources`.
 */
function assertSnapshotCapsParity(
  tsCaps: Readonly<Record<string, number>>,
  rustSources: ReadonlyArray<{readonly path: string; readonly source: string}>,
): void {
  const rustByName = new Map<string, {path: string; value: number}>();
  for (const {path: filePath, source} of rustSources) {
    for (const [name, value] of parseRustUsizeConsts(source, filePath)) {
      rustByName.set(name, {path: filePath, value});
    }
  }

  const mismatches: string[] = [];
  for (const [name, tsValue] of Object.entries(tsCaps)) {
    const rust = rustByName.get(name);
    if (!rust) {
      mismatches.push(
        `${name}: present in ${TS_CAPS_FILE} (${tsValue}) but missing in ${RUST_CAP_FILES.join(', ')}`,
      );
      continue;
    }
    if (rust.value !== tsValue) {
      mismatches.push(
        `${name}: ${TS_CAPS_FILE} has ${tsValue}, ${rust.path} has ${rust.value}`,
      );
    }
  }

  if (mismatches.length > 0) {
    throw new Error(
      `Snapshot byte-cap parity mismatch:\n- ${mismatches.join('\n- ')}`,
    );
  }
}

function loadLiveRustSources(): Array<{path: string; source: string}> {
  return RUST_CAP_FILES.map((relPath) => ({
    path: relPath,
    source: fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'),
  }));
}

describe('snapshot-caps parity', () => {
  it('matches every exported constant in scripts/snapshot-caps.ts against Rust sources', () => {
    // Arrange
    const rustSources = loadLiveRustSources();

    // Act & Assert
    expect(() =>
      assertSnapshotCapsParity(snapshotCaps, rustSources),
    ).not.toThrow();
  });

  it('keeps re-exported caller aliases identical to scripts/snapshot-caps.ts', () => {
    // Arrange / Act / Assert
    expect(GAZETTEER_GEO_PLACES_MAX_BYTES).toBe(
      snapshotCaps.GEO_PLACES_MAX_BYTES,
    );
    expect(MAX_META_JSON_BYTES).toBe(snapshotCaps.META_MAX_BYTES);
  });

  it('parses underscore-separated literals and multiplicative expressions', () => {
    // Arrange
    const rust = [
      'pub const META_MAX_BYTES: usize = 51_200;',
      'pub const GEO_STOPS_MAX_BYTES: usize = 8 * 1024 * 1024;',
    ].join('\n');

    // Act
    const parsed = parseRustUsizeConsts(rust, 'test.rs');

    // Assert
    expect(parsed.get('META_MAX_BYTES')).toBe(51_200);
    expect(parsed.get('GEO_STOPS_MAX_BYTES')).toBe(8 * 1024 * 1024);
  });

  it('throws a clear mismatch error naming both files when a TS cap diverges', () => {
    // Arrange
    const rustSources = [
      {
        path: 'tools/gtfs-compiler/src/snapshot_caps.rs',
        source: 'pub const GEO_PLACES_MAX_BYTES: usize = 256 * 1024;\n',
      },
    ];
    const perturbedTsCaps = {GEO_PLACES_MAX_BYTES: 128 * 1024};

    // Act & Assert
    expect(() =>
      assertSnapshotCapsParity(perturbedTsCaps, rustSources),
    ).toThrow(
      /GEO_PLACES_MAX_BYTES: scripts\/snapshot-caps\.ts has 131072, tools\/gtfs-compiler\/src\/snapshot_caps\.rs has 262144/,
    );
  });

  it('throws a clear mismatch error naming both files when a Rust cap diverges', () => {
    // Arrange
    const rustSources = [
      {
        path: 'tools/gtfs-compiler/src/snapshot_caps.rs',
        source: 'pub const GEO_STOPS_MAX_BYTES: usize = 4 * 1024 * 1024;\n',
      },
    ];
    const tsCaps = {GEO_STOPS_MAX_BYTES: 8 * 1024 * 1024};

    // Act & Assert
    expect(() => assertSnapshotCapsParity(tsCaps, rustSources)).toThrow(
      /GEO_STOPS_MAX_BYTES: scripts\/snapshot-caps\.ts has 8388608, tools\/gtfs-compiler\/src\/snapshot_caps\.rs has 4194304/,
    );
  });
});
