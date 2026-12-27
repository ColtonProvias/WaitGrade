/**
 * Canonical workspace verification stage manifest shared by
 * `scripts/verify-workspace.ts` and `.github/workflows/ci.yml`.
 */

/** Single command executed inside a verification stage. */
export interface VerifyCommand {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly expectEmptyStdout?: boolean;
  readonly label?: string;
}

/** Named verification stage grouping one or more ordered commands. */
export interface VerifyStage {
  readonly name: string;
  readonly description: string;
  readonly fast: boolean;
  readonly commands: readonly VerifyCommand[];
}

/** Canonical ordered workspace verification stages. */
export const VERIFY_STAGES: readonly VerifyStage[] = [
  {
    name: 'lint-web',
    description:
      'Worker types, lint, format, size caps, licenses, and typecheck',
    fast: true,
    commands: [
      {cmd: 'npm', args: ['run', 'cf-typegen']},
      {cmd: 'npm', args: ['run', 'lint']},
      {cmd: 'npm', args: ['run', 'typecheck']},
    ],
  },
  {
    name: 'lint-py',
    description: 'Python Ruff lint and format checks',
    fast: true,
    commands: [{cmd: 'npm', args: ['run', 'lint:py']}],
  },
  {
    name: 'schemas',
    description: 'CUE config validation and Cap’n Proto schema checks',
    fast: true,
    commands: [
      {cmd: 'npm', args: ['run', 'config:vet']},
      {cmd: 'npm', args: ['run', 'schema:check']},
    ],
  },
  {
    name: 'wasm-drift',
    description: 'Rebuild WASM, verify binary guards, and check ts-rs drift',
    fast: false,
    commands: [
      {cmd: 'npm', args: ['run', 'build:wasm']},
      {cmd: 'npm', args: ['run', 'wasm:check']},
      {cmd: 'npm', args: ['run', 'ts:gen']},
      {
        cmd: 'git',
        args: [
          'diff',
          '--exit-code',
          '--',
          'src/core/wasm/waitgrade_wasm.wasm',
          'src/core/generated/',
        ],
      },
      {
        cmd: 'git',
        args: ['status', '--porcelain', '--', 'src/core/generated/'],
        expectEmptyStdout: true,
      },
    ],
  },
  {
    name: 'fixture',
    description: 'Mini GTFS fixture pipeline verification',
    fast: false,
    commands: [{cmd: 'npm', args: ['run', 'fixture:check']}],
  },
  {
    name: 'rust',
    description: 'Rust format, Clippy, and Cargo workspace tests',
    fast: false,
    commands: [
      {cmd: 'npm', args: ['run', 'lint:rs']},
      {cmd: 'cargo', args: ['test', '--workspace']},
    ],
  },
  {
    name: 'unit',
    description: 'Vitest unit, CUE, WASM, sync, and shard tests',
    fast: true,
    commands: [{cmd: 'npm', args: ['test']}],
  },
  {
    name: 'build-check',
    description:
      'Build Worker bundle and verify asset, dry-run, and size gates',
    fast: false,
    commands: [
      {cmd: 'npm', args: ['run', 'cf-typegen']},
      {cmd: 'npm', args: ['run', 'build']},
      {cmd: 'npm', args: ['run', 'verify:build']},
      {
        cmd: 'npx',
        args: ['cf', 'deploy', '--prebuilt', '--dry-run'],
        env: {CF_SEND_TELEMETRY: 'false'},
      },
      {cmd: 'npm', args: ['run', 'bundle:check']},
    ],
  },
  {
    name: 'e2e',
    description: 'Chromium end-to-end verification suite',
    fast: false,
    commands: [{cmd: 'npm', args: ['run', 'verify:e2e']}],
  },
  {
    name: 'a11y',
    description: 'Playwright WCAG 2.2 AA accessibility audit',
    fast: false,
    commands: [{cmd: 'npm', args: ['run', 'test:a11y']}],
  },
  {
    name: 'visual',
    description: 'Playwright component and full-page visual diff suite',
    fast: false,
    commands: [{cmd: 'npm', args: ['run', 'test:visual']}],
  },
];
