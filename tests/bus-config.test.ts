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
  'big-blue-bus',
  'community-transit-swift',
  'cta',
  'de-vbb',
  'fr-idfm',
  'go-transit',
  'kc-metro-rapid',
  'lametro-brt',
  'marta',
  'mbta',
  'mdot-bus',
  'metro-transit-msp',
  'miway',
  'mta-bus-bronx',
  'mta-bus-brooklyn',
  'mta-bus-company',
  'mta-bus-manhattan',
  'mta-bus-queens',
  'mta-bus-staten-island',
  'muni',
  'nctd',
  'oc-transpo',
  'pace-pulse',
  'rtd-denver',
  'rtl',
  'samtrans',
  'sd-mts',
  'septa-metro',
  'sound-transit',
  'stl',
  'stm',
  'translink',
  'trimet',
  'ttc',
  'vta',
  'wmata-bus',
  'yrt',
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
  it('enables frequentBuses with valid invariants on the exact 38 multimodal feeds', () => {
    const cfg = loadExportedConfig(REPO_ROOT);
    const enabledFeeds = cfg.feeds.filter(
      (f) => f.frequentBuses?.enabled === true,
    );

    expect(enabledFeeds.map((f) => f.id).sort()).toEqual(
      [...ENABLED_MULTIMODAL_FEEDS].sort(),
    );
    expect(cfg.feeds).toHaveLength(75);
    for (const feed of enabledFeeds) {
      const fb = feed.frequentBuses;
      expect(fb?.enabled).toBe(true);
      expect(fb?.minWeekdayTripsPerDir).toBeGreaterThanOrEqual(1);
      expect(fb?.maxDaytimeHeadwayMin).toBeGreaterThan(0);
      expect(fb?.maxDaytimeHeadwayMin).toBeLessThanOrEqual(30);
      expect(fb?.daytimeStartMin).toBe(420);
      expect(fb?.daytimeEndMin).toBe(1140);
      expect(fb?.oppositeSidePairMaxMeters).toBe(75);
      expect(feed.coverage.excludesLocalBus).toBe(false);
      expect(feed.coverage.includedSummary.toLowerCase()).toContain('bus');
    }
  }, 15_000);

  it('keeps frequentBuses disabled and excludesLocalBus true on non-multimodal feeds', () => {
    const cfg = loadExportedConfig(REPO_ROOT);
    const enabledSet = new Set<string>(ENABLED_MULTIMODAL_FEEDS);
    const disabledFeeds = cfg.feeds.filter((f) => !enabledSet.has(f.id));

    expect(disabledFeeds).toHaveLength(37);
    for (const feed of disabledFeeds) {
      expect(feed.frequentBuses?.enabled ?? false).toBe(false);
      expect(feed.coverage.excludesLocalBus).toBe(true);
    }
  }, 15_000);

  it('excludes only cable car route type 5 on Muni', () => {
    const cfg = loadExportedConfig(REPO_ROOT);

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
