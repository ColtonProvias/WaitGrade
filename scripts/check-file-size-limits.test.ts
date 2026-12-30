/**
 * @fileoverview Unit tests for the cross-language file-size cap checker.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  DEFAULT_ESLINT_MAX_LINES,
  DEFAULT_OTHER_MAX_LINES,
  DEFAULT_RUST_MAX_LINES,
  ESLINT_TEST_EXEMPT_GLOBS,
  checkBaseRefCaps,
  countCodeLines,
  evaluateCaps,
  getEslintLimit,
  getNonEslintLimit,
  isTestFile,
  listRepoFiles,
  tightenCaps,
} from './check-file-size-limits.js';
import {
  checkCapsAgainstBaseRef,
  compareCapsAgainstBase,
  isUnmodifiedFromBase,
  listNewCapCandidates,
  parseBaseRefArg,
} from './file-size-cap-ratchet.js';

describe('isTestFile', () => {
  it('returns true only for *.{test,spec}.{ts,tsx,mjs}, *_test.py, and Rust test crates/modules', () => {
    expect(isTestFile('src/core/foo.test.ts')).toBe(true);
    expect(isTestFile('tests/edge-routes.test.ts')).toBe(true);
    expect(isTestFile('testing/visual-fixtures.test.tsx')).toBe(true);
    expect(isTestFile('scripts/foo.test.mjs')).toBe(true);
    expect(isTestFile('e2e/a11y.spec.ts')).toBe(true);
    expect(isTestFile('tests/visual/components.visual.spec.ts')).toBe(true);
    expect(isTestFile('e2e/foo_test.py')).toBe(true);
    expect(isTestFile('scripts/bar_test.py')).toBe(true);
    expect(isTestFile('crates/waitgrade-core/tests/parity.rs')).toBe(true);
    expect(isTestFile('tools/gtfs-compiler/tests/compiler_parity.rs')).toBe(
      true,
    );
    expect(isTestFile('crates/waitgrade-core/src/id_buckets_tests.rs')).toBe(
      true,
    );
    expect(isTestFile('e2e/verify_site.py')).toBe(false);
    expect(isTestFile('tests/e2e/verify_site.py')).toBe(false);
    expect(isTestFile('tests\\e2e\\verify_site.py')).toBe(false);
    expect(isTestFile('testing/visual-harness/harness.css')).toBe(false);
    expect(isTestFile('tests/visual/fixtures.ts')).toBe(false);
    expect(isTestFile('testing/visual-harness/main.tsx')).toBe(false);
    expect(isTestFile('src/core/spec-constants.ts')).toBe(false);
    expect(isTestFile('src/pages/spec.astro')).toBe(false);
    expect(isTestFile('scripts/build-synthetic-fixtures.ts')).toBe(false);
    expect(isTestFile('config/vet_test.sh')).toBe(false);
  });
});

describe('getEslintLimit', () => {
  it('applies default limit to non-test/non-spec TS/TSX/MJS/Astro files and exempts *.{test,spec}.{ts,tsx,mjs}', () => {
    expect(getEslintLimit('src/core/types.ts')).toBe(DEFAULT_ESLINT_MAX_LINES);
    expect(getEslintLimit('src/pages/spec.astro')).toBe(
      DEFAULT_ESLINT_MAX_LINES,
    );
    expect(getEslintLimit('scripts/build-synthetic-fixtures.ts')).toBe(
      DEFAULT_ESLINT_MAX_LINES,
    );
    expect(getEslintLimit('tests/visual/fixtures.ts')).toBe(
      DEFAULT_ESLINT_MAX_LINES,
    );
    expect(getEslintLimit('testing/visual-harness/main.tsx')).toBe(
      DEFAULT_ESLINT_MAX_LINES,
    );
    expect(getEslintLimit('e2e/a11y.spec.ts')).toBeNull();
    expect(getEslintLimit('tests/visual/components.visual.spec.ts')).toBeNull();
    expect(getEslintLimit('src/core/foo.test.ts')).toBeNull();
    expect(getEslintLimit('tests/edge-routes.test.ts')).toBeNull();
    expect(getEslintLimit('testing/visual-fixtures.test.tsx')).toBeNull();
    expect(getEslintLimit('scripts/foo.test.mjs')).toBeNull();
    expect(getEslintLimit('dist/index.mjs')).toBeNull();
    expect(getEslintLimit('crates/waitgrade-core/src/raptor.rs')).toBeNull();
  });

  it('matches the max-lines default and exemption globs in eslint.config.mjs', async () => {
    const {default: eslintConfig} = (await import('../eslint.config.mjs')) as {
      default: Array<{
        files?: string[];
        rules?: Record<string, unknown>;
      }>;
    };
    const defaultOverride = eslintConfig.find((entry) =>
      entry.files?.includes('**/*.{ts,tsx,mjs,astro}'),
    );
    const maxLinesRule = defaultOverride?.rules?.['max-lines'] as
      [string, {max: number}] | undefined;
    expect(maxLinesRule?.[1]?.max).toBe(DEFAULT_ESLINT_MAX_LINES);

    const offOverrides = eslintConfig.filter(
      (entry) => entry.rules?.['max-lines'] === 'off',
    );
    expect(offOverrides).toHaveLength(1);
    expect(offOverrides[0]?.files).toEqual([...ESLINT_TEST_EXEMPT_GLOBS]);
  });
});

