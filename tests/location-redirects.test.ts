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

describe('location redirects and alias folding', () => {
  const cfg = loadExportedConfig(REPO_ROOT);
  const raw = readFileSync(resolve(REPO_ROOT, 'public/_redirects'), 'utf-8');
  const rules = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  it('preserves /sources -> /agencies redirects', () => {
    expect(rules).toContain('/sources /agencies 301');
    expect(rules).toContain('/sources/ /agencies 301');
  });

  it('contains zero static /location/* UN/LOCODE rules in public/_redirects', () => {
    expect(rules.filter((r) => r.startsWith('/location/'))).toEqual([]);
  });

  it('removes cityLocodeMap and generates non-country-fallback folded and legacy city slugs for feed and crosswalk cities', () => {
    expect('cityLocodeMap' in cfg).toBe(false);
    const countryFallbacks = new Set(
      cfg.countryFallbackCities ?? ['United States'],
    );
    const forbidden = new Set([
      'usamr',
      'chxxx',
      'frxxx',
      'dexxx',
      'caxxx',
      'jpxxx',
      'united-states',
      'switzerland',
      'france',
      'germany',
      'canada',
      'japan',
    ]);
    const cities = new Set<string>();
    for (const feed of cfg.feeds) {
      cities.add(feed.defaultCity);
      for (const city of Object.values(feed.stopCities ?? {})) {
        cities.add(city);
      }
    }
    for (const region of cfg.regions) {
      for (const cw of region.crosswalks) {
        if (cw.city) {
          cities.add(cw.city);
        }
      }
    }
    expect(cities.size).toBeGreaterThanOrEqual(70);
    for (const city of cities) {
      if (countryFallbacks.has(city)) {
        continue;
      }
      const oldSlug = legacyAsciiSlugifyCity(city);
      const folded = slugifyCity(city);
      expect(forbidden.has(oldSlug)).toBe(false);
      expect(forbidden.has(folded)).toBe(false);
    }
  });

  it('preserves legacy and folded slugs for the five Quebec diacritic cities', () => {
    const expected: ReadonlyArray<[string, string, string]> = [
      ['Saint-Jérôme, QC', 'saint-j-r-me-qc', 'saint-jerome-qc'],
      ['Sainte-Thérèse, QC', 'sainte-th-r-se-qc', 'sainte-therese-qc'],
      ['Rosemère, QC', 'rosem-re-qc', 'rosemere-qc'],
      ["Baie-d'Urfé, QC", 'baie-durf-qc', 'baie-durfe-qc'],
      ["L'Île-Perrot, QC", 'l-le-perrot-qc', 'lile-perrot-qc'],
    ];
    for (const [city, legacy, folded] of expected) {
      expect(legacyAsciiSlugifyCity(city)).toBe(legacy);
      expect(slugifyCity(city)).toBe(folded);
    }
    expect(slugifyCity('Montréal, QC')).toBe('montreal-qc');
  });
});
