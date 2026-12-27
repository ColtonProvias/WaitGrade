/**
 * @fileoverview Unit tests for the cross-language file-size cap checker.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  countCodeLines,
  evaluateCaps,
  getNonEslintLimit,
  listRepoFiles,
  tightenCaps,
} from '../scripts/check-file-size-limits.js';
import {
  checkCapsAgainstBaseRef,
  compareCapsAgainstBase,
  parseBaseRefArg,
} from '../scripts/file-size-cap-ratchet.js';

describe('getNonEslintLimit', () => {
  it('assigns default limits by language and CUE scope', () => {
    expect(getNonEslintLimit('crates/waitgrade-core/src/raptor.rs')).toBe(500);
    expect(getNonEslintLimit('tests/e2e/verify_site.py')).toBe(350);
    expect(getNonEslintLimit('config/vet_test.sh')).toBe(350);
    expect(getNonEslintLimit('src/styles/islands.css')).toBe(350);
    expect(getNonEslintLimit('config/schema/schema.cue')).toBe(350);
    expect(getNonEslintLimit('config/validate.cue')).toBe(350);
    expect(getNonEslintLimit('config/config.cue')).toBe(350);
  });

  it('excludes declarative CUE data, generated dirs, and ESLint files', () => {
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
  const tracked = ['src/a.rs', 'src/b.rs', 'src/c.ts'];

  it('passes when files are at or slightly below their recorded cap', () => {
    const res = evaluateCaps(
      tracked,
      {'src/a.rs': 600, 'src/b.rs': 595},
      {
        eslint: {'src/c.ts': 400},
        nonEslint: {'src/a.rs': 600, 'src/b.rs': 600},
      },
    );
    expect(res.errors).toEqual([]);
    expect(res.checkedCount).toBe(2);
  });

  it('fails when a capped file grows by one line or drops within default cap', () => {
    const res = evaluateCaps(
      tracked,
      {'src/a.rs': 601, 'src/b.rs': 500},
      {
        eslint: {'src/c.ts': 400},
        nonEslint: {'src/a.rs': 600, 'src/b.rs': 600},
      },
    );
    expect(res.errors).toHaveLength(2);
    expect(res.errors[0]).toContain('exceeds cap of 600');
    expect(res.errors[1]).toContain(
      '<= 500 lines; remove from file-size-caps.json',
    );
  });

  it('fails on deleted/stale entries in eslint and nonEslint manifests', () => {
    const res = evaluateCaps(
      tracked,
      {},
      {eslint: {'src/gone.ts': 400}, nonEslint: {'src/gone.rs': 600}},
    );
    expect(res.errors).toHaveLength(2);
  });
});

describe('tightenCaps', () => {
  it('lowers shrunk caps and prunes entries at or below default limit', () => {
    const res = tightenCaps(
      {
        eslint: {'src/a.ts': 420, 'src/b.ts': 380},
        nonEslint: {'src/c.rs': 700, 'src/d.rs': 550},
      },
      {'src/a.ts': 390},
      {'src/c.rs': 650, 'src/d.rs': 499},
    );
    expect(res.errors).toEqual([]);
    expect(res.manifest).toEqual({
      eslint: {'src/a.ts': 390},
      nonEslint: {'src/c.rs': 650},
    });
    expect(res.tightened).toHaveLength(2);
    expect(res.removed).toEqual(['src/b.ts', 'src/d.rs']);
  });

  it('refuses to raise recorded caps', () => {
    const res = tightenCaps(
      {eslint: {'src/a.ts': 400}, nonEslint: {'src/c.rs': 600}},
      {'src/a.ts': 405},
      {'src/c.rs': 610},
    );
    expect(res.errors).toHaveLength(2);
    expect(res.manifest.eslint['src/a.ts']).toBe(400);
    expect(res.manifest.nonEslint['src/c.rs']).toBe(600);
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
});
