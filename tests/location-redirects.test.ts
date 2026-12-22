import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {loadExportedConfig} from '../scripts/load-config.js';
import {slugifyCity} from '../src/core/config-types.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function legacyAsciiSlugifyCity(city: string): string {
  return (
    city
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'location'
  );
}

describe('legacy /location/* 301 redirects', () => {
  const cfg = loadExportedConfig(REPO_ROOT);
  const raw = readFileSync(resolve(REPO_ROOT, 'public/_redirects'), 'utf-8');
  const rules = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  it('stays well below the 2,000-rule Cloudflare static redirect limit', () => {
    expect(rules.length).toBeGreaterThan(2);
    expect(rules.length).toBeLessThan(2000);
  });

  it('preserves /sources -> /agencies redirects', () => {
    expect(rules).toContain('/sources /agencies 301');
    expect(rules).toContain('/sources/ /agencies 301');
  });

  it('maps every non-"United States" city legacy slug (with & without trailing slash) to lowercase locode 301', () => {
    const ruleSet = new Set(rules);
    for (const [city, locode] of Object.entries(cfg.cityLocodeMap)) {
      if (city === 'United States') {
        continue;
      }
      const oldSlug = legacyAsciiSlugifyCity(city);
      const target = `/location/${locode.toLowerCase()}`;
      expect(
        ruleSet.has(`/location/${oldSlug} ${target} 301`),
        `missing redirect for ${city} (${oldSlug} -> ${target})`,
      ).toBe(true);
      expect(
        ruleSet.has(`/location/${oldSlug}/ ${target} 301`),
        `missing trailing-slash redirect for ${city} (${oldSlug}/ -> ${target})`,
      ).toBe(true);
    }
  });

  it('maps the five Quebec diacritic city slugs to their lowercase locodes', () => {
    const ruleSet = new Set(rules);
    const expected: ReadonlyArray<[string, string]> = [
      ['saint-j-r-me-qc', 'casjr'],
      ['sainte-th-r-se-qc', 'casth'],
      ['rosem-re-qc', 'carsm'],
      ['baie-durf-qc', 'cabdu'],
      ['l-le-perrot-qc', 'calip'],
    ];
    for (const [oldSlug, locode] of expected) {
      expect(ruleSet.has(`/location/${oldSlug} /location/${locode} 301`)).toBe(
        true,
      );
      expect(ruleSet.has(`/location/${oldSlug}/ /location/${locode} 301`)).toBe(
        true,
      );
    }
  });

  it('emits zero /location/usamr or /location/united-states rules', () => {
    for (const rule of rules) {
      expect(rule).not.toContain('/location/usamr');
      expect(rule).not.toContain('/location/united-states');
    }
  });

  it('folds Latin diacritics to ASCII in slugifyCity', () => {
    expect(slugifyCity('Montréal, QC')).toBe('montreal-qc');
    expect(slugifyCity('Saint-Jérôme, QC')).toBe('saint-jerome-qc');
    expect(slugifyCity("Baie-d'Urfé, QC")).toBe('baie-durfe-qc');
    expect(slugifyCity("L'Île-Perrot, QC")).toBe('lile-perrot-qc');
    expect(slugifyCity('Rosemère, QC')).toBe('rosemere-qc');
    expect(slugifyCity('Sainte-Thérèse, QC')).toBe('sainte-therese-qc');
  });
});