describe('getNonEslintLimit', () => {
  it('assigns default limits by language, including e2e Python and harness CSS', () => {
    expect(getNonEslintLimit('crates/waitgrade-core/src/raptor.rs')).toBe(
      DEFAULT_RUST_MAX_LINES,
    );
    expect(getNonEslintLimit('e2e/verify_site.py')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('testing/visual-harness/harness.css')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('config/vet_test.sh')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('src/styles/islands.css')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('config/schema/schema.cue')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('config/validate.cue')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
    expect(getNonEslintLimit('config/config.cue')).toBe(
      DEFAULT_OTHER_MAX_LINES,
    );
  });

  it('excludes *_test.py, Rust test crates/modules, declarative CUE data, generated dirs, and ESLint files', () => {
    expect(getNonEslintLimit('e2e/foo_test.py')).toBeNull();
    expect(
      getNonEslintLimit('crates/waitgrade-core/tests/parity.rs'),
    ).toBeNull();
    expect(
      getNonEslintLimit('tools/gtfs-compiler/tests/compiler_parity.rs'),
    ).toBeNull();
    expect(
      getNonEslintLimit('crates/waitgrade-core/src/id_buckets_tests.rs'),
    ).toBeNull();
    expect(getNonEslintLimit('config/regions/bay-area.cue')).toBeNull();
    expect(getNonEslintLimit('config/feeds/bart.cue')).toBeNull();
    expect(getNonEslintLimit('config/curated/example.cue')).toBeNull();
    expect(getNonEslintLimit('config/transfers/transfers.cue')).toBeNull();
    expect(getNonEslintLimit('cue.mod/module.cue')).toBeNull();
    expect(getNonEslintLimit('target/debug/generated.rs')).toBeNull();
    expect(getNonEslintLimit('node_modules/pkg/index.css')).toBeNull();
    expect(getNonEslintLimit('src/core/types.ts')).toBeNull();
  });
});

describe('countCodeLines', () => {
  it('counts Rust lines with nested block comments, strings, and lifetimes', () => {
    const src = [
      '// full line comment',
      '/* outer /* nested */ still comment */',
      '',
      "pub fn first<'a>(s: &'a str) -> &'a str {",
      '    let url = "https://example.com"; // trailing comment',
      '    s',
      '}',
    ].join('\n');
    expect(countCodeLines(src, '.rs')).toBe(4);
  });

  it('excludes Rust #[cfg(test)] blocks, intervening attrs, and semicolon mods', () => {
    const src = [
      'pub struct Cache;',
      'impl Cache {',
      '    pub fn get(&self) -> usize {',
      '        1',
      '    }',
      '    #[cfg(test)]',
      '    #[allow(clippy::unwrap_used)]',
      '    pub fn clear_for_test(&self) {',
      '        let _s = "}";',
      '    }',
      '}',
      '#[cfg(test)]',
      '#[path = "id_buckets_tests.rs"]',
      'mod id_buckets_tests;',
      '#[cfg(test)]',
      '#[allow(',
      '    clippy::unwrap_used,',
      ')]',
      'mod tests {',
      '    #[test]',
      '    fn handles_delimiters() {',
      '        let _raw = r#"}"#;',
      '        let _braw = br#"}"#;',
      "        let _ch = '}';",
      "        let _esc = '\\'';",
      '    }',
      '}',
      'pub fn after() -> bool { true }',
    ].join('\n');
    expect(countCodeLines(src, '.rs')).toBe(7);
  });

  it('does not trigger #[cfg(test)] skipping from comments or string literals', () => {
    const src = [
      '// #[cfg(test)]',
      "pub fn marker() -> &'static str {",
      '    "#[cfg(test)]"',
      '}',
      'pub fn still_counted() {}',
    ].join('\n');
    expect(countCodeLines(src, '.rs')).toBe(4);
  });

  it('counts CSS lines ignoring block comments and blank lines', () => {
    const src = [
      '/* header',
      '   continued */',
      '.card {',
      '  color: #fff; /* inline */',
      '}',
      '',
    ].join('\n');
    expect(countCodeLines(src, '.css')).toBe(3);
  });

  it('counts Python and Shell lines ignoring # comments while keeping ${#var}', () => {
    const py = '# comment\n\ndef f():\n    return 1\n';
    expect(countCodeLines(py, '.py')).toBe(2);
    const sh = '#!/usr/bin/env bash\n# comment\necho "${#arr[@]}"\n';
    expect(countCodeLines(sh, '.sh')).toBe(1);
  });

  it('counts CUE lines ignoring // and block comments', () => {
    const cue = '// doc\npackage config\n\n/* block */\nname: "http://a//b"\n';
    expect(countCodeLines(cue, '.cue')).toBe(2);
  });
});

describe('evaluateCaps', () => {
  const tracked = ['src/a.rs', 'src/b.rs', 'src/c.ts', 'tests/foo.test.ts'];

  it('passes when files are at or slightly below their recorded cap', () => {
    const res = evaluateCaps(
      tracked,
      {'src/a.rs': 800, 'src/b.rs': 795},
      {
        eslint: {'src/c.ts': 550},
        nonEslint: {'src/a.rs': 800, 'src/b.rs': 800},
      },
    );
    expect(res.errors).toEqual([]);
    expect(res.checkedCount).toBe(2);
  });

  it('fails when a capped file grows by one line or drops within default cap', () => {
    const res = evaluateCaps(
      tracked,
      {'src/a.rs': 801, 'src/b.rs': 700},
      {
        eslint: {'src/c.ts': 550},
        nonEslint: {'src/a.rs': 800, 'src/b.rs': 800},
      },
    );
    expect(res.errors).toHaveLength(2);
    expect(res.errors[0]).toContain('exceeds cap of 800');
    expect(res.errors[1]).toContain(
      '<= 700 lines; remove from file-size-caps.json',
    );
  });

  it('fails on deleted/stale or test-exempt entries in eslint and nonEslint manifests', () => {
    const res = evaluateCaps(
      tracked,
      {},
      {
        eslint: {'src/gone.ts': 550, 'tests/foo.test.ts': 600},
        nonEslint: {
          'src/gone.rs': 800,
          'crates/waitgrade-core/tests/parity.rs': 900,
        },
      },
    );
    expect(res.errors).toHaveLength(4);
  });
});

describe('tightenCaps', () => {
  it('ratchets in 50-line steps without raising unaligned caps and prunes exempt or <= limit files', () => {
    const res = tightenCaps(
      {
        eslint: {
          'src/same-bucket.ts': 550,
          'src/unaligned.ts': 522,
          'src/stepped.ts': 680,
          'src/dropped.ts': 520,
          'tests/exempt.test.ts': 600,
        },
        nonEslint: {
          'src/stepped.rs': 900,
          'src/dropped.rs': 750,
          'crates/waitgrade-core/tests/parity.rs': 950,
        },
      },
      {
        'src/same-bucket.ts': 535,
        'src/unaligned.ts': 515,
        'src/stepped.ts': 610,
      },
      {
        'src/stepped.rs': 810,
        'src/dropped.rs': 699,
      },
    );
    expect(res.errors).toEqual([]);
    expect(res.manifest).toEqual({
      eslint: {
        'src/same-bucket.ts': 550,
        'src/stepped.ts': 650,
        'src/unaligned.ts': 522,
      },
      nonEslint: {'src/stepped.rs': 850},
    });
    expect(res.tightened).toEqual([
      'src/stepped.ts: 680 -> 650',
      'src/stepped.rs: 900 -> 850',
    ]);
    expect(res.removed).toEqual([
      'src/dropped.ts',
      'tests/exempt.test.ts',
      'src/dropped.rs',
      'crates/waitgrade-core/tests/parity.rs',
    ]);
  });

  it('refuses to raise recorded caps', () => {
    const res = tightenCaps(
      {eslint: {'src/a.ts': 550}, nonEslint: {'src/c.rs': 800}},
      {'src/a.ts': 555},
      {'src/c.rs': 810},
    );
    expect(res.errors).toHaveLength(2);
    expect(res.manifest.eslint['src/a.ts']).toBe(550);
    expect(res.manifest.nonEslint['src/c.rs']).toBe(800);
  });
});

describe('listRepoFiles', () => {
  it('lists tracked and untracked files, skipping ignored and deleted ones', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'size-caps-repo-'));
    try {
      const write = (file: string, text = 'x\n') =>
        fs.writeFileSync(path.join(dir, file), text);
      execFileSync('git', ['init', '-q'], {cwd: dir});
      write('.gitignore', 'ignored.rs\n');
      write('tracked.rs');
      write('deleted.rs');
      execFileSync('git', ['add', '.gitignore', 'tracked.rs', 'deleted.rs'], {
        cwd: dir,
      });
      fs.rmSync(path.join(dir, 'deleted.rs'));
      write('untracked.rs');
      write('ignored.rs');
      expect(listRepoFiles(dir).sort()).toEqual([
        '.gitignore',
        'tracked.rs',
        'untracked.rs',
      ]);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });
});

