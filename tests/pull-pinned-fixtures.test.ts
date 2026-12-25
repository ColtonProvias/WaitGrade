import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  DEFAULT_FIXTURE_LOCK_PATH,
  extractTarballSafely,
  parseFixtureLock,
  pullPinnedFixtures,
  validateArchiveEntry,
  verifyArchiveDigest,
  type FixtureLock,
} from '../scripts/pull-pinned-fixtures.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function createValidArchive(root: string): {
  archivePath: string;
  lock: FixtureLock;
} {
  const stage = join(root, 'stage');
  mkdirSync(join(stage, 'feeds'), {recursive: true});
  writeFileSync(
    join(stage, 'feeds', 'caltrain.schedule.capnp.bin'),
    Buffer.from([1, 2, 3, 4]),
  );
  writeFileSync(
    join(stage, 'changelog.json'),
    JSON.stringify({schemaVersion: 1, days: []}),
  );

  const archivePath = join(root, 'fixture.tar.gz');
  execFileSync(
    'tar',
    ['-czf', archivePath, '-C', stage, 'feeds', 'changelog.json'],
    {stdio: 'pipe'},
  );
  const bytes = readFileSync(archivePath);
  const lock: FixtureLock = {
    archive: 'tests/fixtures/ci-snapshots.tar.gz',
    sha256: sha256(bytes),
    bytes: bytes.byteLength,
  };
  return {archivePath, lock};
}

function parseWorkflowSteps(yml: string): Array<{
  name: string;
  block: string;
  ifExpr: string | undefined;
}> {
  const buildDataStart = yml.indexOf('  build-data:');
  const visualStart = yml.indexOf('  visual:');
  expect(buildDataStart).toBeGreaterThanOrEqual(0);
  expect(visualStart).toBeGreaterThan(buildDataStart);
  const buildDataSection = yml.slice(buildDataStart, visualStart);

  const stepChunks = buildDataSection.split(/\n {6}- name: /).slice(1);
  return stepChunks.map((chunk) => {
    const [firstLine, ...rest] = chunk.split('\n');
    const name = firstLine.trim();
    const block = rest.join('\n');
    const ifMatch = block.match(/^\s{8}if:\s*(.+)$/m);
    return {
      name,
      block,
      ifExpr: ifMatch?.[1]?.trim(),
    };
  });
}

