import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig, resolveCueBinary} from '../scripts/load-config.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CUE_BIN = resolveCueBinary();

const ENABLED_MULTIMODAL_FEEDS = [
  'ac-transit-brt',
  'community-transit-swift',
  'cta',
  'go-transit',
  'kc-metro-rapid',
  'lametro-brt',
  'mbta',
  'muni',
  'pace-pulse',
  'septa-metro',
  'sound-transit',
  'stm',
  'ttc',
  'vta',
] as const;

function runCueVetNegative(
  overlayRelPath: string,
  overlayContent: string,
): boolean {
  const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-bus-cue-neg-'));
  try {
    cpSync(join(REPO_ROOT, 'cue.mod'), join(tempRoot, 'cue.mod'), {
      recursive: true,
    });
    cpSync(join(REPO_ROOT, 'config'), join(tempRoot, 'config'), {
      recursive: true,
    });
    writeFileSync(join(tempRoot, overlayRelPath), overlayContent, 'utf-8');
    try {
      execFileSync(CUE_BIN, ['vet', '-c', './config/...'], {
        cwd: tempRoot,
        stdio: 'pipe',
      });
      return true;
    } catch {
      return false;
    }
  } finally {
    rmSync(tempRoot, {recursive: true, force: true});
  }
}

describe('frequent bus CUE configuration and validation', () => {
  it('enables frequentBuses with locked defaults on the exact 14 multimodal feeds', () => {
    const cfg = loadExportedConfig(REPO_ROOT);
    const enabledSet = new Set<string>(ENABLED_MULTIMODAL_FEEDS);
    const enabledFeeds = cfg.feeds.filter(
      (f) => f.frequentBuses?.enabled === true,
    );

    expect(enabledFeeds.map((f) => f.id).sort()).toEqual(
      [...ENABLED_MULTIMODAL_FEEDS].sort(),
    );
    expect(cfg.feeds).toHaveLength(47);

    for (const feed of cfg.feeds) {
      if (enabledSet.has(feed.id)) {
        expect(feed.frequentBuses).toEqual({
          enabled: true,
          minWeekdayTripsPerDir: 45,
          maxDaytimeHeadwayMin: 15,
          daytimeStartMin: 420,
          daytimeEndMin: 1140,
          oppositeSidePairMaxMeters: 75,
        });
        expect(feed.coverage.excludesLocalBus).toBe(false);
        expect(feed.coverage.includedSummary.toLowerCase()).toContain('bus');
      } else {
        expect(feed.frequentBuses?.enabled ?? false).toBe(false);
        expect(feed.coverage.excludesLocalBus).toBe(true);
      }
    }

    const muni = cfg.feeds.find((f) => f.id === 'muni');
    expect(muni?.excludeRouteTypes).toEqual(['5']);
  }, 15_000);

  it('rejects invalid frequentBuses configs in config/validate.cue', () => {
    expect(
      runCueVetNegative(
        'config/feeds/zz_invalid_fb_excl_bus.cue',
        `package feeds
feeds: "cta": {
	"coverage": {
		"excludesLocalBus": true
	}
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/zz_invalid_fb_type3.cue',
        `package feeds
feeds: "muni": {
	"excludeRouteTypes": ["3", "5"]
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/zz_invalid_fb_type11.cue',
        `package feeds
feeds: "muni": {
	"excludeRouteTypes": ["5", "11"]
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/zz_invalid_fb_window.cue',
        `package feeds
feeds: "cta": {
	"frequentBuses": {
		"daytimeStartMin": 1140
		"daytimeEndMin":   420
	}
}
`,
      ),
    ).toBe(false);

    expect(
      runCueVetNegative(
        'config/feeds/zz_invalid_fb_equal_window.cue',
        `package feeds
feeds: "cta": {
	"frequentBuses": {
		"daytimeStartMin": 600
		"daytimeEndMin":   600
	}
}
`,
      ),
    ).toBe(false);
  }, 30_000);
});
