import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  parseOutcomeArgs,
  readMaterialChanges,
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

describe('readMaterialChanges', () => {
  it('defaults to true when outcome file is missing', () => {
    const dir = makeTempDir();
    expect(readMaterialChanges(path.join(dir, 'missing.json'))).toBe(true);
  });

  it('returns boolean value of materialChanges when file exists', () => {
    const dir = makeTempDir();
    const truePath = path.join(dir, 'true.json');
    const falsePath = path.join(dir, 'false.json');
    fs.writeFileSync(truePath, JSON.stringify({materialChanges: true}));
    fs.writeFileSync(falsePath, JSON.stringify({materialChanges: false}));

    expect(readMaterialChanges(truePath)).toBe(true);
    expect(readMaterialChanges(falsePath)).toBe(false);
  });
});
