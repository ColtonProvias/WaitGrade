import {describe, expect, it, vi} from 'vitest';
import {
  DEFAULT_WORKER_NAME,
  deployWorkerVersion,
  extractActiveVersionId,
  findPreviousVersionId,
  listWorkerDeployments,
  parseRollbackArgs,
  type WorkerDeployment,
} from '../scripts/rollback-worker.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

describe('extractActiveVersionId', () => {
  it('returns the highest-percentage version from the newest deployment', () => {
    const deployments: WorkerDeployment[] = [
      {
        versions: [
          {version_id: 'v-canary', percentage: 10},
          {version_id: 'v-active', percentage: 90},
        ],
      },
      {versions: [{version_id: 'v-older', percentage: 100}]},
    ];

    expect(extractActiveVersionId(deployments)).toBe('v-active');
  });

  it('returns undefined for empty deployments', () => {
    expect(extractActiveVersionId([])).toBeUndefined();
  });
});

describe('findPreviousVersionId', () => {
  it('returns the first distinct version older than the active version', () => {
    const deployments: WorkerDeployment[] = [
      {versions: [{version_id: 'v-current', percentage: 100}]},
      {versions: [{version_id: 'v-current', percentage: 100}]},
      {versions: [{version_id: 'v-prev', percentage: 100}]},
      {versions: [{version_id: 'v-oldest', percentage: 100}]},
    ];

    expect(findPreviousVersionId(deployments)).toBe('v-prev');
  });

  it('skips the explicitly supplied currentVersionId', () => {
    const deployments: WorkerDeployment[] = [
      {versions: [{version_id: 'v-new', percentage: 100}]},
      {versions: [{version_id: 'v-prev', percentage: 100}]},
    ];

    expect(findPreviousVersionId(deployments, 'v-new')).toBe('v-prev');
  });

  it('returns undefined when no distinct previous version exists', () => {
    const deployments: WorkerDeployment[] = [
      {versions: [{version_id: 'v-only', percentage: 100}]},
    ];

    expect(findPreviousVersionId(deployments)).toBeUndefined();
  });
});

describe('listWorkerDeployments', () => {
  it('accepts object result shape with deployments array', async () => {
    const expected: WorkerDeployment[] = [
      {id: 'd-1', versions: [{version_id: 'v-1', percentage: 100}]},
    ];
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        errors: [],
        result: {deployments: expected},
      }),
    );

    const actual = await listWorkerDeployments({
      apiToken: 'cf-token',
      accountId: 'acct-1',
      fetchFn,
    });

    expect(actual).toEqual(expected);
    expect(fetchFn).toHaveBeenCalledWith(
      `https://api.cloudflare.com/client/v4/accounts/acct-1/workers/scripts/${DEFAULT_WORKER_NAME}/deployments`,
      {
        method: 'GET',
        headers: {Authorization: 'Bearer cf-token'},
      },
    );
  });

  it('accepts raw array result shape', async () => {
    const expected: WorkerDeployment[] = [
      {id: 'd-2', versions: [{version_id: 'v-2', percentage: 100}]},
    ];
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({success: true, errors: [], result: expected}),
      );

    const actual = await listWorkerDeployments({
      apiToken: 'cf-token',
      accountId: 'acct-1',
      scriptName: 'custom-worker',
      fetchFn,
    });

    expect(actual).toEqual(expected);
  });

  it('throws on non-ok API response', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {success: false, errors: [{code: 10000, message: 'unauthorized'}]},
          401,
        ),
      );

    await expect(
      listWorkerDeployments({
        apiToken: 'bad-token',
        accountId: 'acct-1',
        fetchFn,
      }),
    ).rejects.toThrow('[10000] unauthorized');
  });
});

describe('deployWorkerVersion', () => {
  it('skips network calls when dryRun is true', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    const result = await deployWorkerVersion({
      apiToken: 'cf-token',
      accountId: 'acct-1',
      versionId: 'v-prev',
      reason: 'rollback test',
      dryRun: true,
      fetchFn,
    });

    expect(result).toEqual({
      status: 'dry-run',
      scriptName: DEFAULT_WORKER_NAME,
      versionId: 'v-prev',
      reason: 'rollback test',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('POSTs 100% percentage deployment payload with annotation', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({success: true, errors: [], result: {id: 'dep-99'}}),
      );

    const result = await deployWorkerVersion({
      apiToken: 'cf-token',
      accountId: 'acct-1',
      scriptName: 'waitgrade-web',
      versionId: 'v-prev',
      reason: 'smoke check failed',
      fetchFn,
    });

    expect(result).toEqual({
      status: 'deployed',
      scriptName: 'waitgrade-web',
      versionId: 'v-prev',
      reason: 'smoke check failed',
      deploymentId: 'dep-99',
    });
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.cloudflare.com/client/v4/accounts/acct-1/workers/scripts/waitgrade-web/deployments',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer cf-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          strategy: 'percentage',
          versions: [{version_id: 'v-prev', percentage: 100}],
          annotations: {'workers/message': 'smoke check failed'},
        }),
      },
    );
  });
});

describe('parseRollbackArgs', () => {
  it('returns defaults when no flags are passed', () => {
    expect(parseRollbackArgs([])).toEqual({
      printActive: false,
      versionId: undefined,
      reason: 'Automated rollback to previous Worker version',
      worker: DEFAULT_WORKER_NAME,
      dryRun: false,
      bestEffort: false,
    });
  });

  it('parses all supported flags', () => {
    expect(
      parseRollbackArgs([
        '--print-active',
        '--version-id',
        'uuid-1',
        '--reason=revert bad release',
        '--worker',
        'staging-web',
        '--dry-run',
        '--best-effort',
      ]),
    ).toEqual({
      printActive: true,
      versionId: 'uuid-1',
      reason: 'revert bad release',
      worker: 'staging-web',
      dryRun: true,
      bestEffort: true,
    });
  });

  it('throws on unknown flags', () => {
    expect(() => parseRollbackArgs(['--bogus'])).toThrow(
      'Unknown argument: --bogus',
    );
  });
});
