import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  checkProdCodeChanges,
  isProductionDeployPath,
  isReassemblePath,
  writeGithubProdChangeOutputs,
} from './check-prod-code-changes.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

function makeLogger() {
  return {
    warn: vi.fn(),
    log: vi.fn(),
  };
}

describe('isProductionDeployPath', () => {
  it.each([
    'src/pages/index.astro',
    './src/core/grade.ts',
    '\\src\\lib\\foo.ts',
    'crates/waitgrade-core/src/lib.rs',
    'public/favicon.svg',
    'config/config.cue',
    'cue.mod/module.cue',
    'schemas/schedule.capnp',
    'scripts/lib/helper.ts',
    'package.json',
    'scripts/build-wasm.sh',
    'scripts/changelog-diff.ts',
    'scripts/changelog-snapshot-loader.ts',
    'scripts/check-wasm-binary.ts',
  ])('returns true for %s', (filePath) => {
    expect(isProductionDeployPath(filePath)).toBe(true);
  });

  it.each([
    'tests/check-prod-code-changes.test.ts',
    'docs/adr/0001-advocacy.md',
    'tools/gtfs-compiler/src/assemble.rs',
    '.github/workflows/ci.yml',
    'README.md',
    'config/README.md',
    'config/vet_test.sh',
    'config/feeds/bart.cue',
    'config/regions/nyc.cue',
    'config/agencies/nyc.cue',
    'config/geo/curated-places.cue',
    'scripts/refresh-feeds.ts',
    'src/core/grade.test.ts',
    'src/components/Card.test.tsx',
  ])('returns false for %s', (filePath) => {
    expect(isProductionDeployPath(filePath)).toBe(false);
  });
});

describe('isReassemblePath', () => {
  it.each([
    'config/config.cue',
    'config/feeds/bart.cue',
    'config/regions/nyc.cue',
    'config/agencies/nyc.cue',
    'cue.mod/module.cue',
    'tools/gtfs-compiler/src/assemble.rs',
    'crates/waitgrade-core/src/lib.rs',
    'schemas/schedule.capnp',
    'scripts/geo/fetch-geonames.ts',
    'scripts/geo/fetch-wof.ts',
    'scripts/build-geo-gazetteer.ts',
  ])('returns true for %s', (filePath) => {
    expect(isReassemblePath(filePath)).toBe(true);
  });

  it.each([
    'tools/gtfs-compiler/tests/parity.rs',
    'src/pages/index.astro',
    'docs/architecture_design_v1.md',
    'config/README.md',
    'config/vet_test.sh',
    'crates/waitgrade-core/src/lib.test.ts',
    'scripts/geo/fetch-geonames.test.ts',
  ])('returns false for %s', (filePath) => {
    expect(isReassemblePath(filePath)).toBe(false);
  });
});

