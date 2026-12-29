import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  checkTrackedData,
  TRACKED_DATA_PROVENANCE,
} from '../scripts/check-tracked-data.js';

describe('checkTrackedData', () => {
  it('flags unconditionally forbidden schedule and generated binary paths', () => {
    const report = checkTrackedData(
      [
        'public/data/v1/meta.json',
        'feeds/example.schedule.capnp.bin',
        'feeds/example.schedule.json',
        'artifacts/registry.capnp.bin',
        'src/core/wasm/waitgrade_wasm.wasm',
      ],
      () => true,
      [],
    );
    expect(report.violations.map((v) => `${v.kind}:${v.path}`)).toEqual([
      'forbidden:public/data/v1/meta.json',
      'forbidden:feeds/example.schedule.capnp.bin',
      'forbidden:feeds/example.schedule.json',
      'forbidden:artifacts/registry.capnp.bin',
      'forbidden:src/core/wasm/waitgrade_wasm.wasm',
    ]);
  });

  it('flags unregistered data, archive, and fixture files', () => {
    const report = checkTrackedData(
      [
        'data/raw.csv',
        'assets/dump.tar.gz',
        'tests/fixtures/unregistered.json',
      ],
      () => true,
      [],
    );
    expect(report.violations.map((v) => v.kind)).toEqual([
      'unregistered',
      'unregistered',
      'unregistered',
    ]);
  });

  it('requires an existing attribution file for third_party_open entries', () => {
    const report = checkTrackedData(['config/geo/places.tsv'], () => false, [
      {
        path: 'config/geo/places.tsv',
        origin: 'third_party_open',
        license: 'CC-BY-4.0',
        reason: 'Open geographic dataset.',
        attribution: 'THIRD_PARTY_NOTICES.md',
      },
    ]);
    expect(report.violations).toEqual([
      expect.objectContaining({
        kind: 'missing-attribution',
        path: 'config/geo/places.tsv',
      }),
    ]);
  });

  it('flags stale manifest entries that are no longer tracked in git', () => {
    const report = checkTrackedData([], () => true, [
      {
        path: 'tests/fixtures/removed.zip',
        origin: 'synthetic',
        license: 'first-party-synthetic',
        reason: 'Old fixture.',
      },
    ]);
    expect(report.violations).toEqual([
      expect.objectContaining({
        kind: 'stale-entry',
        path: 'tests/fixtures/removed.zip',
      }),
    ]);
  });

  it('passes against the current repository tracked file list', () => {
    const repoRoot = process.cwd();
    const tracked = execFileSync('git', ['ls-files', '-z'], {
      cwd: repoRoot,
      encoding: 'utf-8',
    })
      .split('\0')
      .filter((entry) => entry.length > 0);
    const report = checkTrackedData(
      tracked,
      (rel) => fs.existsSync(path.join(repoRoot, rel)),
      TRACKED_DATA_PROVENANCE,
    );
    expect(report.violations).toEqual([]);
    expect(report.checkedCount).toBe(TRACKED_DATA_PROVENANCE.length);
  });

  it('excludes config/geo/places.tsv from TRACKED_DATA_PROVENANCE and passes when absent', () => {
    const trackedWithoutPlaces = TRACKED_DATA_PROVENANCE.map((e) => e.path);
    const report = checkTrackedData(
      trackedWithoutPlaces,
      () => true,
      TRACKED_DATA_PROVENANCE,
    );

    expect(
      TRACKED_DATA_PROVENANCE.some((e) => e.path === 'config/geo/places.tsv'),
    ).toBe(false);
    expect(report.violations).toEqual([]);
  });
});