describe('parseBaseRefArg', () => {
  it('parses --base-ref forms and returns null when omitted', () => {
    expect(parseBaseRefArg([])).toBeNull();
    expect(parseBaseRefArg(['--base-ref', 'origin/main'])).toBe('origin/main');
    expect(parseBaseRefArg(['--base-ref=FETCH_HEAD'])).toBe('FETCH_HEAD');
  });

  it('rejects missing, empty, or flag-like values', () => {
    expect(() => parseBaseRefArg(['--base-ref'])).toThrow(/Missing value/);
    expect(() => parseBaseRefArg(['--base-ref='])).toThrow(
      /Invalid --base-ref/,
    );
    expect(() => parseBaseRefArg(['--base-ref', '--evil'])).toThrow(
      /Invalid --base-ref/,
    );
  });
});

describe('listNewCapCandidates', () => {
  it('lists entries absent from base and not renamed from a base entry', () => {
    const base = {
      eslint: {'src/a.ts': 400, 'src/old.ts': 550},
      nonEslint: {'src/b.rs': 800},
    };
    const head = {
      eslint: {'src/a.ts': 400, 'src/moved.ts': 550, 'tests/fixtures.ts': 600},
      nonEslint: {'src/b.rs': 800, 'e2e/verify_site.py': 900},
    };
    const renames = new Map([['src/moved.ts', 'src/old.ts']]);
    expect(listNewCapCandidates(base, head, renames)).toEqual({
      eslint: ['tests/fixtures.ts'],
      nonEslint: ['e2e/verify_site.py'],
    });
  });
});

