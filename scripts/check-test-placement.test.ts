import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  collectFrozenTestsChanges,
  evaluateFrozenTestsChanges,
  isAllowedLegacyTestsChange,
  parseGitNameStatusZ,
} from './check-test-placement.js';

describe('parseGitNameStatusZ', () => {
  it('parses A, M, D, R100, and C100 NUL-delimited entries', () => {
    const raw = [
      'A',
      'tests/added.test.ts',
      'M',
      'tests\\modified.test.ts',
      'D',
      'tests/deleted.test.ts',
      'R100',
      'tests/old-name.test.ts',
      'tests/new-name.test.ts',
      'C100',
      'src/core/units.test.ts',
      'tests/copied.test.ts',
      '',
    ].join('\0');

    const result = parseGitNameStatusZ(raw);

    expect(result).toEqual([
      {status: 'A', path: 'tests/added.test.ts'},
      {status: 'M', path: 'tests/modified.test.ts'},
      {status: 'D', path: 'tests/deleted.test.ts'},
      {
        status: 'R100',
        oldPath: 'tests/old-name.test.ts',
        path: 'tests/new-name.test.ts',
      },
      {
        status: 'C100',
        oldPath: 'src/core/units.test.ts',
        path: 'tests/copied.test.ts',
      },
    ]);
  });

  it('returns an empty array for empty output', () => {
    const result = parseGitNameStatusZ('');

    expect(result).toEqual([]);
  });
});

describe('isAllowedLegacyTestsChange', () => {
  it('allows deletion of legacy test files', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'D',
      path: 'tests/foo.test.ts',
    });

    expect(allowed).toBe(true);
  });

  it('allows modification of existing visual snapshot PNG baselines', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'M',
      path: 'tests/visual/__snapshots__/desktop-1440/page-home.png',
    });

    expect(allowed).toBe(true);
  });

  it('rejects adding a unit test under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'A',
      path: 'tests/foo.test.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects adding a helper file under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'A',
      path: 'tests/helper.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects adding a new visual snapshot PNG under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'A',
      path: 'tests/visual/__snapshots__/desktop-1440/new.png',
    });

    expect(allowed).toBe(false);
  });

  it('rejects modifying a unit test under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'M',
      path: 'tests/foo.test.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects modifying a test helper under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'M',
      path: 'tests/edge-storage-mock.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects modifying a visual spec file under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'M',
      path: 'tests/visual/components.visual.spec.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects renaming a file inside tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'R100',
      oldPath: 'tests/a.test.ts',
      path: 'tests/b.test.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects copying a file into tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: 'C100',
      oldPath: 'src/core/units.test.ts',
      path: 'tests/units.test.ts',
    });

    expect(allowed).toBe(false);
  });

  it('rejects untracked files under tests/', () => {
    const allowed = isAllowedLegacyTestsChange({
      status: '?',
      path: 'tests/untracked.test.ts',
    });

    expect(allowed).toBe(false);
  });
});

describe('evaluateFrozenTestsChanges', () => {
  it('returns no errors for allowed deletions and snapshot updates', () => {
    const changes = [
      {status: 'D', path: 'tests/migrated.test.ts'},
      {
        status: 'M',
        path: 'tests/visual/__snapshots__/desktop-1440/page-home.png',
      },
    ];

    const errors = evaluateFrozenTestsChanges(changes);

    expect(errors).toEqual([]);
  });

  it('returns actionable migration guidance for disallowed changes', () => {
    const changes = [
      {status: 'M', path: 'tests/foo.test.ts'},
      {status: 'A', path: 'tests/new-helper.ts'},
    ];

    const errors = evaluateFrozenTestsChanges(changes);

    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('tests/foo.test.ts');
    expect(errors[0]).toContain('Legacy tests/ is frozen');
    expect(errors[0]).toContain('e2e/');
    expect(errors[0]).toContain('testing/');
    expect(errors[1]).toContain('tests/new-helper.ts');
  });

  it('deduplicates identical disallowed changes across diff sources', () => {
    const changes = [
      {status: 'M', path: 'tests/foo.test.ts'},
      {status: 'M', path: 'tests/foo.test.ts'},
    ];

    const errors = evaluateFrozenTestsChanges(changes);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('tests/foo.test.ts');
  });
});

describe('collectFrozenTestsChanges', () => {
  it('collects uncommitted deletions, untracked files, and base-ref diffs under tests/', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-placement-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, {cwd: tmpDir, encoding: 'utf8'});
      git('init', '-b', 'main');
      git('config', 'user.email', 'test@example.com');
      git('config', 'user.name', 'Test');
      fs.mkdirSync(path.join(tmpDir, 'tests'), {recursive: true});
      fs.writeFileSync(
        path.join(tmpDir, 'tests/legacy.test.ts'),
        'export {};\n',
      );
      git('add', '.');
      git('commit', '-m', 'init');

      fs.rmSync(path.join(tmpDir, 'tests/legacy.test.ts'));
      fs.writeFileSync(
        path.join(tmpDir, 'tests/added.test.ts'),
        'export {};\n',
      );

      const changes = collectFrozenTestsChanges(tmpDir, 'HEAD');
      expect(changes).toContainEqual({
        status: 'D',
        path: 'tests/legacy.test.ts',
      });
      expect(changes).toContainEqual({
        status: '?',
        path: 'tests/added.test.ts',
      });
    } finally {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  });
});
