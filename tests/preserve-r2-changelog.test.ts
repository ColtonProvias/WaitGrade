import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  preserveR2Changelog,
  shouldPreserveR2Changelog,
} from '../scripts/preserve-r2-changelog.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

describe('shouldPreserveR2Changelog', () => {
  it('rejects invalid R2 payloads', () => {
    expect(shouldPreserveR2Changelog(null, undefined)).toBe(false);
    expect(
      shouldPreserveR2Changelog(
        {schemaVersion: 2, days: [], lastCheckedAt: '2026-12-25T00:00:00Z'},
        undefined,
      ),
    ).toBe(false);
    expect(
      shouldPreserveR2Changelog(
        {schemaVersion: 1, days: 'bad', lastCheckedAt: '2026-12-25T00:00:00Z'},
        undefined,
      ),
    ).toBe(false);
  });

  it('preserves R2 when local is missing, older, or equal', () => {
    const r2 = {
      schemaVersion: 1,
      days: [{date: '2026-12-25'}],
      lastCheckedAt: '2026-12-25T00:00:00Z',
    };
    expect(shouldPreserveR2Changelog(r2, undefined)).toBe(true);
    expect(
      shouldPreserveR2Changelog(r2, {
        schemaVersion: 1,
        days: [{date: '2026-12-24'}],
        lastCheckedAt: '2026-12-24T00:00:00Z',
      }),
    ).toBe(true);
    expect(shouldPreserveR2Changelog(r2, r2)).toBe(true);
  });

  it('preserves populated R2 over empty local even if local timestamp is newer', () => {
    const r2 = {
      schemaVersion: 1,
      days: [{date: '2026-12-24'}],
      lastCheckedAt: '2026-12-24T00:00:00Z',
    };
    const local = {
      schemaVersion: 1,
      days: [],
      lastCheckedAt: '2026-12-25T00:00:00Z',
    };
    expect(shouldPreserveR2Changelog(r2, local)).toBe(true);
  });

  it('keeps local when local is newer and already populated', () => {
    const r2 = {
      schemaVersion: 1,
      days: [{date: '2026-12-24'}],
      lastCheckedAt: '2026-12-24T00:00:00Z',
    };
    const local = {
      schemaVersion: 1,
      days: [{date: '2026-12-25'}],
      lastCheckedAt: '2026-12-25T00:00:00Z',
    };
    expect(shouldPreserveR2Changelog(r2, local)).toBe(false);
  });
});

describe('preserveR2Changelog', () => {
  it('copies newer R2 changelog to local path and runs publish:r2 --dry-run', () => {
    const dir = makeTempDir();
    const localPath = path.join(dir, 'changelog.json');
    const r2Body = JSON.stringify({
      schemaVersion: 1,
      days: [{date: '2026-12-25'}],
      lastCheckedAt: '2026-12-25T01:00:00Z',
    });
    const calls: string[] = [];

    const result = preserveR2Changelog({
      localPath,
      exec: (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        if (cmd === 'npx') {
          return {status: 0, stdout: r2Body};
        }
        return {status: 0, stdout: ''};
      },
      log: () => {},
    });

    expect(result).toEqual({
      preserved: true,
      reason: 'preserved',
      lastCheckedAt: '2026-12-25T01:00:00Z',
    });
    expect(fs.readFileSync(localPath, 'utf8')).toBe(r2Body);
    expect(calls).toEqual([
      'npx wrangler r2 object get waitgrade-snapshots/v1/changelog.json --remote --pipe',
      'npm run publish:r2 -- --dry-run',
    ]);
  });

  it('fails gracefully when R2 object is unavailable', () => {
    const dir = makeTempDir();
    const localPath = path.join(dir, 'changelog.json');
    fs.writeFileSync(localPath, '{"keep":true}');

    const result = preserveR2Changelog({
      localPath,
      exec: () => ({status: 1, stdout: ''}),
      log: () => {},
    });

    expect(result).toEqual({preserved: false, reason: 'r2-unavailable'});
    expect(fs.readFileSync(localPath, 'utf8')).toBe('{"keep":true}');
  });

  it('fails gracefully when R2 returns invalid JSON', () => {
    const dir = makeTempDir();
    const localPath = path.join(dir, 'changelog.json');

    const result = preserveR2Changelog({
      localPath,
      exec: () => ({status: 0, stdout: '{invalid'}),
      log: () => {},
    });

    expect(result).toEqual({preserved: false, reason: 'r2-invalid'});
    expect(fs.existsSync(localPath)).toBe(false);
  });
});
