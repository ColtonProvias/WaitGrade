import {describe, expect, it} from 'vitest';
import {
  checkLockfileLicenses,
  isLicenseAllowed,
  packageNameFromLockPath,
} from '../scripts/check-licenses.js';

describe('isLicenseAllowed', () => {
  it.each([
    ['MIT', true],
    ['MIT OR GPL-3.0-only', true],
    ['Apache-2.0 AND MIT', true],
    ['GPL-3.0-only', false],
    ['Apache-2.0 AND LGPL-3.0-or-later', false],
    ['(MIT OR Apache-2.0)', false],
    ['UNKNOWN', false],
  ])('%s -> %s', (expression, allowed) => {
    expect(isLicenseAllowed(expression)).toBe(allowed);
  });
});

describe('packageNameFromLockPath', () => {
  it.each([
    ['node_modules/zod', 'zod'],
    ['node_modules/@img/sharp-wasm32', '@img/sharp-wasm32'],
    ['node_modules/miniflare/node_modules/sharp', 'sharp'],
  ])('%s -> %s', (lockPath, name) => {
    expect(packageNameFromLockPath(lockPath)).toBe(name);
  });
});

describe('checkLockfileLicenses', () => {
  it('allows permissive packages and reviewed exceptions, and flags the rest', () => {
    const report = checkLockfileLicenses({
      '': {license: 'MIT'},
      'node_modules/zod': {license: 'MIT'},
      'node_modules/legacy': {license: {type: 'ISC'}},
      'node_modules/@img/sharp-libvips-darwin-arm64': {
        license: 'LGPL-3.0-or-later',
      },
      'node_modules/lightningcss-linux-x64-gnu': {license: 'MPL-2.0'},
      'node_modules/axe-core': {license: 'MPL-2.0'},
      'node_modules/copyleft': {license: 'GPL-3.0-only'},
      'node_modules/nested/node_modules/unlabeled': {},
    });
    expect(report.checkedCount).toBe(7);
    expect(report.exceptedCount).toBe(3);
    expect(report.violations).toEqual([
      {
        name: 'copyleft',
        path: 'node_modules/copyleft',
        license: 'GPL-3.0-only',
      },
      {
        name: 'unlabeled',
        path: 'node_modules/nested/node_modules/unlabeled',
        license: 'UNKNOWN',
      },
    ]);
  });

  it('does not extend an exception to similarly named packages', () => {
    const report = checkLockfileLicenses({
      'node_modules/axe-core-extra': {license: 'MPL-2.0'},
    });
    expect(report.violations).toHaveLength(1);
  });
});
