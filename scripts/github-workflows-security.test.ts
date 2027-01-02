import {readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const WORKFLOWS_DIR = join(REPO_ROOT, '.github', 'workflows');
const ACTIONS_DIR = join(REPO_ROOT, '.github', 'actions');

const SHA_PINNED_USES = /^[^@\s]+@[0-9a-f]{40}(?:\s+#\s+\S.*)?$/;

function listWorkflowFiles(): string[] {
  return readdirSync(WORKFLOWS_DIR)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort()
    .map((f) => join(WORKFLOWS_DIR, f));
}

function listActionFiles(): string[] {
  return readdirSync(ACTIONS_DIR, {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((dir) => join(ACTIONS_DIR, dir, 'action.yml'));
}

function extractTopLevelPermissionsBlock(content: string): string | null {
  const lines = content.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => /^permissions:\s*/.test(line));
  if (startIdx === -1) {
    return null;
  }

  const firstLine = lines[startIdx];
  const inlineVal = firstLine.replace(/^permissions:\s*/, '').trim();
  if (inlineVal) {
    return inlineVal;
  }

  const blockLines: string[] = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || /^\s*#/.test(line)) {
      blockLines.push(line);
      continue;
    }
    if (/^\S/.test(line)) {
      break;
    }
    blockLines.push(line);
  }
  return blockLines.join('\n');
}

function extractExternalUses(content: string): string[] {
  const refs: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:-\s*)?uses:\s*(.+?)\s*$/);
    if (!match) {
      continue;
    }
    const raw = match[1].replace(/^['"]|['"]$/g, '');
    if (raw.startsWith('./')) {
      continue;
    }
    refs.push(raw);
  }
  return refs;
}

function findExpressionsInRunBlocks(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];
  let inRunBlock = false;
  let runIndent = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (inRunBlock) {
      if (trimmed === '') {
        continue;
      }
      const indent = line.search(/\S/);
      if (indent > runIndent) {
        if (line.includes('${{')) {
          violations.push(`line ${i + 1}: ${trimmed}`);
        }
        continue;
      }
      inRunBlock = false;
    }

    const match = line.match(/^(\s*)(?:-\s*)?run:\s*(.*)$/);
    if (!match) {
      continue;
    }
    const [, indentStr, rest] = match;
    if (/^[|>][+-]?$/.test(rest.trim())) {
      inRunBlock = true;
      runIndent = indentStr.length;
    } else if (rest.includes('${{')) {
      violations.push(`line ${i + 1}: ${trimmed}`);
    }
  }
  return violations;
}

