/**
 * Unified workspace verification runner (analogous to `bazel test //...`).
 * Runs WaitGrade's lint, schema, drift, Rust, unit, build, E2E, a11y, and
 * visual checks from a single stage manifest shared with `.github/workflows/ci.yml`.
 */

import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {
  VERIFY_STAGES,
  type VerifyCommand,
  type VerifyStage,
} from './verify-stages.ts';

export {VERIFY_STAGES, type VerifyCommand, type VerifyStage};

/** Parsed CLI options controlling stage selection and execution behavior. */
export interface VerifyOptions {
  readonly only: readonly string[];
  readonly skip: readonly string[];
  readonly fast: boolean;
  readonly keepGoing: boolean;
  readonly list: boolean;
  readonly dryRun: boolean;
  readonly help: boolean;
}

/** Execution result for one verification stage. */
export interface StageResult {
  readonly name: string;
  readonly status: 'passed' | 'failed';
  readonly durationMs: number;
  readonly failedCommand?: string;
  readonly exitCode?: number;
}

/** Outcome returned by an injected command executor. */
export interface CommandOutcome {
  readonly exitCode: number;
  readonly stdout?: string;
}

/** Injectable dependencies for deterministic testing of `runVerifyWorkspace`. */
export interface VerifyRunnerDeps {
  readonly runCommand?: (command: VerifyCommand) => CommandOutcome;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

function splitStageList(rawValues: readonly string[] | undefined): string[] {
  if (!rawValues) {
    return [];
  }
  const result: string[] = [];
  for (const raw of rawValues) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        result.push(trimmed);
      }
    }
  }
  return result;
}

/** Parses CLI arguments for the workspace verification runner. */
export function parseVerifyArgs(argv: readonly string[]): VerifyOptions {
  const {values} = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      only: {type: 'string', multiple: true},
      skip: {type: 'string', multiple: true},
      fast: {type: 'boolean', default: false},
      'keep-going': {type: 'boolean', short: 'k', default: false},
      list: {type: 'boolean', default: false},
      'dry-run': {type: 'boolean', default: false},
      help: {type: 'boolean', short: 'h', default: false},
    },
  });

  return {
    only: splitStageList(values.only),
    skip: splitStageList(values.skip),
    fast: values.fast,
    keepGoing: values['keep-going'],
    list: values.list,
    dryRun: values['dry-run'],
    help: values.help,
  };
}

/** Formats a single command invocation for logs and summaries. */
export function formatCommand(command: VerifyCommand): string {
  if (command.label) {
    return command.label;
  }
  return [command.cmd, ...command.args].join(' ');
}

/** Resolves the ordered subset of stages matching CLI selection flags. */
export function resolveSelectedStages(
  options: VerifyOptions,
  stages: readonly VerifyStage[] = VERIFY_STAGES,
): VerifyStage[] {
  if (options.fast && options.only.length > 0) {
    throw new Error('Cannot combine --fast with --only.');
  }

  const validNames = new Set(stages.map((s) => s.name));
  const validList = stages.map((s) => s.name).join(', ');
  for (const name of [...options.only, ...options.skip]) {
    if (!validNames.has(name)) {
      throw new Error(`Unknown stage "${name}". Valid stages: ${validList}`);
    }
  }

  const onlySet = options.only.length > 0 ? new Set(options.only) : null;
  const skipSet = new Set(options.skip);
  const selected = stages.filter((stage) => {
    if (options.fast && !stage.fast) {
      return false;
    }
    if (onlySet && !onlySet.has(stage.name)) {
      return false;
    }
    return !skipSet.has(stage.name);
  });

  if (selected.length === 0) {
    throw new Error('No verification stages selected.');
  }
  return selected;
}

function defaultRunCommand(command: VerifyCommand): CommandOutcome {
  const env = command.env ? {...process.env, ...command.env} : process.env;
  if (command.expectEmptyStdout) {
    const res = spawnSync(command.cmd, [...command.args], {
      env,
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', 'inherit'],
    });
    if (res.error) {
      throw res.error;
    }
    return {exitCode: res.status ?? 1, stdout: res.stdout ?? ''};
  }
  const res = spawnSync(command.cmd, [...command.args], {
    env,
    stdio: 'inherit',
  });
  if (res.error) {
    throw res.error;
  }
  return {exitCode: res.status ?? 1};
}