describe('pinned CI fixtures lockfile and offline script', () => {
  it('validates the committed tests/fixtures/ci-snapshots.lock.json and archive digest', () => {
    expect(existsSync(DEFAULT_FIXTURE_LOCK_PATH)).toBe(true);
    const lock = parseFixtureLock(
      readFileSync(DEFAULT_FIXTURE_LOCK_PATH, 'utf-8'),
      DEFAULT_FIXTURE_LOCK_PATH,
    );
    expect(lock.archive).toBe('tests/fixtures/ci-snapshots.tar.gz');
    expect(lock.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Number.isSafeInteger(lock.bytes)).toBe(true);
    expect(lock.bytes).toBeGreaterThan(0);

    const archiveAbs = resolve(REPO_ROOT, lock.archive);
    expect(existsSync(archiveAbs)).toBe(true);
    expect(() =>
      verifyArchiveDigest(new Uint8Array(readFileSync(archiveAbs)), lock),
    ).not.toThrow();
  });

  it('rejects malformed lockfiles', () => {
    expect(() => parseFixtureLock('{}', 'test')).toThrow(/archive/);
    expect(() =>
      parseFixtureLock(
        JSON.stringify({
          archive: '../escape.tar.gz',
          sha256: 'a'.repeat(64),
          bytes: 10,
        }),
        'test',
      ),
    ).toThrow(/safe relative path/);
    expect(() =>
      parseFixtureLock(
        JSON.stringify({
          archive: '/abs/path.tar.gz',
          sha256: 'a'.repeat(64),
          bytes: 10,
        }),
        'test',
      ),
    ).toThrow(/safe relative path/);
    expect(() =>
      parseFixtureLock(
        JSON.stringify({
          archive: 'tests/fixtures/ci-snapshots.tar.gz',
          sha256: 'not-a-sha',
          bytes: 10,
        }),
        'test',
      ),
    ).toThrow(/64 lowercase hex/);
    expect(() =>
      parseFixtureLock(
        JSON.stringify({
          archive: 'tests/fixtures/ci-snapshots.tar.gz',
          sha256: 'a'.repeat(64),
          bytes: 0,
        }),
        'test',
      ),
    ).toThrow(/positive integer/);
  });

  it('verifies matching digests and fails loudly on SHA-256 or byte mismatch', () => {
    const payload = Buffer.from('waitgrade-pinned-fixture', 'utf-8');
    const lock: FixtureLock = {
      archive: 'tests/fixtures/ci-snapshots.tar.gz',
      sha256: sha256(payload),
      bytes: payload.byteLength,
    };

    expect(() => verifyArchiveDigest(payload, lock)).not.toThrow();

    expect(() =>
      verifyArchiveDigest(Buffer.from('short', 'utf-8'), lock),
    ).toThrow(/size mismatch/);

    const corrupted = Buffer.from(payload);
    corrupted[0] ^= 0xff;
    expect(() => verifyArchiveDigest(corrupted, lock)).toThrow(
      /SHA-256 mismatch/,
    );
  });

  it('extracts valid local archives cleanly and removes stale files', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-pinned-ok-'));
    try {
      const {archivePath, lock} = createValidArchive(root);
      const lockPath = join(root, 'lock.json');
      writeFileSync(lockPath, JSON.stringify(lock));

      const outDir = join(root, 'out-v1');
      mkdirSync(outDir, {recursive: true});
      writeFileSync(join(outDir, 'stale.json'), '{"stale":true}');

      const result = pullPinnedFixtures({
        lockPath,
        archivePath,
        outDir,
      });
      expect(result.archivePath).toBe(resolve(archivePath));
      expect(result.bytes).toBe(lock.bytes);
      expect(result.sha256).toBe(lock.sha256);
      expect(existsSync(join(outDir, 'stale.json'))).toBe(false);
      expect(
        existsSync(join(outDir, 'feeds', 'caltrain.schedule.capnp.bin')),
      ).toBe(true);
      expect(existsSync(join(outDir, 'changelog.json'))).toBe(true);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('extracts the committed offline archive using default lockfile', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-pinned-default-'));
    try {
      const outDir = join(root, 'out-v1');
      const result = pullPinnedFixtures({outDir});
      expect(result.extractedEntries).toBeGreaterThanOrEqual(3);
      expect(existsSync(join(outDir, 'changelog.json'))).toBe(true);
      expect(existsSync(join(outDir, 'registry.capnp.bin'))).toBe(true);
      expect(
        existsSync(join(outDir, 'feeds', 'caltrain.schedule.capnp.bin')),
      ).toBe(true);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('rejects SHA-256 mismatch for local archives', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-pinned-bad-sha-'));
    try {
      const {archivePath, lock} = createValidArchive(root);
      const badLock: FixtureLock = {
        ...lock,
        sha256: lock.sha256.startsWith('0')
          ? `1${lock.sha256.slice(1)}`
          : `0${lock.sha256.slice(1)}`,
      };
      const lockPath = join(root, 'lock.json');
      writeFileSync(lockPath, JSON.stringify(badLock));

      expect(() =>
        pullPinnedFixtures({
          lockPath,
          archivePath,
          outDir: join(root, 'out-v1'),
        }),
      ).toThrow(/SHA-256 mismatch/);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('rejects path traversal, absolute paths, and symlink entries', () => {
    const root = mkdtempSync(join(tmpdir(), 'waitgrade-pinned-trav-'));
    try {
      expect(() => validateArchiveEntry('../escape.txt', root)).toThrow(
        /traversal/,
      );
      expect(() =>
        validateArchiveEntry('feeds/../../escape.txt', root),
      ).toThrow(/traversal/);
      expect(() => validateArchiveEntry('/etc/passwd', root)).toThrow(
        /absolute/,
      );
      expect(() => validateArchiveEntry('C:\\Windows\\system32', root)).toThrow(
        /absolute/,
      );
      expect(() => validateArchiveEntry('bad\0name', root)).toThrow(/Unsafe/);
      expect(() =>
        validateArchiveEntry('./feeds/caltrain.schedule.capnp.bin', root),
      ).not.toThrow();

      // Create an archive containing a symlink entry and verify rejection.
      const stage = join(root, 'stage');
      mkdirSync(stage, {recursive: true});
      writeFileSync(join(stage, 'changelog.json'), '{}');
      symlinkSync('/etc/hosts', join(stage, 'evil-link'));
      const symArchive = join(root, 'sym.tar.gz');
      execFileSync(
        'tar',
        ['-czf', symArchive, '-C', stage, 'changelog.json', 'evil-link'],
        {stdio: 'pipe'},
      );
      expect(() =>
        extractTarballSafely(symArchive, join(root, 'out-sym')),
      ).toThrow(/non-regular/);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });
});

describe('.github/workflows/ci.yml pinned PR fixture contract', () => {
  it('gates live snapshot fetches off pull_request and uses pull:fixtures on pull_request', () => {
    const yml = readFileSync(
      join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf-8',
    );
    const steps = parseWorkflowSteps(yml);

    const resolveStep = steps.find(
      (s) => s.name === 'Resolve live snapshot manifest digest',
    );
    const liveCacheStep = steps.find(
      (s) => s.name === 'Cache public/data/v1 snapshots',
    );
    const livePullStep = steps.find((s) =>
      s.name.includes('Pull SHA-256 verified snapshots'),
    );

    expect(resolveStep?.ifExpr).toBe("github.event_name != 'pull_request'");
    expect(liveCacheStep?.ifExpr).toBe("github.event_name != 'pull_request'");
    expect(livePullStep?.ifExpr).toBe("github.event_name != 'pull_request'");

    for (const step of steps) {
      if (
        step.block.includes('npm run pull:data') ||
        step.block.includes('npm run refresh:gtfs')
      ) {
        expect(step.ifExpr).toBe("github.event_name != 'pull_request'");
      }
    }

    const pinnedCacheStep = steps.find(
      (s) => s.name === 'Cache pinned public/data/v1 fixtures',
    );
    const pinnedPullStep = steps.find((s) =>
      s.block.includes('npm run pull:fixtures'),
    );

    expect(pinnedCacheStep?.ifExpr).toBe("github.event_name == 'pull_request'");
    expect(pinnedCacheStep?.block).toContain('v1-pinned-fixtures-');
    expect(pinnedCacheStep?.block).toContain(
      'tests/fixtures/ci-snapshots.lock.json',
    );
    expect(pinnedCacheStep?.block).toContain(
      'tests/fixtures/ci-snapshots.tar.gz',
    );
    expect(pinnedPullStep?.ifExpr).toBe("github.event_name == 'pull_request'");
    expect(pinnedPullStep?.block).toContain('npm run compile:shards');
    expect(pinnedPullStep?.block).toContain('npm run publish:r2 -- --dry-run');
  });

  it('contains zero inline node -e scripts across all workflows', () => {
    const workflowsDir = join(REPO_ROOT, '.github', 'workflows');
    const files = readdirSync(workflowsDir).filter((f) => f.endsWith('.yml'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(join(workflowsDir, file), 'utf-8');
      expect(content, `${file} must not contain inline node -e`).not.toMatch(
        /\bnode\s+-e\b/,
      );
    }
  });

  it('preserves required Protect main status check names verbatim in ci.yml', () => {
    const yml = readFileSync(
      join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf-8',
    );
    expect(yml).toContain(
      "Verify (CUE, Cap'n Proto, Rust/WASM, Lint, Typecheck, Build & E2E)",
    );
    expect(yml).toContain('Visual Diff (Components & Pages, 4 Viewports)');
  });
});
