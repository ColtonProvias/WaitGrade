import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {
  DEFAULT_DATA_V1_DIR,
  REPO_ROOT,
  sha256Hex,
} from '../scripts/lib/cli-utils.js';
import {
  META_JSON_REL_PATH,
  resolvePublishFeedStatePath,
  stampSnapshotMeta,
} from '../scripts/publish-r2-registry.js';
import type {ManifestEntry} from '../scripts/r2-diff.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, {recursive: true, force: true});
    }
  }
});

function makeTempDir(prefix = 'wg-r2-reg-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeMeta(dir: string, extra: Record<string, unknown> = {}): string {
  const metaPath = join(dir, META_JSON_REL_PATH);
  writeFileSync(
    metaPath,
    JSON.stringify({schemaVersion: 3, idBucketCount: 256, ...extra}),
  );
  return metaPath;
}

function writeFeedState(
  path: string,
  feeds: Record<string, {zipSha256?: string}>,
): void {
  writeFileSync(path, JSON.stringify({feeds}));
}

function readStampedZipSha(metaPath: string): string {
  return (JSON.parse(readFileSync(metaPath, 'utf-8')) as {zipSha256: string})
    .zipSha256;
}

describe('publish-r2-registry feed-state isolation', () => {
  it('ignores ambient .cache/feeds/feed-state.json in process.cwd()', () => {
    const fakeCwd = makeTempDir('wg-r2-cwd-');
    const ambientDir = join(fakeCwd, '.cache', 'feeds');
    mkdirSync(ambientDir, {recursive: true});
    writeFeedState(join(ambientDir, 'feed-state.json'), {
      ambient: {zipSha256: 'zzz'},
    });

    const dataDir = makeTempDir('wg-r2-data-');
    const metaPath = writeMeta(dataDir);
    writeFeedState(join(dataDir, 'feed-state.json'), {
      zeta: {zipSha256: 'bbb'},
      alpha: {zipSha256: 'aaa'},
    });
    const filesMap: Record<string, ManifestEntry> = {
      'feeds/alpha.schedule.capnp.bin': {bytes: 10, sha256: '111'},
      [META_JSON_REL_PATH]: {bytes: 1, sha256: 'old'},
    };

    const emptyDataDir = makeTempDir('wg-r2-empty-');
    const emptyMetaPath = writeMeta(emptyDataDir);
    const shardFilesMap: Record<string, ManifestEntry> = {
      'feeds/zeta.schedule.capnp.bin': {bytes: 12, sha256: '222'},
      'feeds/alpha.schedule.capnp.bin': {bytes: 10, sha256: '111'},
      [META_JSON_REL_PATH]: {bytes: 1, sha256: 'old'},
    };

    const origCwd = process.cwd();
    try {
      process.chdir(fakeCwd);
      expect(stampSnapshotMeta(dataDir, filesMap).updated).toBe(true);
      expect(stampSnapshotMeta(emptyDataDir, shardFilesMap).updated).toBe(true);
    } finally {
      process.chdir(origCwd);
    }

    expect(readStampedZipSha(metaPath)).toBe(
      sha256Hex('alpha:aaa\nzeta:bbb\n'),
    );
    expect(readStampedZipSha(metaPath)).not.toBe(sha256Hex('ambient:zzz\n'));
    expect(readStampedZipSha(emptyMetaPath)).toBe(
      sha256Hex(
        'feeds/alpha.schedule.capnp.bin:111\nfeeds/zeta.schedule.capnp.bin:222\n',
      ),
    );
    expect(readStampedZipSha(emptyMetaPath)).not.toBe(
      sha256Hex('ambient:zzz\n'),
    );
  });

  it('prefers explicit feedStatePath over dataRoot/feed-state.json', () => {
    const dataDir = makeTempDir();
    const overrideDir = makeTempDir();
    const metaPath = writeMeta(dataDir);
    const overridePath = join(overrideDir, 'feed-state.json');
    writeFeedState(join(dataDir, 'feed-state.json'), {
      local: {zipSha256: '111'},
    });
    writeFeedState(overridePath, {
      override: {zipSha256: '999'},
    });

    const res = stampSnapshotMeta(
      dataDir,
      {[META_JSON_REL_PATH]: {bytes: 1, sha256: 'old'}},
      {feedStatePath: overridePath},
    );
    expect(res.updated).toBe(true);
    expect(readStampedZipSha(metaPath)).toBe(sha256Hex('override:999\n'));
  });

  it('falls back to dataRoot/feed-state.json when explicit feedStatePath is missing', () => {
    const dataDir = makeTempDir();
    const metaPath = writeMeta(dataDir);
    writeFeedState(join(dataDir, 'feed-state.json'), {
      zeta: {zipSha256: 'bbb'},
      alpha: {zipSha256: 'aaa'},
    });
    const missingPath = join(dataDir, 'does-not-exist-feed-state.json');

    const res = stampSnapshotMeta(
      dataDir,
      {[META_JSON_REL_PATH]: {bytes: 1, sha256: 'old'}},
      {feedStatePath: missingPath},
    );
    expect(res.updated).toBe(true);
    expect(readStampedZipSha(metaPath)).toBe(
      sha256Hex('alpha:aaa\nzeta:bbb\n'),
    );
  });

  it('resolves feed-state path only for DEFAULT_DATA_V1_DIR', () => {
    const customFeedsDir = makeTempDir('wg-r2-feeds-');
    expect(
      resolvePublishFeedStatePath(DEFAULT_DATA_V1_DIR, {
        WAITGRADE_FEEDS_DIR: customFeedsDir,
      }),
    ).toBe(join(resolve(customFeedsDir), 'feed-state.json'));

    expect(resolvePublishFeedStatePath(DEFAULT_DATA_V1_DIR, {})).toBe(
      join(REPO_ROOT, '.cache', 'feeds', 'feed-state.json'),
    );
    expect(
      resolvePublishFeedStatePath(DEFAULT_DATA_V1_DIR, {
        WAITGRADE_FEEDS_DIR: '   ',
      }),
    ).toBe(join(REPO_ROOT, '.cache', 'feeds', 'feed-state.json'));

    const customDataDir = makeTempDir('wg-r2-custom-');
    expect(
      resolvePublishFeedStatePath(customDataDir, {
        WAITGRADE_FEEDS_DIR: customFeedsDir,
      }),
    ).toBeUndefined();
    expect(resolvePublishFeedStatePath(customDataDir, {})).toBeUndefined();
  });
});
