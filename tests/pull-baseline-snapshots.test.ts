import {describe, expect, it} from 'vitest';
import {
  buildPullAttempts,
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

  it('rejects unknown arguments', () => {
    expect(() => parsePullArgs(['--bogus'])).toThrow(/Unknown argument/);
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