describe('compareCapsAgainstBase', () => {
  const base = {
    eslint: {'src/a.ts': 400, 'src/drop.ts': 380},
    nonEslint: {'src/b.rs': 600},
  };

  it('allows unchanged, lowered, and removed caps', () => {
    const head = {eslint: {'src/a.ts': 390}, nonEslint: {'src/b.rs': 600}};
    expect(compareCapsAgainstBase(base, head)).toEqual([]);
  });

  it('blocks cap increases and newly added entries in both sections', () => {
    const head = {
      eslint: {'src/a.ts': 401, 'src/new.ts': 360},
      nonEslint: {'src/b.rs': 601, 'src/new.rs': 510},
    };
    const errors = compareCapsAgainstBase(base, head);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toContain('src/a.ts');
    expect(errors[1]).toContain('src/new.ts');
    expect(errors[2]).toContain('src/b.rs');
    expect(errors[3]).toContain('src/new.rs');
  });

  it('preserves caps across renames unless the renamed cap increases', () => {
    const renames = new Map([['src/a-moved.ts', 'src/a.ts']]);
    expect(
      compareCapsAgainstBase(
        base,
        {eslint: {'src/a-moved.ts': 400}, nonEslint: {}},
        renames,
      ),
    ).toEqual([]);
    const errors = compareCapsAgainstBase(
      base,
      {eslint: {'src/a-moved.ts': 405}, nonEslint: {}},
      renames,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('renamed from "src/a.ts"');
  });

  it('allows grandfathered entries at or below unmodified base line counts', () => {
    const grandfathered = {
      eslint: {'tests/fixtures.ts': 588},
      nonEslint: {'e2e/verify_site.py': 900},
    };
    const errors = compareCapsAgainstBase(
      base,
      {
        eslint: {'src/a.ts': 400, 'tests/fixtures.ts': 588},
        nonEslint: {'src/b.rs': 600, 'e2e/verify_site.py': 890},
      },
      undefined,
      grandfathered,
    );
    expect(errors).toEqual([]);
  });

  it('rejects grandfathered caps padded above unmodified base line counts', () => {
    const grandfathered = {
      eslint: {'tests/fixtures.ts': 588},
      nonEslint: {'e2e/verify_site.py': 900},
    };
    const errors = compareCapsAgainstBase(
      base,
      {
        eslint: {'tests/fixtures.ts': 589},
        nonEslint: {'e2e/verify_site.py': 901},
      },
      undefined,
      grandfathered,
    );
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain(
      'grandfathered cap (589) exceeds unmodified base line count (588)',
    );
    expect(errors[1]).toContain(
      'grandfathered cap (901) exceeds unmodified base line count (900)',
    );
  });
});

async function withGrandfatherRepo(
  run: (
    dir: string,
    git: (...args: string[]) => string,
  ) => void | Promise<void>,
): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'size-caps-gf-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, {cwd: dir, encoding: 'utf8'});
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test User');
    fs.writeFileSync(path.join(dir, 'fixtures.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(dir, 'modified.ts'), 'export const b = 1;\n');
    fs.writeFileSync(path.join(dir, 'staged.ts'), 'export const s = 1;\n');
    fs.writeFileSync(path.join(dir, 'deleted.ts'), 'export const d = 1;\n');
    fs.writeFileSync(path.join(dir, 'renamed.ts'), 'export const r = 1;\n');
    fs.writeFileSync(path.join(dir, 'verify_site.py'), 'x = 1\n');
    fs.writeFileSync(
      path.join(dir, 'file-size-caps.json'),
      JSON.stringify({eslint: {}, nonEslint: {}}),
    );
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    await run(dir, git);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

describe('isUnmodifiedFromBase', () => {
  it('returns true for unmodified files and false for modified, staged, deleted, renamed, and new files', async () => {
    await withGrandfatherRepo((dir, git) => {
      fs.writeFileSync(path.join(dir, 'modified.ts'), 'export const b = 2;\n');
      fs.writeFileSync(path.join(dir, 'staged.ts'), 'export const s = 2;\n');
      git('add', 'staged.ts');
      fs.rmSync(path.join(dir, 'deleted.ts'));
      git('mv', 'renamed.ts', 'renamed-new.ts');
      fs.writeFileSync(path.join(dir, 'new-file.ts'), 'export const c = 1;\n');

      expect(isUnmodifiedFromBase(dir, 'HEAD', 'fixtures.ts')).toBe(true);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'verify_site.py')).toBe(true);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'modified.ts')).toBe(false);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'staged.ts')).toBe(false);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'deleted.ts')).toBe(false);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'renamed.ts')).toBe(false);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'renamed-new.ts')).toBe(false);
      expect(isUnmodifiedFromBase(dir, 'HEAD', 'new-file.ts')).toBe(false);
    });
  });
});

