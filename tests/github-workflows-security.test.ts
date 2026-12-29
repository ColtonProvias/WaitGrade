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

  it('verifies CUE tarball SHA-256 without piping curl into tar', () => {
    const cueAction = readFileSync(
      join(ACTIONS_DIR, 'setup-cue-capnp', 'action.yml'),
      'utf-8',
    );
    expect(cueAction).toMatch(/cue-sha256:[\s\S]*?default:\s*'[0-9a-f]{64}'/);
    expect(cueAction).toContain('sha256sum -c');
    expect(cueAction).not.toMatch(/curl[\s\S]*?\|\s*tar\b/);
  });

  it('pins Python Playwright, any extra-pip-packages, and ruff-action versions', () => {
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

    const ciYml = readFileSync(join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
    const ruffSteps = ciYml.split(/uses:\s*astral-sh\/ruff-action@/).slice(1);
    expect(ruffSteps).toHaveLength(2);
    for (const step of ruffSteps) {
      const withBlock = step.split(/\n\s{6}- name:/)[0];
      expect(withBlock).toMatch(/\bversion:\s*['"]?\d+\.\d+\.\d+['"]?/);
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

  it('scopes refresh-gtfs.yml deploy lock, fail-fast S3 publish, and conditional verify gates', () => {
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
    expect(refreshYml).toContain('deployments: read');
    expect(refreshYml).toContain('npm run ci:prod-changes');
    expect(refreshYml).toContain('npm run publish:r2 -- --remote --require-s3');
    expect(refreshYml).toContain(
      'scripts/publish-r2-feed-state.ts --file .cache/feeds/feed-state.json --remote --require-s3',
    );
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
    expect(publishR2OnlySection).not.toContain('cf deploy');
    expect(publishR2OnlySection).not.toContain('purge:cache');

    const publishAndDeploySection = refreshYml.slice(
      refreshYml.indexOf('  publish-and-deploy:'),
      refreshYml.indexOf('  report-failure:'),
    );
    expect(publishAndDeploySection).toMatch(
      /environment:\s*\n\s+name:\s*production/,
    );
    const purgeStep = publishAndDeploySection.slice(
      publishAndDeploySection.indexOf(
        '      - name: Purge Cloudflare edge cache',
      ),
      publishAndDeploySection.indexOf(
        '      - name: Smoke-check live endpoints',
      ),
    );
    expect(purgeStep).toContain(
      "if: needs.refresh.outputs.purge_cache == 'true'",
    );
    expect(purgeStep).not.toContain('material_changes');
  });

  it('gates ci.yml deploy job strictly on manual workflow_dispatch', () => {
    const ciYml = readFileSync(join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
    const deploySection = ciYml.slice(ciYml.indexOf('  deploy:'));
    expect(deploySection).toContain(
      "if: github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'",
    );
    expect(deploySection).not.toContain("github.event_name == 'push'");
    expect(deploySection).toMatch(/environment:\s*\n\s+name:\s*production/);
    expect(deploySection).toContain('if: inputs.purge_cache != false');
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
    expect(yml).toContain('Visual Diff (Components & Pages, 4 Viewports)');
  });
});