describe('checkProdCodeChanges', () => {
  const baseOptions = {
    token: 'test-token',
    repo: 'owner/repo',
    headSha: 'head-sha',
    environment: 'production',
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails safe when GitHub context is missing', async () => {
    const result = await checkProdCodeChanges({
      token: '',
      repo: 'owner/repo',
      headSha: 'head-sha',
      fetchFn: vi.fn(),
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: true,
      reassembleRequired: false,
      lastDeployedSha: '',
      changedFilesCount: 0,
      reason: 'missing-github-context',
    });
  });

  it('skips failed deployment and selects older successful deployment', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/deployments?')) {
        return jsonResponse([
          {id: 2, sha: 'failed-sha'},
          {id: 1, sha: 'good-sha'},
        ]);
      }
      if (url.includes('/deployments/2/statuses')) {
        return jsonResponse([{state: 'failure'}]);
      }
      if (url.includes('/deployments/1/statuses')) {
        return jsonResponse([{state: 'success'}]);
      }
      if (url.includes('/compare/good-sha...head-sha')) {
        return jsonResponse({
          status: 'ahead',
          files: [{filename: 'tests/example.test.ts'}],
        });
      }
      return jsonResponse({}, 404);
    });

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: false,
      reassembleRequired: false,
      lastDeployedSha: 'good-sha',
      changedFilesCount: 1,
      reason: 'no-production-code-changes',
    });
  });

  it('returns false/false without calling compare when head is already deployed', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/deployments?')) {
        return jsonResponse([{id: 1, sha: 'head-sha'}]);
      }
      if (url.includes('/deployments/1/statuses')) {
        return jsonResponse([{state: 'success'}]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: false,
      reassembleRequired: false,
      lastDeployedSha: 'head-sha',
      changedFilesCount: 0,
      reason: 'head-already-deployed',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('marks reassembleRequired without codeChanged for compiler-only changes', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/deployments?')) {
        return jsonResponse([{id: 1, sha: 'base-sha'}]);
      }
      if (url.includes('/deployments/1/statuses')) {
        return jsonResponse([{state: 'success'}]);
      }
      return jsonResponse({
        status: 'ahead',
        files: [{filename: 'tools/gtfs-compiler/src/assemble.rs'}],
      });
    });

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: false,
      reassembleRequired: true,
      lastDeployedSha: 'base-sha',
      changedFilesCount: 1,
      reason: 'reassemble-required',
    });
  });

  it('marks reassembleRequired without codeChanged for data-only config edits', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{id: 1, sha: 'base-sha'}]))
      .mockResolvedValueOnce(jsonResponse([{state: 'success'}]))
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'ahead',
          files: [
            {filename: 'config/feeds/bart.cue'},
            {filename: 'config/regions/nyc.cue'},
          ],
        }),
      );

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: false,
      reassembleRequired: true,
      lastDeployedSha: 'base-sha',
      changedFilesCount: 2,
      reason: 'reassemble-required',
    });
  });

  it('marks both codeChanged and reassembleRequired for config/config.cue edits', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{id: 1, sha: 'base-sha'}]))
      .mockResolvedValueOnce(jsonResponse([{state: 'success'}]))
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'ahead',
          files: [{filename: 'config/config.cue'}],
        }),
      );

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: true,
      reassembleRequired: true,
      lastDeployedSha: 'base-sha',
      changedFilesCount: 1,
      reason: 'production-code-changed',
    });
  });

  it('detects renames out of src/ via previous_filename', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/deployments?')) {
        return jsonResponse([{id: 1, sha: 'base-sha'}]);
      }
      if (url.includes('/deployments/1/statuses')) {
        return jsonResponse([{state: 'success'}]);
      }
      return jsonResponse({
        status: 'ahead',
        files: [
          {
            filename: 'docs/archived.ts',
            previous_filename: 'src/lib/moved.ts',
          },
        ],
      });
    });

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result.codeChanged).toBe(true);
    expect(result.reassembleRequired).toBe(false);
    expect(result.reason).toBe('production-code-changed');
  });

  it.each([
    ['http 404', () => jsonResponse({message: 'Not Found'}, 404)],
    ['diverged', () => jsonResponse({status: 'diverged', files: []})],
    [
      'truncated 300 files',
      () =>
        jsonResponse({
          status: 'ahead',
          files: Array.from({length: 300}, (_, i) => ({
            filename: `docs/file-${i}.md`,
          })),
        }),
    ],
  ])('fails safe on compare %s', async (_label, makeCompareResponse) => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/deployments?')) {
        return jsonResponse([{id: 1, sha: 'base-sha'}]);
      }
      if (url.includes('/deployments/1/statuses')) {
        return jsonResponse([{state: 'success'}]);
      }
      return makeCompareResponse();
    });

    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: true,
      reassembleRequired: true,
      lastDeployedSha: 'base-sha',
      changedFilesCount: 0,
      reason: 'compare-fallback',
    });
  });

  it('fails safe when no successful deployment exists', async () => {
    const fetchFn = vi.fn(async () => jsonResponse([]));
    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: true,
      reassembleRequired: false,
      lastDeployedSha: '',
      changedFilesCount: 0,
      reason: 'no-successful-deployment',
    });
  });

  it('fails safe on deployments API error', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}, 500));
    const result = await checkProdCodeChanges({
      ...baseOptions,
      fetchFn: fetchFn as typeof fetch,
      logger: makeLogger(),
    });
    expect(result).toEqual({
      codeChanged: true,
      reassembleRequired: false,
      lastDeployedSha: '',
      changedFilesCount: 0,
      reason: 'deployments-api-error',
    });
  });
});

describe('writeGithubProdChangeOutputs', () => {
  it('appends expected keys to GITHUB_OUTPUT file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-prod-changes-'));
    const outFile = path.join(dir, 'github_output');
    try {
      writeGithubProdChangeOutputs(
        {
          codeChanged: false,
          reassembleRequired: true,
          lastDeployedSha: 'abc123',
          changedFilesCount: 2,
          reason: 'reassemble-required',
        },
        outFile,
      );
      expect(fs.readFileSync(outFile, 'utf8')).toBe(
        'code_changed=false\nreassemble_required=true\nlast_deployed_sha=abc123\n',
      );
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  });
});
