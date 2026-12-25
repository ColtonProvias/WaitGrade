import {describe, expect, it} from 'vitest';
import {findForbiddenFilenames} from '../scripts/check-filenames.js';

describe('findForbiddenFilenames', () => {
  it('flags catch-all filenames with or without extensions and case-insensitively', () => {
    const files = [
      'src/util.ts',
      'src/utils.ts',
      'src/nested/Helper.mjs',
      'scripts/helpers.py',
      'common',
      'src/COMMON.astro',
      'docs/misc.md',
      'src/shared.css',
      'src/date-helpers.ts',
      'src/shared-types.ts',
      'src/myutils.ts',
      'src/common-routes.ts',
    ];
    expect(findForbiddenFilenames(files)).toEqual([
      'src/util.ts',
      'src/utils.ts',
      'src/nested/Helper.mjs',
      'scripts/helpers.py',
      'common',
      'src/COMMON.astro',
      'docs/misc.md',
      'src/shared.css',
    ]);
  });

  it('returns an empty list when all filenames are domain-specific', () => {
    expect(
      findForbiddenFilenames([
        'scripts/check-filenames.ts',
        'src/data/edge-resource-io.ts',
      ]),
    ).toEqual([]);
  });
});
