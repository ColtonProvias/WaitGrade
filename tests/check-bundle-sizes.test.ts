import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  evaluateBudgets,
  gzippedSize,
  listCodeFiles,
} from '../scripts/check-bundle-sizes.js';

const tempDirs: string[] = [];

function makeBundle(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-sizes-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), {recursive: true});
    fs.writeFileSync(full, content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('listCodeFiles', () => {
  it('returns .mjs, .js, and .wasm files recursively, skipping maps and others', () => {
    const dir = makeBundle({
      'entry.mjs': 'a',
      'entry.mjs.map': '{}',
      'chunks/page.mjs': 'b',
      'chunks/page.mjs.map': '{}',
      '_astro/engine.wasm': 'c',
      'worker.config.json': '{}',
      'legacy.js': 'd',
    });
    const rel = listCodeFiles(dir).map((f) => path.relative(dir, f));
    expect(rel).toEqual([
      path.join('_astro', 'engine.wasm'),
      path.join('chunks', 'page.mjs'),
      'entry.mjs',
      'legacy.js',
    ]);
  });
});

describe('gzippedSize', () => {
  it('measures the compressed size of the files combined', () => {
    const dir = makeBundle({
      'a.mjs': 'x'.repeat(10_000),
      'b.mjs': 'y'.repeat(10_000),
    });
    const size = gzippedSize(listCodeFiles(dir));
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(20_000);
  });
});

describe('evaluateBudgets', () => {
  const budgets = {wasmBytes: 1000, workerGzipBytes: 2000};

  it('passes at or under budget', () => {
    expect(
      evaluateBudgets({wasmBytes: 1000, workerGzipBytes: 2000}, budgets),
    ).toEqual([]);
  });

  it('reports each size over its budget', () => {
    expect(
      evaluateBudgets({wasmBytes: 1001, workerGzipBytes: 2001}, budgets),
    ).toEqual([
      'WASM is 1001 bytes, over its 1000-byte budget.',
      'Worker code is 2001 bytes gzipped, over its 2000-byte budget.',
    ]);
  });
});