describe('.github workflows and composite actions security hardening', () => {
  it('sets top-level read-only permissions with contents: read on every workflow', () => {
    const files = listWorkflowFiles();
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      const block = extractTopLevelPermissionsBlock(content);
      expect(
        block,
        `${file} must declare top-level permissions`,
      ).not.toBeNull();
      expect(block, `${file} must include contents: read`).toMatch(
        /\bcontents:\s*read\b/,
      );
      expect(
        block,
        `${file} must not grant write permissions at top level`,
      ).not.toMatch(/\bwrite\b/);
    }
  });

  it('pins every external uses: reference to a full 40-char commit SHA', () => {
    const files = [...listWorkflowFiles(), ...listActionFiles()];
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      const externalUses = extractExternalUses(content);
      for (const ref of externalUses) {
        expect(ref, `${file} has unpinned action ${ref}`).toMatch(
          SHA_PINNED_USES,
        );
      }
    }
  });

  it('forbids direct ${{ ... }} interpolation inside run: blocks', () => {
    const files = [...listWorkflowFiles(), ...listActionFiles()];

    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      const violations = findExpressionsInRunBlocks(content);
      expect(
        violations,
        `${file} contains raw expression in run:\n${violations.join('\n')}`,
      ).toEqual([]);
    }
  });

  it('pins Python Playwright and any extra-pip-packages versions', () => {
    const pwAction = readFileSync(
      join(ACTIONS_DIR, 'setup-playwright', 'action.yml'),
      'utf-8',
    );
    expect(pwAction).toMatch(/playwright==\$\{PLAYWRIGHT_VERSION\}/);
    expect(pwAction).not.toMatch(/pip\s+install[^\n]*\bplaywright\b(?!==)/);

    const files = [...listWorkflowFiles(), ...listActionFiles()];
    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      const extraMatches = [
        ...content.matchAll(
          /^[ \t]*extra-pip-packages:[ \t]*['"]?([^'"\r\n]+)['"]?[ \t]*$/gm,
        ),
      ];
      for (const match of extraMatches) {
        const pkgs = match[1].trim().split(/\s+/).filter(Boolean);
        for (const pkg of pkgs) {
          expect(pkg, `${file} has unpinned pip package: ${pkg}`).toMatch(
            /^[A-Za-z0-9._-]+==[A-Za-z0-9._+-]+$/,
          );
        }
      }
    }
  });

  it('forbids cache-on-failure: true across workflows and actions', () => {
    const setupRust = readFileSync(
      join(ACTIONS_DIR, 'setup-rust', 'action.yml'),
      'utf-8',
    );
    expect(setupRust).toMatch(
      /cache-on-failure:[^\n]*\n(?:[ \t]+[^\n]+\n)*?[ \t]+default:[ \t]*'false'/,
    );

    const files = [...listWorkflowFiles(), ...listActionFiles()];
    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      expect(
        content,
        `${file} must not enable cache-on-failure: true (causes partial Rust cache poisoning)`,
      ).not.toMatch(/^[ \t]*cache-on-failure:[ \t]*['"]?true['"]?[ \t]*$/m);

      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const header = lines[i].match(/^([ \t]*)cache-on-failure:[ \t]*$/);
        if (!header) {
          continue;
        }
        const baseIndent = header[1].length;
        for (let j = i + 1; j < lines.length; j++) {
          const line = lines[j];
          if (line.trim() === '') {
            continue;
          }
          const indent = line.search(/\S/);
          if (indent <= baseIndent) {
            break;
          }
          expect(
            line,
            `${file} line ${j + 1}: cache-on-failure must not default to true`,
          ).not.toMatch(/^[ \t]*default:[ \t]*['"]?true['"]?[ \t]*$/);
        }
      }
    }
  });

  it('scopes refresh-gtfs.yml deploy lock, composite actions, and conditional verify gates', () => {
    const refreshYml = readFileSync(
      join(WORKFLOWS_DIR, 'refresh-gtfs.yml'),
      'utf-8',
    );
    expect(refreshYml).toMatch(/^\s{2}refresh:\s*$/m);
    expect(refreshYml).toMatch(/^\s{2}verify-rust-parity:\s*$/m);
    expect(refreshYml).toMatch(/^\s{2}verify-web-and-e2e:\s*$/m);
    expect(refreshYml).toMatch(/^\s{2}publish-r2-only:\s*$/m);
    expect(refreshYml).toMatch(/^\s{2}publish-and-deploy:\s*$/m);
    expect(refreshYml).toMatch(/^\s{2}report-failure:\s*$/m);

    expect(refreshYml).toContain('group: refresh-gtfs-pipeline');
    expect(refreshYml).toContain('group: waitgrade-production-deploy');
    expect(refreshYml).not.toContain('npm run ci:prod-changes');
    expect(refreshYml).not.toContain('CODE_CHANGED');
    expect(refreshYml).not.toContain('REASSEMBLE_REQUIRED');
    expect(refreshYml).toContain('./.github/actions/ensure-rust-binaries');
    expect(refreshYml).toContain('./.github/actions/setup-live-baseline');
    expect(refreshYml).toContain('./.github/actions/sync-r2-snapshots');
    expect(refreshYml).toContain('./.github/actions/deploy-worker');
    expect(refreshYml).toContain('./.github/actions/report-ci-failure');
    expect(refreshYml).toContain(
      "needs.verify-rust-parity.result == 'skipped'",
    );
    expect(refreshYml).toContain(
      "needs.verify-web-and-e2e.result == 'skipped'",
    );
    expect(refreshYml).toContain('include-hidden-files: true');

    const publishR2OnlySection = refreshYml.slice(
      refreshYml.indexOf('  publish-r2-only:'),
      refreshYml.indexOf('  publish-and-deploy:'),
    );
    expect(publishR2OnlySection).not.toMatch(/^\s+environment:\s*$/m);
    expect(publishR2OnlySection).not.toContain('deploy-worker');
    expect(publishR2OnlySection).not.toContain('purge-cache');

    const publishAndDeploySection = refreshYml.slice(
      refreshYml.indexOf('  publish-and-deploy:'),
      refreshYml.indexOf('  report-failure:'),
    );
    expect(publishAndDeploySection).toMatch(
      /environment:\s*\n\s+name:\s*production/,
    );
    expect(publishAndDeploySection).toContain('smoke-mode: refresh');
    expect(publishAndDeploySection).toContain(
      "purge-cache: ${{ needs.refresh.outputs.purge_cache == 'true' }}",
    );
    expect(publishAndDeploySection).not.toContain('material_changes');

    const reportSection = refreshYml.slice(
      refreshYml.indexOf('  report-failure:'),
    );
    expect(reportSection).toMatch(/issues:\s*write/);
    expect(reportSection).toContain(
      "issue-title: '[CI] Refresh GTFS Snapshots & Deploy failing'",
    );
  });

  it('wires ci.yml CD on main, Nix flake tooling, a11y gate, and opt-in purge_cache', () => {
    const ciYml = readFileSync(join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
    expect(ciYml).toMatch(
      /purge_cache:[\s\S]*?type:\s*boolean[\s\S]*?default:\s*false/,
    );
    expect(ciYml).toContain('./.github/actions/setup-nix');
    expect(ciYml).toContain('nix develop path:./nix -c actionlint');
    expect(ciYml).toContain('nix develop path:./nix -c ruff check e2e scripts');
    expect(ciYml).toContain(
      'nix develop path:./nix -c cargo deny check advisories licenses sources',
    );
    expect(ciYml).toContain('nix develop path:./nix -c cargo machete');
    expect(ciYml).toContain('./.github/actions/ensure-rust-binaries');
    expect(ciYml).toContain('./.github/actions/setup-live-baseline');
    expect(ciYml).toContain('deployments: read');
    expect(ciYml).toContain('npm run ci:prod-changes');
    expect(ciYml).toContain('npm run ci:check-purge');
    expect(ciYml).toContain('npm run ci:check-changed-feeds -- --base-sha');
    expect(ciYml).toContain('name: cloudflare-worker-output');
    expect(ciYml).toContain(
      "reassemble_required: ${{ steps.prod_changes.outputs.reassemble_required == 'true' || (github.event_name != 'pull_request' && steps.live_baseline.outputs.geo-cache-hit != 'true') }}",
    );
    expect(ciYml).toContain(
      "REASSEMBLE_REQUIRED: ${{ steps.prod_changes.outputs.reassemble_required == 'true' || steps.live_baseline.outputs.geo-cache-hit != 'true' }}",
    );

    const e2eSection = ciYml.slice(
      ciYml.indexOf('  e2e:'),
      ciYml.indexOf('  verify:'),
    );
    expect(e2eSection).toContain('name: cloudflare-worker-output');
    expect(e2eSection).not.toContain('npm run build');

    const verifySection = ciYml.slice(
      ciYml.indexOf('  verify:'),
      ciYml.indexOf('  deploy:'),
    );
    expect(verifySection).toContain(
      'needs: [lint, build-data, rust-test, unit-test, e2e, a11y, rendering]',
    );
    expect(verifySection).toContain('a11y=${A11Y_RESULT}');
    expect(verifySection).toContain('rendering=${RENDERING_RESULT}');

    const deploySection = ciYml.slice(
      ciYml.indexOf('  deploy:'),
      ciYml.indexOf('  report-deploy-failure:'),
    );
    expect(deploySection).toContain(
      'needs: [build-data, verify, rendering, a11y]',
    );
    expect(deploySection).toContain("github.ref == 'refs/heads/main'");
    expect(deploySection).toContain(
      "needs.build-data.outputs.code_changed == 'true' || needs.build-data.outputs.reassemble_required == 'true'",
    );
    expect(deploySection).toMatch(/environment:\s*\n\s+name:\s*production/);
    expect(deploySection).toContain('./.github/actions/sync-r2-snapshots');
    expect(deploySection).toContain('./.github/actions/deploy-worker');
    expect(deploySection).toContain(
      "purge-cache: ${{ (github.event_name == 'workflow_dispatch' && inputs.purge_cache == true) || (github.event_name == 'push' && needs.build-data.outputs.purge_cache == 'true') }}",
    );

    const reportSection = ciYml.slice(
      ciYml.indexOf('  report-deploy-failure:'),
    );
    expect(reportSection).toMatch(/issues:\s*write/);
    expect(reportSection).toContain('./.github/actions/report-ci-failure');
    expect(reportSection).toContain(
      "issue-title: '[CI] Main branch CI failing'",
    );
  });

  it('defines rollback.yml and hardened shared composite actions', () => {
    const rollbackYml = readFileSync(
      join(WORKFLOWS_DIR, 'rollback.yml'),
      'utf-8',
    );
    expect(rollbackYml).toContain('workflow_dispatch:');
    expect(rollbackYml).toContain('group: waitgrade-production-deploy');
    expect(rollbackYml).toMatch(/environment:\s*\n\s+name:\s*production/);
    expect(rollbackYml).toContain('npm run cf:rollback');
    expect(rollbackYml).toContain('npm run purge:cache');
    expect(rollbackYml).toContain('npm run smoke:live -- --mode full');

    const rustAction = readFileSync(
      join(ACTIONS_DIR, 'ensure-rust-binaries', 'action.yml'),
      'utf-8',
    );
    expect(rustAction).toContain('--profile release-cli');
    expect(rustAction).toContain("cache-on-failure: 'false'");

    const syncAction = readFileSync(
      join(ACTIONS_DIR, 'sync-r2-snapshots', 'action.yml'),
      'utf-8',
    );
    expect(syncAction).toContain('npm run publish:r2');
    expect(syncAction).toContain('scripts/publish-r2-feed-state.ts');

    const deployAction = readFileSync(
      join(ACTIONS_DIR, 'deploy-worker', 'action.yml'),
      'utf-8',
    );
    expect(deployAction).toContain('--print-active --best-effort');
    expect(deployAction).toContain('npx cf deploy --prebuilt');
    expect(deployAction).toContain('npm run cf:rollback -- --version-id');
    expect(deployAction).toContain('exit 1');

    const reportAction = readFileSync(
      join(ACTIONS_DIR, 'report-ci-failure', 'action.yml'),
      'utf-8',
    );
    expect(reportAction).toContain('gh label create "ci-failure"');
    expect(reportAction).toContain('gh label create "P0"');
    expect(reportAction).toContain('gh label create "P1"');
    expect(reportAction).toContain('gh label create "bug"');
    expect(reportAction).toContain('SEVERITY="P1"');
    expect(reportAction).toContain('*deploy*) SEVERITY="P0"');
    expect(reportAction).toContain('--add-label "${SEVERITY},bug"');
    expect(reportAction).toContain('--label "${SEVERITY}"');
    expect(reportAction).toContain('--label "bug"');
  });

  it('wires merge_group queue runs with live data, base-diff checks, and no deploy reporting', () => {
    const ciYml = readFileSync(join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
    expect(ciYml).toMatch(/^ {2}merge_group:\s*$/m);
    expect(ciYml).toContain('github.event.merge_group.base_sha');
    expect(ciYml).toContain(
      "if: github.event_name == 'pull_request' || github.event_name == 'merge_group'",
    );

    const reportSection = ciYml.slice(
      ciYml.indexOf('  report-deploy-failure:'),
    );
    expect(reportSection).toContain(
      "(github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
    );
    expect(reportSection).not.toContain('merge_group');
  });

  it('contains zero inline node -e scripts across all workflows', () => {
    const files = listWorkflowFiles().filter((f) => f.endsWith('.yml'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      expect(content, `${file} must not contain inline node -e`).not.toMatch(
        /\bnode\s+-e\b/,
      );
    }
  });

  it('preserves required Protect main status check names verbatim in ci.yml', () => {
    const yml = readFileSync(join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
    expect(yml).toContain(
      "Verify (CUE, Cap'n Proto, Rust/WASM, Lint, Typecheck, Build & E2E)",
    );
    expect(yml).toContain(
      'Structural Rendering Checks (Themes, Overflow, 2 Viewports)',
    );
  });

  it('wraps CUE-invoking npm scripts in nix develop and installs Nix in their jobs', () => {
    const cueScripts = [
      'npm run build:geo',
      'npm run refresh:gtfs',
      'npm run compile:shards',
      'npm run ci:check-changed-feeds',
      'npm run verify -- --only build-check',
      'npm run verify:build',
      'npm run test:snapshots',
    ];
    const nixPrefix = 'nix develop path:./nix -c ';
    const files = [...listWorkflowFiles(), ...listActionFiles()];
    const unwrappedViolations: string[] = [];

    for (const file of files) {
      const lines = readFileSync(file, 'utf-8').split(/\r?\n/);
      let inRunBlock = false;
      let runIndent = 0;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        let commandLine: string | null = null;

        if (inRunBlock) {
          if (trimmed === '') {
            continue;
          }
          const indent = line.search(/\S/);
          if (indent > runIndent) {
            commandLine = trimmed;
          } else {
            inRunBlock = false;
          }
        }

        if (commandLine === null) {
          const match = line.match(/^(\s*)(?:-\s*)?run:\s*(.*)$/);
          if (!match) {
            continue;
          }
          const [, indentStr, rest] = match;
          if (/^[|>][+-]?$/.test(rest.trim())) {
            inRunBlock = true;
            runIndent = indentStr.length;
            continue;
          }
          commandLine = rest.trim();
        }

        if (commandLine.startsWith('#')) {
          continue;
        }
        const matchedScript = cueScripts.find((cmd) =>
          commandLine.includes(cmd),
        );
        if (matchedScript && !commandLine.startsWith(nixPrefix)) {
          unwrappedViolations.push(`${file}:${i + 1}: ${commandLine}`);
        }
      }
    }

    const missingSetupNix: string[] = [];
    for (const workflowName of ['ci.yml', 'refresh-gtfs.yml']) {
      const content = readFileSync(join(WORKFLOWS_DIR, workflowName), 'utf-8');
      const jobsStart = content.indexOf('\njobs:\n');
      expect(jobsStart).toBeGreaterThan(-1);
      const jobBlocks = content
        .slice(jobsStart + '\njobs:\n'.length)
        .split(/\n(?= {2}[a-zA-Z0-9_-]+:\s*$)/m);

      for (const block of jobBlocks) {
        const headerMatch = block.match(/^ {2}([a-zA-Z0-9_-]+):\s*$/m);
        if (!headerMatch) {
          continue;
        }
        const jobName = headerMatch[1];
        const needsNix =
          cueScripts.some((cmd) => block.includes(cmd)) ||
          block.includes('./.github/actions/setup-live-baseline');
        if (needsNix && !block.includes('./.github/actions/setup-nix')) {
          missingSetupNix.push(`${workflowName}#${jobName}`);
        }
      }
    }

    expect(unwrappedViolations).toEqual([]);
    expect(missingSetupNix).toEqual([]);
  });
});
