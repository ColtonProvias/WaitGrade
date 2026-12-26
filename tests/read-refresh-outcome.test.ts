import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  parseOutcomeArgs,
  readMaterialChanges,
  readRefreshOutcome,
  writeGithubRefreshOutputs,
} from '../scripts/read-refresh-outcome.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-outcome-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('parseOutcomeArgs', () => {
  it('supports default and explicit --path values', () => {
    expect(parseOutcomeArgs([])).toEqual({
      path: '.cache/feeds/refresh-outcome.json',
    });
    expect(parseOutcomeArgs(['--path', 'custom.json'])).toEqual({
      path: 'custom.json',
    });
    expect(parseOutcomeArgs(['--path=other.json'])).toEqual({
      path: 'other.json',
    });
  });

  it('rejects unknown flags', () => {
    expect(() => parseOutcomeArgs(['--unknown'])).toThrow(/Unknown argument/);
  });
});

describe('readRefreshOutcome & readMaterialChanges', () => {
  it('defaults fail-safe to materialChanges=true and changedFeedsCount=1 when outcome file is missing', () => {
    const dir = makeTempDir();
    const missing = path.join(dir, 'missing.json');
    expect(readRefreshOutcome(missing)).toEqual({
      materialChanges: true,
      changedFeedsCount: 1,
    });
    expect(readMaterialChanges(missing)).toBe(true);
  });

  it('extracts materialChanges and changedFeedsCount accurately across all scenarios', () => {
    const dir = makeTempDir();
    const changedPath = path.join(dir, 'changed.json');
    const rolloverPath = path.join(dir, 'rollover.json');
    const noopPath = path.join(dir, 'noop.json');
    const legacyTruePath = path.join(dir, 'legacy-true.json');

    fs.writeFileSync(
      changedPath,
      JSON.stringify({
        materialChanges: true,
        changedFeeds: ['bart', 'caltrain'],
      }),
    );
    fs.writeFileSync(
      rolloverPath,
      JSON.stringify({materialChanges: true, changedFeeds: []}),
    );
    fs.writeFileSync(
      noopPath,
      JSON.stringify({materialChanges: false, changedFeeds: []}),
    );
    fs.writeFileSync(legacyTruePath, JSON.stringify({materialChanges: true}));

    expect(readRefreshOutcome(changedPath)).toEqual({
      materialChanges: true,
      changedFeedsCount: 2,
    });
    expect(readRefreshOutcome(rolloverPath)).toEqual({
      materialChanges: true,
      changedFeedsCount: 0,
    });
    expect(readRefreshOutcome(noopPath)).toEqual({
      materialChanges: false,
      changedFeedsCount: 0,
    });
    expect(readRefreshOutcome(legacyTruePath)).toEqual({
      materialChanges: true,
      changedFeedsCount: 1,
    });
    expect(readMaterialChanges(changedPath)).toBe(true);
    expect(readMaterialChanges(noopPath)).toBe(false);
  });

  it('appends both material_changes and changed_feeds_count to GITHUB_OUTPUT', () => {
    const dir = makeTempDir();
    const outFile = path.join(dir, 'github-output.txt');
    writeGithubRefreshOutputs(
      {materialChanges: true, changedFeedsCount: 3},
      outFile,
    );
    expect(fs.readFileSync(outFile, 'utf8')).toBe(
      'material_changes=true\nchanged_feeds_count=3\n',
    );
  });
});