describe('checkCapsAgainstBaseRef', () => {
  it('checks manifest changes and git mv renames against a base commit', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'size-caps-ratchet-'));
    const git = (...args: string[]) =>
      execFileSync('git', args, {cwd: dir, encoding: 'utf8'});
    try {
      git('init', '-q');
      git('config', 'user.email', 'test@example.com');
      git('config', 'user.name', 'Test User');
      const baseCaps = {eslint: {'legacy.ts': 400}, nonEslint: {}};
      fs.writeFileSync(
        path.join(dir, 'legacy.ts'),
        Array.from({length: 400}, (_, i) => `export const v${i} = ${i};`).join(
          '\n',
        ),
      );
      fs.writeFileSync(
        path.join(dir, 'file-size-caps.json'),
        JSON.stringify(baseCaps),
      );
      git('add', '.');
      git('commit', '-q', '-m', 'base');

      expect(checkCapsAgainstBaseRef(dir, 'HEAD', baseCaps)).toEqual([]);
      expect(
        checkCapsAgainstBaseRef(dir, 'HEAD', {
          eslint: {'legacy.ts': 401},
          nonEslint: {},
        }),
      ).toHaveLength(1);
      expect(
        checkCapsAgainstBaseRef(dir, 'HEAD', {
          eslint: {'legacy.ts': 400, 'added.ts': 360},
          nonEslint: {},
        }),
      ).toHaveLength(1);

      git('mv', 'legacy.ts', 'legacy-renamed.ts');
      expect(
        checkCapsAgainstBaseRef(dir, 'HEAD', {
          eslint: {'legacy-renamed.ts': 400},
          nonEslint: {},
        }),
      ).toEqual([]);
      expect(
        checkCapsAgainstBaseRef(dir, 'HEAD', {
          eslint: {'legacy-renamed.ts': 402},
          nonEslint: {},
        }),
      ).toHaveLength(1);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });

  it('allows unmodified pre-existing files at their exact base line count', async () => {
    await withGrandfatherRepo((dir) => {
      const counts = {
        eslint: {'fixtures.ts': 588},
        nonEslint: {'verify_site.py': 900},
      };
      const errors = checkCapsAgainstBaseRef(
        dir,
        'HEAD',
        {eslint: {'fixtures.ts': 588}, nonEslint: {'verify_site.py': 900}},
        'file-size-caps.json',
        counts,
      );
      expect(errors).toEqual([]);
    });
  });

  it('rejects padding above unmodified base line counts', async () => {
    await withGrandfatherRepo((dir) => {
      const counts = {
        eslint: {'fixtures.ts': 588},
        nonEslint: {'verify_site.py': 900},
      };
      const errors = checkCapsAgainstBaseRef(
        dir,
        'HEAD',
        {eslint: {'fixtures.ts': 589}, nonEslint: {'verify_site.py': 901}},
        'file-size-caps.json',
        counts,
      );
      expect(errors).toHaveLength(2);
    });
  });

  it('rejects newly created and modified files even when counts are supplied', async () => {
    await withGrandfatherRepo((dir) => {
      fs.writeFileSync(path.join(dir, 'modified.ts'), 'export const b = 2;\n');
      fs.writeFileSync(path.join(dir, 'new-file.ts'), 'export const c = 1;\n');
      const counts = {
        eslint: {'modified.ts': 600, 'new-file.ts': 550},
        nonEslint: {},
      };
      const errors = checkCapsAgainstBaseRef(
        dir,
        'HEAD',
        {eslint: {'modified.ts': 600, 'new-file.ts': 550}, nonEslint: {}},
        'file-size-caps.json',
        counts,
      );
      expect(errors).toHaveLength(2);
    });
  });
});

describe('checkBaseRefCaps', () => {
  it('validates against baseRef without invoking ESLint when no new ESLint caps exist', async () => {
    await withGrandfatherRepo(async (dir) => {
      const errors = await checkBaseRefCaps(
        dir,
        'HEAD',
        {eslint: {}, nonEslint: {'verify_site.py': 900}},
        {},
      );
      expect(errors).toHaveLength(1);
    });
  });

  it('measures new ESLint cap candidates in an isolated temp repo for exact grandfathering', async () => {
    await withGrandfatherRepo(async (dir, git) => {
      fs.writeFileSync(
        path.join(dir, 'eslint.config.mjs'),
        'export default [];\n',
      );
      fs.writeFileSync(
        path.join(dir, 'big.ts'),
        Array.from({length: 505}, (_, i) => `export const v${i} = ${i};`).join(
          '\n',
        ),
      );
      git('add', 'eslint.config.mjs', 'big.ts');
      git('commit', '-q', '-m', 'add big file');

      const errors = await checkBaseRefCaps(
        dir,
        'HEAD',
        {eslint: {'big.ts': 505}, nonEslint: {}},
        {},
      );
      expect(errors).toEqual([]);
    });
  });
});
