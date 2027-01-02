import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  VERIFY_STAGES,
  type VerifyCommand,
  parseVerifyArgs,
  resolveSelectedStages,
  runVerifyWorkspace,
} from './verify-workspace.js';

const REPO_ROOT = process.cwd();

describe('parseVerifyArgs', () => {
  it('parses defaults and all supported flags', () => {
    expect(parseVerifyArgs([])).toEqual({
      only: [],
      skip: [],
      fast: false,
      keepGoing: false,
      list: false,
      dryRun: false,
      help: false,
    });

    expect(
      parseVerifyArgs([
        '--only',
        'unit,lint-web',
        '--only',
        'schemas',
        '--skip',
        'rendering',
        '-k',
        '--dry-run',
      ]),
    ).toEqual({
      only: ['unit', 'lint-web', 'schemas'],
      skip: ['rendering'],
      fast: false,
      keepGoing: true,
      list: false,
      dryRun: true,
      help: false,
    });

    expect(parseVerifyArgs(['--fast', '--list', '--help'])).toEqual({
      only: [],
      skip: [],
      fast: true,
      keepGoing: false,
      list: true,
      dryRun: false,
      help: true,
    });
  });
});

describe('resolveSelectedStages', () => {
  it('preserves canonical order and supports --fast, --only, and --skip', () => {
    const all = resolveSelectedStages(parseVerifyArgs([]));
    expect(all.map((s) => s.name)).toEqual(VERIFY_STAGES.map((s) => s.name));

    const fast = resolveSelectedStages(parseVerifyArgs(['--fast']));
    expect(fast.map((s) => s.name)).toEqual([
      'lint-web',
      'lint-py',
      'schemas',
      'unit',
    ]);

    const onlyOrdered = resolveSelectedStages(
      parseVerifyArgs(['--only', 'e2e,lint-web', '--skip', 'e2e']),
    );
    expect(onlyOrdered.map((s) => s.name)).toEqual(['lint-web']);
  });

  it('rejects unknown stage names, --fast + --only, and empty selections', () => {
    expect(() =>
      resolveSelectedStages(parseVerifyArgs(['--only', 'bogus'])),
    ).toThrow(/Unknown stage "bogus"/);
    expect(() =>
      resolveSelectedStages(parseVerifyArgs(['--fast', '--only', 'unit'])),
    ).toThrow(/Cannot combine --fast with --only/);
    expect(() =>
      resolveSelectedStages(
        parseVerifyArgs(['--only', 'unit', '--skip', 'unit']),
      ),
    ).toThrow(/No verification stages selected/);
  });
});

describe('runVerifyWorkspace', () => {
  it('stops on first failure by default and continues with --keep-going', () => {
    const calls: string[] = [];
    const logs: string[] = [];
    const run = (cmd: VerifyCommand) => {
      const rendered = `${cmd.cmd} ${cmd.args.join(' ')}`;
      calls.push(rendered);
      return {exitCode: rendered === 'npm run lint:py' ? 2 : 0};
    };

    const failFast = runVerifyWorkspace(
      parseVerifyArgs(['--only', 'lint-web,lint-py,unit']),
      {runCommand: run, log: (line) => logs.push(line)},
    );
    expect(failFast.map((r) => [r.name, r.status])).toEqual([
      ['lint-web', 'passed'],
      ['lint-py', 'failed'],
    ]);
    expect(calls).not.toContain('npm test');

    calls.length = 0;
    const keepGoing = runVerifyWorkspace(
      parseVerifyArgs(['--only', 'lint-web,lint-py,unit', '--keep-going']),
      {runCommand: run, log: () => undefined},
    );
    expect(keepGoing.map((r) => [r.name, r.status])).toEqual([
      ['lint-web', 'passed'],
      ['lint-py', 'failed'],
      ['unit', 'passed'],
    ]);
    expect(calls).toContain('npm test');
  });

  it('enforces expectEmptyStdout and preserves command env overrides', () => {
    const seenEnvs: Array<Readonly<Record<string, string>> | undefined> = [];

    const failedDrift = runVerifyWorkspace(
      parseVerifyArgs(['--only', 'wasm-drift']),
      {
        runCommand: (cmd) => ({
          exitCode: 0,
          stdout: cmd.expectEmptyStdout ? '?? src/core/generated/new.ts\n' : '',
        }),
        log: () => undefined,
      },
    );
    expect(failedDrift[0]?.status).toBe('failed');
    expect(failedDrift[0]?.failedCommand).toContain('git status --porcelain');

    const wasmDriftStage = VERIFY_STAGES.find((s) => s.name === 'wasm-drift');
    const gitDiffCmd = wasmDriftStage?.commands.find(
      (c) => c.cmd === 'git' && c.args[0] === 'diff',
    );
    expect(gitDiffCmd?.args).toEqual([
      'diff',
      '--exit-code',
      '--',
      'src/core/generated/',
    ]);

    const buildRes = runVerifyWorkspace(
      parseVerifyArgs(['--only', 'build-check']),
      {
        runCommand: (cmd) => {
          seenEnvs.push(cmd.env);
          return {exitCode: 0};
        },
        log: () => undefined,
      },
    );
    expect(buildRes[0]?.status).toBe('passed');
    expect(seenEnvs).toContainEqual({CF_SEND_TELEMETRY: 'false'});
  });

  it('invokes zero commands under --dry-run', () => {
    let called = 0;
    const results = runVerifyWorkspace(parseVerifyArgs(['--dry-run']), {
      runCommand: () => {
        called += 1;
        return {exitCode: 0};
      },
      log: () => undefined,
    });
    expect(called).toBe(0);
    expect(results).toHaveLength(VERIFY_STAGES.length);
    expect(results.every((r) => r.status === 'passed')).toBe(true);
  });
});

describe('.github/workflows/ci.yml verify stage parity', () => {
  it('wires every CI-managed stage from VERIFY_STAGES with zero unknown names', () => {
    const ciYml = readFileSync(
      join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf-8',
    );
    const matches = [
      ...ciYml.matchAll(/npm run verify -- --only ([a-z0-9,-]+)/g),
    ];
    const wired = new Set<string>();
    for (const match of matches) {
      for (const name of match[1].split(',')) {
        wired.add(name);
      }
    }

    const valid = new Set(VERIFY_STAGES.map((s) => s.name));
    for (const name of wired) {
      expect(
        valid.has(name),
        `ci.yml references unknown verify stage "${name}"`,
      ).toBe(true);
    }

    expect([...wired].sort()).toEqual([
      'a11y',
      'build-check',
      'e2e',
      'fixture',
      'lint-web',
      'rendering',
      'rust',
      'schemas',
      'unit',
      'wasm-drift',
    ]);
  });
});
