import {describe, expect, it} from 'vitest';
import {loadExportedConfig} from '../scripts/load-config.js';
import {REPO_ROOT, runCueVetNegative} from './cue-vet-runner.js';

describe('feed redistributionPolicy CUE schema', () => {
  it('defaults every exported feed to derived_only', () => {
    const cfg = loadExportedConfig(REPO_ROOT);
    expect(cfg.feeds.length).toBeGreaterThan(0);
    for (const feed of cfg.feeds) {
      expect(feed.redistributionPolicy, `feed ${feed.id}`).toBe('derived_only');
    }
  });

  it('accepts a valid override setting redistributionPolicy to "open"', () => {
    const ok = runCueVetNegative(
      'config/feeds/test_redistribution_open.cue',
      'package feeds\n\nfeeds: "caltrain": redistributionPolicy: "open"\n',
    );
    expect(ok).toBe(true);
  });

  it('rejects an invalid redistributionPolicy value ("public")', () => {
    const ok = runCueVetNegative(
      'config/feeds/test_redistribution_invalid.cue',
      'package feeds\n\nfeeds: "caltrain": redistributionPolicy: "public"\n',
    );
    expect(ok).toBe(false);
  });
});