function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

/** Formats an aligned pass/fail summary table for completed stages. */
export function formatSummary(results: readonly StageResult[]): string {
  const nameWidth = Math.max(5, ...results.map((r) => r.name.length));
  const totalMs = results.reduce((sum, r) => sum + r.durationMs, 0);
  const lines = ['', 'Verification Summary', '-'.repeat(nameWidth + 24)];
  for (const r of results) {
    const status = r.status === 'passed' ? 'PASS' : 'FAIL';
    const detail = r.failedCommand ? ` (${r.failedCommand})` : '';
    lines.push(
      `${r.name.padEnd(nameWidth)}  ${status}  ${formatDuration(r.durationMs).padStart(8)}${detail}`,
    );
  }
  lines.push('-'.repeat(nameWidth + 24));
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const overall = failedCount === 0 ? 'PASS' : `FAIL (${failedCount})`;
  lines.push(
    `${'TOTAL'.padEnd(nameWidth)}  ${overall}  ${formatDuration(totalMs).padStart(8)}`,
  );
  return lines.join('\n');
}

/** Executes selected verification stages and returns per-stage results. */
export function runVerifyWorkspace(
  options: VerifyOptions,
  deps: VerifyRunnerDeps = {},
  stages: readonly VerifyStage[] = VERIFY_STAGES,
): StageResult[] {
  const selected = resolveSelectedStages(options, stages);
  const log = deps.log ?? ((line: string) => console.log(line));
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const now = deps.now ?? (() => Date.now());
  const results: StageResult[] = [];

  for (let i = 0; i < selected.length; i += 1) {
    const stage = selected[i];
    log(
      `\n==> [${i + 1}/${selected.length}] ${stage.name}: ${stage.description}`,
    );
    const startedAt = now();
    let failedCommand: string | undefined;
    let exitCode: number | undefined;

    for (const command of stage.commands) {
      const rendered = formatCommand(command);
      if (options.dryRun) {
        log(`    [dry-run] ${rendered}`);
        continue;
      }
      log(`    $ ${rendered}`);
      const outcome = runCommand(command);
      if (outcome.exitCode !== 0) {
        failedCommand = rendered;
        exitCode = outcome.exitCode;
        break;
      }
      if (
        command.expectEmptyStdout &&
        (outcome.stdout ?? '').trim().length > 0
      ) {
        log(outcome.stdout ?? '');
        log(`    Expected empty stdout from: ${rendered}`);
        failedCommand = rendered;
        exitCode = 1;
        break;
      }
    }

    const durationMs = Math.max(0, now() - startedAt);
    if (failedCommand !== undefined) {
      results.push({
        name: stage.name,
        status: 'failed',
        durationMs,
        failedCommand,
        exitCode,
      });
      if (!options.keepGoing) {
        break;
      }
    } else {
      results.push({name: stage.name, status: 'passed', durationMs});
    }
  }

  log(formatSummary(results));
  return results;
}

function printHelp(): void {
  console.log(
    [
      'Usage: npm run verify -- [options]',
      '',
      'Options:',
      '  --only <names>    Run only listed stages (repeatable or comma-separated)',
      '  --skip <names>    Skip listed stages (repeatable or comma-separated)',
      '  --fast            Run fast inner-loop stages (lint-web, lint-py, schemas, unit)',
      '  -k, --keep-going  Continue running remaining stages after a failure',
      '  --list            Print available verification stages and exit',
      '  --dry-run         Print planned commands without executing them',
      '  -h, --help        Show this help message',
    ].join('\n'),
  );
}

function main(): void {
  try {
    const options = parseVerifyArgs(process.argv.slice(2));
    if (options.help) {
      printHelp();
      return;
    }
    if (options.list) {
      for (const stage of VERIFY_STAGES) {
        const tag = stage.fast ? ' [fast]' : '';
        console.log(`${stage.name.padEnd(12)}${tag} ${stage.description}`);
      }
      return;
    }
    const results = runVerifyWorkspace(options);
    if (results.some((r) => r.status === 'failed')) {
      process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
