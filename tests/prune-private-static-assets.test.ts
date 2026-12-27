import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  PRIVATE_STATIC_ASSET_PATHS,
  prunePrivateStaticAssets,
} from '../scripts/prune-private-static-assets.js';

const tempDirs: string[] = [];

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), {recursive: true});
  fs.writeFileSync(full, content);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('prunePrivateStaticAssets', () => {
  it('removes private feeds, transfers, registry, and index.json while preserving public assets', () => {
    const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-assets-'));
    tempDirs.push(assetsDir);

    writeFile(
      assetsDir,
      'data/v1/feeds/caltrain.schedule.capnp.bin',
      'private-feed',
    );
    writeFile(
      assetsDir,
      'data/v1/transfers/bay-area.capnp.bin',
      'private-transfer',
    );
    writeFile(
      assetsDir,
      'data/v1/transfers/cross-region.capnp.bin',
      'private-cross-transfer',
    );
    writeFile(assetsDir, 'data/v1/registry.capnp.bin', 'private-registry');
    writeFile(assetsDir, 'data/v1/index.json', '{"stations":[]}');

    const publicFiles = [
      'index.html',
      'data/v1/client-index.json',
      'data/v1/agencies.json',
      'data/v1/meta.json',
      'data/v1/geo/index.json',
      'data/v1/manifest.json',
    ];
    for (const rel of publicFiles) {
      writeFile(assetsDir, rel, 'public');
    }

    const result = prunePrivateStaticAssets(assetsDir);
    expect(result.assetsDir).toBe(assetsDir);
    expect(result.removed).toEqual([...PRIVATE_STATIC_ASSET_PATHS]);

    for (const rel of PRIVATE_STATIC_ASSET_PATHS) {
      expect(fs.existsSync(path.join(assetsDir, rel))).toBe(false);
    }
    for (const rel of publicFiles) {
      expect(fs.existsSync(path.join(assetsDir, rel))).toBe(true);
    }
  });

  it('succeeds cleanly when no private artifacts are present', () => {
    const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-empty-'));
    tempDirs.push(assetsDir);
    writeFile(assetsDir, 'data/v1/client-index.json', '{}');

    const result = prunePrivateStaticAssets(assetsDir);
    expect(result.removed).toEqual([]);
    expect(
      fs.existsSync(path.join(assetsDir, 'data/v1/client-index.json')),
    ).toBe(true);
  });

  it('throws when the assets directory does not exist', () => {
    const missing = path.join(os.tmpdir(), 'does-not-exist-prune-assets');
    expect(() => prunePrivateStaticAssets(missing)).toThrow(
      /Static assets directory does not exist/,
    );
  });
});
