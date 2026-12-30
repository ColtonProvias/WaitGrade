import {describe, expect, it} from 'vitest';
import {
  extractChangedFeedIds,
  parseChangedFeedsArgs,
} from '../scripts/check-changed-feeds.js';

describe('extractChangedFeedIds', () => {
  it('extracts sorted unique feed IDs matching config/feeds/<id>.cue', () => {
    const changed = [
      'config/feeds/us-sf-bart.cue',
      'config/feeds/ca-on-ttc.cue',
      'config/feeds/us-sf-bart.cue',
      './config/feeds/gb-london-tfl.cue',
      'config/regions/nyc.cue',
      'config/feeds/README.md',
      'config/feeds/nested/ignored.cue',
      'config/feeds/UPPER.cue',
      'src/pages/index.astro',
    ];

    expect(extractChangedFeedIds(changed)).toEqual([
      'ca-on-ttc',
      'gb-london-tfl',
      'us-sf-bart',
    ]);
  });

  it('returns an empty array when no feed config files match', () => {
    expect(
      extractChangedFeedIds(['src/core/grade.ts', 'config/agencies/nyc.cue']),
    ).toEqual([]);
  });
});

describe('parseChangedFeedsArgs', () => {
  it('parses --base-sha, --feeds, and --dry-run flags', () => {
    expect(
      parseChangedFeedsArgs([
        '--base-sha',
        'abc123',
        '--feeds=us-sf-bart, ca-on-ttc',
        '--dry-run',
      ]),
    ).toEqual({
      baseSha: 'abc123',
      feeds: ['us-sf-bart', 'ca-on-ttc'],
      dryRun: true,
    });
  });

  it('throws on unknown flags', () => {
    expect(() => parseChangedFeedsArgs(['--unknown'])).toThrow(
      'Unknown argument: --unknown',
    );
  });
});
