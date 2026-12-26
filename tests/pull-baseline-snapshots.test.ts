import {describe, expect, it} from 'vitest';
import {
  buildPullAttempts,
  hasR2PullCredentials,
  parsePullArgs,
  pullBaselineSnapshots,
} from '../scripts/pull-baseline-snapshots.js';

describe('parsePullArgs', () => {
  it('reads flags and defaults workersDevUrl from env', () => {
    const args = parsePullArgs(
      ['--data-url', 'https://waitgrade.org/data/v1'],
      {
        WORKERS_DEV_URL: 'https://preview.workers.dev/',
      },
    );
    expect(args).toEqual({
      dataUrl: 'https://waitgrade.org/data/v1',
      workersDevUrl: 'https://preview.workers.dev',
    });
  });

  it('parses --require-s3 flag', () => {
    const args = parsePullArgs(['--require-s3'], {});
    expect(args.requireS3).toBe(true);
  });

  it('rejects unknown arguments', () => {
    expect(() => parsePullArgs(['--bogus'])).toThrow(/Unknown argument/);
  });
});

describe('hasR2PullCredentials', () => {
  it('returns true for R2 S3 credentials alone or Cloudflare API token credentials', () => {
    expect(
      hasR2PullCredentials({
        CLOUDFLARE_ACCOUNT_ID: 'acct',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'sec',
      }),
    ).toBe(true);
    expect(
      hasR2PullCredentials({
        CLOUDFLARE_ACCOUNT_ID: 'acct',
        CLOUDFLARE_API_TOKEN: 'tok',
      }),
    ).toBe(true);
    expect(hasR2PullCredentials({CLOUDFLARE_ACCOUNT_ID: 'acct'})).toBe(false);
    expect(
      hasR2PullCredentials({
        CLOUDFLARE_ACCOUNT_ID: 'acct',
        R2_ACCESS_KEY_ID: '   ',
        R2_SECRET_ACCESS_KEY: 'sec',
      }),
    ).toBe(false);
  });
});

describe('buildPullAttempts', () => {
  it('prefers R2 then dataUrl then workers.dev when credentials are set', () => {
    const attempts = buildPullAttempts(
      'https://waitgrade.org/data/v1',
      'https://example.workers.dev',
      true,
    );
    expect(attempts.map((a) => a.args)).toEqual([
      ['run', 'pull:data', '--', '--r2'],
      ['run', 'pull:data', '--', '--url', 'https://waitgrade.org/data/v1'],
      [
        'run',
        'pull:data',
        '--',
        '--url',
        'https://example.workers.dev/data/v1',
      ],
    ]);
  });

  it('forwards --require-s3 to the R2 pull attempt when requested', () => {
    const attempts = buildPullAttempts(
      undefined,
      'https://example.workers.dev',
      true,
      true,
    );
    expect(attempts[0].args).toEqual([
      'run',
      'pull:data',
      '--',
      '--r2',
      '--require-s3',
    ]);
  });

  it('uses default pull:data without URL when dataUrl is omitted', () => {
    const attempts = buildPullAttempts(
      undefined,
      'https://example.workers.dev',
      false,
    );
    expect(attempts.map((a) => a.args)).toEqual([
      ['run', 'pull:data'],
      [
        'run',
        'pull:data',
        '--',
        '--url',
        'https://example.workers.dev/data/v1',
      ],
    ]);
  });
});

describe('pullBaselineSnapshots', () => {
  it('uses R2 fast-path when only R2 S3 credentials are configured', () => {
    const calls: string[] = [];
    const result = pullBaselineSnapshots({
      env: {
        CLOUDFLARE_ACCOUNT_ID: 'acct',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'sec',
      },
      exec: (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        return 0;
      },
      existsSync: () => true,
      log: () => {},
    });
    expect(result).toEqual({
      usedSource: 'r2',
      seededRegistryFromFixture: false,
    });
    expect(calls).toEqual(['npm run pull:data -- --r2']);
  });

  it('fails fast when requireS3 is true and S3 credentials are missing', () => {
    let called = false;
    expect(() =>
      pullBaselineSnapshots({
        requireS3: true,
        env: {CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acct'},
        exec: () => {
          called = true;
          return 0;
        },
        existsSync: () => true,
        log: () => {},
      }),
    ).toThrow(/--require-s3 specified but missing R2 S3/);
    expect(called).toBe(false);
  });

  it('stops on first successful pull and skips fixture extraction when registry exists', () => {
    const calls: string[] = [];
    const result = pullBaselineSnapshots({
      dataUrl: 'https://waitgrade.org/data/v1',
      workersDevUrl: 'https://example.workers.dev',
      env: {
        CLOUDFLARE_API_TOKEN: 'token',
        CLOUDFLARE_ACCOUNT_ID: 'account',
      },
      exec: (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        return args.includes('--r2') ? 1 : 0;
      },
      existsSync: () => true,
      log: () => {},
    });

    expect(result).toEqual({
      usedSource: 'https://waitgrade.org/data/v1',
      seededRegistryFromFixture: false,
    });
    expect(calls).toEqual([
      'npm run pull:data -- --r2',
      'npm run pull:data -- --url https://waitgrade.org/data/v1',
    ]);
  });

  it('creates snapshotDir and extracts registry.capnp.bin when still missing', () => {
    const calls: string[] = [];
    const createdDirs: string[] = [];
    const result = pullBaselineSnapshots({
      snapshotDir: 'public/data/v1',
      fixtureTarball: 'tests/fixtures/ci-snapshots.tar.gz',
      workersDevUrl: 'https://example.workers.dev',
      env: {},
      exec: (cmd, args) => {
        calls.push([cmd, ...args].join(' '));
        return cmd === 'tar' ? 0 : 1;
      },
      existsSync: () => false,
      mkdirSync: (dir) => {
        createdDirs.push(dir);
      },
      log: () => {},
    });

    expect(result).toEqual({
      usedSource: undefined,
      seededRegistryFromFixture: true,
    });
    expect(createdDirs).toEqual(['public/data/v1']);
    expect(calls).toEqual([
      'npm run pull:data',
      'npm run pull:data -- --url https://example.workers.dev/data/v1',
      'tar -xzf tests/fixtures/ci-snapshots.tar.gz -C public/data/v1 registry.capnp.bin',
    ]);
  });

  it('throws when fixture extraction fails', () => {
    expect(() =>
      pullBaselineSnapshots({
        env: {},
        exec: () => 2,
        existsSync: () => false,
        mkdirSync: () => {},
        log: () => {},
      }),
    ).toThrow(/Failed to extract registry\.capnp\.bin/);
  });
});
