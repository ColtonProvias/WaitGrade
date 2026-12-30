import {describe, expect, it} from 'vitest';
import {
  compareLegacyTestsAgainstBase,
  evaluateTestPlacement,
  isDisallowedCentralTestPath,
  tightenLegacyTestsManifest,
} from './check-test-placement.js';

describe('isDisallowedCentralTestPath', () => {
  it('rejects a root-level .test.ts file under tests/', () => {
    const filePath = 'tests/example.test.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(true);
  });

  it('rejects a nested .test.tsx file under tests/', () => {
    const filePath = 'tests/nested/widget.test.tsx';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(true);
  });

  it('rejects Windows-style paths for tests/ unit tests', () => {
    const filePath = 'tests\\unit\\helper.test.mjs';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(true);
  });

  it('rejects tests/visual/components.visual.spec.ts', () => {
    const filePath = 'tests/visual/components.visual.spec.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(true);
  });

  it('allows a colocated unit test under src/', () => {
    const filePath = 'src/core/units.test.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows a colocated unit test under scripts/', () => {
    const filePath = 'scripts/check-test-placement.test.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows tests under tests/e2e/', () => {
    const filePath = 'tests/e2e/home.test.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows tests under tests/functional/', () => {
    const filePath = 'tests/functional/search.test.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows tests/a11y.spec.ts', () => {
    const filePath = 'tests/a11y.spec.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows tests/visual/pages.visual.spec.ts', () => {
    const filePath = 'tests/visual/pages.visual.spec.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });

  it('allows non-test support files under tests/', () => {
    const filePath = 'tests/edge-storage-mock.ts';
    const result = isDisallowedCentralTestPath(filePath);
    expect(result).toBe(false);
  });
});

describe('evaluateTestPlacement', () => {
  it('passes when tracked disallowed tests exactly match the manifest', () => {
    const trackedFiles = ['src/core/a.test.ts', 'tests/legacy.test.ts'];
    const manifest = {centralTests: ['tests/legacy.test.ts']};
    const errors = evaluateTestPlacement(trackedFiles, manifest);
    expect(errors).toEqual([]);
  });

  it('rejects a new unallowlisted test under tests/', () => {
    const trackedFiles = ['tests/legacy.test.ts', 'tests/new.test.ts'];
    const manifest = {centralTests: ['tests/legacy.test.ts']};
    const errors = evaluateTestPlacement(trackedFiles, manifest);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('tests/new.test.ts');
  });

  it('rejects a stale manifest entry after migration', () => {
    const trackedFiles = ['src/core/migrated.test.ts'];
    const manifest = {centralTests: ['tests/migrated.test.ts']};
    const errors = evaluateTestPlacement(trackedFiles, manifest);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('npm run lint:test-placement:tighten');
  });

  it('rejects duplicate entries in the manifest', () => {
    const trackedFiles = ['tests/legacy.test.ts'];
    const manifest = {
      centralTests: ['tests/legacy.test.ts', 'tests/legacy.test.ts'],
    };
    const errors = evaluateTestPlacement(trackedFiles, manifest);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Duplicate entry');
  });
});

describe('compareLegacyTestsAgainstBase', () => {
  it('allows an unchanged manifest', () => {
    const base = {centralTests: ['tests/a.test.ts', 'tests/b.test.ts']};
    const head = {centralTests: ['tests/a.test.ts', 'tests/b.test.ts']};
    const errors = compareLegacyTestsAgainstBase(base, head);
    expect(errors).toEqual([]);
  });

  it('allows a shrunken manifest', () => {
    const base = {centralTests: ['tests/a.test.ts', 'tests/b.test.ts']};
    const head = {centralTests: ['tests/a.test.ts']};
    const errors = compareLegacyTestsAgainstBase(base, head);
    expect(errors).toEqual([]);
  });

  it('rejects any newly added entry', () => {
    const base = {centralTests: ['tests/a.test.ts']};
    const head = {centralTests: ['tests/a.test.ts', 'tests/new.test.ts']};
    const errors = compareLegacyTestsAgainstBase(base, head);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('tests/new.test.ts');
  });
});

describe('tightenLegacyTestsManifest', () => {
  it('prunes migrated entries and keeps remaining entries sorted', () => {
    const trackedFiles = ['tests/z.test.ts', 'tests/a.test.ts'];
    const manifest = {
      centralTests: [
        'tests/z.test.ts',
        'tests/gone.test.ts',
        'tests/a.test.ts',
      ],
    };
    const result = tightenLegacyTestsManifest(trackedFiles, manifest);
    expect(result.manifest).toEqual({
      centralTests: ['tests/a.test.ts', 'tests/z.test.ts'],
    });
    expect(result.removed).toEqual(['tests/gone.test.ts']);
  });
});
