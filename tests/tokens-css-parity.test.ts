import {readFileSync, readdirSync} from 'node:fs';
import {join, relative} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  GRADE_META,
  GRADE_META_DARK,
  MODE_COLORS,
} from '../src/design-system/tokens.js';

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, 'src');
const STYLES_DIR = join(SRC_DIR, 'styles');
const THEME_CSS = readFileSync(
  join(STYLES_DIR, 'theme-civic-slate.css'),
  'utf8',
);
const GLOBAL_CSS = readFileSync(join(STYLES_DIR, 'global.css'), 'utf8');
const BASE_LAYOUT = readFileSync(
  join(ROOT, 'src', 'layouts', 'BaseLayout.astro'),
  'utf8',
);

const RUNTIME_INLINE_VARS = new Set([
  '--line-color',
  '--line-text-color',
  '--popover-max-h',
  '--seg-weight',
  '--swatch-color',
  '--tile-underline-h',
  '--wl-min-h',
]);

function expandHex(hex: string): string {
  const clean = hex.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(clean)) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  return clean;
}

function extractCustomProps(block: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    props.set(match[1], match[2].trim());
  }
  return props;
}

function extractBlock(css: string, marker: string): string {
  const idx = css.indexOf(marker);
  expect(
    idx,
    `Expected block starting with "${marker}"`,
  ).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', idx);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') {
      depth += 1;
    } else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(open + 1, i);
      }
    }
  }
  throw new Error(`Unclosed block starting with "${marker}"`);
}

function extractEnclosingBlock(css: string, needle: string): string {
  const idx = css.indexOf(needle);
  expect(idx, `Expected "${needle}" in CSS`).toBeGreaterThanOrEqual(0);
  const open = css.lastIndexOf('{', idx);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') {
      depth += 1;
    } else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(open + 1, i);
      }
    }
  }
  throw new Error(`Unclosed block containing "${needle}"`);
}

function collectCssFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectCssFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

describe('AC-3 Civic Slate theme & ADR 0014 CSS parity', () => {
  it('configures DaisyUI v5 light default and dark prefersdark themes with flat radii', () => {
    expect(THEME_CSS).toMatch(/@import\s+['"]tailwindcss['"];/);
    expect(THEME_CSS).toMatch(/@plugin\s+['"]daisyui['"]/);
    expect(THEME_CSS).toContain('light --default');
    expect(THEME_CSS).toContain('dark --prefersdark');

    const lightBlock = extractEnclosingBlock(THEME_CSS, "name: 'light'");
    const darkBlock = extractEnclosingBlock(THEME_CSS, "name: 'dark'");
    const light = extractCustomProps(lightBlock);
    const dark = extractCustomProps(darkBlock);

    for (const [label, map] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      expect(map.get('--radius-box'), `${label} --radius-box`).toBe('2px');
      expect(map.get('--radius-field'), `${label} --radius-field`).toBe('2px');
      expect(map.get('--radius-selector'), `${label} --radius-selector`).toBe(
        '3px',
      );
      expect(map.get('--border'), `${label} --border`).toBe('1px');
      expect(map.get('--depth'), `${label} --depth`).toBe('0');
      expect(map.get('--noise'), `${label} --noise`).toBe('0');
    }

    expect(expandHex(light.get('--color-base-100') ?? '')).toBe('#fdfdfc');
    expect(expandHex(light.get('--color-base-200') ?? '')).toBe('#f3f4f6');
    expect(expandHex(light.get('--color-base-content') ?? '')).toBe('#111827');
    expect(expandHex(light.get('--color-accent') ?? '')).toBe('#4338ca');

    expect(expandHex(dark.get('--color-base-100') ?? '')).toBe('#101318');
    expect(expandHex(dark.get('--color-base-200') ?? '')).toBe('#181d24');
    expect(expandHex(dark.get('--color-base-content') ?? '')).toBe('#f3f4f6');
    expect(expandHex(dark.get('--color-accent') ?? '')).toBe('#a5b4fc');
  });

  it('matches GRADE_META (light) and GRADE_META_DARK (dark) hex tokens in CSS', () => {
    const rootProps = extractCustomProps(extractBlock(THEME_CSS, ':root {'));
    const darkProps = extractCustomProps(
      extractBlock(THEME_CSS, "[data-theme='dark'] {"),
    );
    const osDarkOuter = extractBlock(
      THEME_CSS,
      '@media (prefers-color-scheme: dark)',
    );
    const osDarkProps = extractCustomProps(
      extractBlock(osDarkOuter, ":root:not([data-theme='light']) {"),
    );

    const keys = [
      ['A', 'a'],
      ['B', 'b'],
      ['C', 'c'],
      ['D', 'd'],
      ['F', 'f'],
    ] as const;

    for (const [tokenKey, cssKey] of keys) {
      const lightTok = GRADE_META[tokenKey];
      expect(expandHex(rootProps.get(`--wg-${cssKey}-bg`) ?? '')).toBe(
        expandHex(lightTok.bg),
      );
      expect(expandHex(rootProps.get(`--wg-${cssKey}-fg`) ?? '')).toBe(
        expandHex(lightTok.fg),
      );

      const darkTok = GRADE_META_DARK[tokenKey];
      expect(expandHex(darkProps.get(`--wg-${cssKey}-bg`) ?? '')).toBe(
        expandHex(darkTok.bg),
      );
      expect(expandHex(darkProps.get(`--wg-${cssKey}-fg`) ?? '')).toBe(
        expandHex(darkTok.fg),
      );
      expect(expandHex(osDarkProps.get(`--wg-${cssKey}-bg`) ?? '')).toBe(
        expandHex(darkTok.bg),
      );
      expect(expandHex(osDarkProps.get(`--wg-${cssKey}-fg`) ?? '')).toBe(
        expandHex(darkTok.fg),
      );
    }

    expect(expandHex(rootProps.get('--wg-none-fg') ?? '')).toBe(
      expandHex(GRADE_META['—'].fg),
    );
    expect(expandHex(darkProps.get('--wg-none-fg') ?? '')).toBe(
      expandHex(GRADE_META_DARK['—'].fg),
    );
    expect(expandHex(osDarkProps.get('--wg-none-fg') ?? '')).toBe(
      expandHex(GRADE_META_DARK['—'].fg),
    );
  });

  it('has zero undefined var(--*) references across src/**/*.css', () => {
    const cssFiles = collectCssFiles(SRC_DIR);
    const defined = new Set<string>();
    const combined = cssFiles.map((filePath) => ({
      name: relative(ROOT, filePath),
      text: readFileSync(filePath, 'utf8'),
    }));

    for (const {text} of combined) {
      for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
        defined.add(m[1]);
      }
    }

    const undefinedRefs: string[] = [];
    for (const {name, text} of combined) {
      for (const m of text.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
        const prop = m[1];
        if (!defined.has(prop) && !RUNTIME_INLINE_VARS.has(prop)) {
          undefinedRefs.push(`${name}: ${prop}`);
        }
      }
    }

    expect(undefinedRefs).toEqual([]);
  });

  it('removes legacy prepaint badges, 999px pills, and box-shadow from core styles', () => {
    expect(GLOBAL_CSS).not.toMatch(/box-shadow\s*:(?!\s*none\b)/);
    expect(THEME_CSS).not.toMatch(/box-shadow\s*:(?!\s*none\b)/);
    for (const file of readdirSync(STYLES_DIR).filter((f) =>
      f.endsWith('.css'),
    )) {
      const text = readFileSync(join(STYLES_DIR, file), 'utf8');
      expect(text, `${file} wg-prepaint`).not.toContain('wg-prepaint');
      expect(text, `${file} 999px`).not.toContain('999px');
    }
  });

  it('keeps BaseLayout strictly system-driven with zero theme toggle or cookie logic', () => {
    expect(BASE_LAYOUT).not.toContain('wg_theme');
    expect(BASE_LAYOUT).not.toContain('Astro.cookies');
    expect(BASE_LAYOUT).not.toContain('data-theme-toggle');
    expect(BASE_LAYOUT).not.toContain('theme-toggle-btn');
    expect(THEME_CSS).toContain('@media (prefers-color-scheme: dark)');
  });

  it('matches MODE_COLORS tokens to [data-mode] --mode-color hex values in global.css', () => {
    const cssModes = new Map<string, string>();
    for (const match of GLOBAL_CSS.matchAll(
      /([^{}]+)\{[^}]*--mode-color\s*:\s*([^;]+);/gi,
    )) {
      const hex = expandHex(match[2]);
      for (const sel of match[1].matchAll(/\[data-mode='([a-z]+)'\]/gi)) {
        cssModes.set(sel[1].toUpperCase(), hex);
      }
    }

    const expectedEntries = Object.entries(MODE_COLORS);
    expect(expectedEntries.length).toBeGreaterThan(0);
    for (const [mode, hex] of expectedEntries) {
      expect(cssModes.get(mode), `[data-mode='${mode.toLowerCase()}']`).toBe(
        expandHex(hex),
      );
    }
  });

  it('contains zero retired ★ star characters across src/, crates/, tools/, and scripts/', () => {
    const offenders: string[] = [];
    const scanDirs = ['src', 'crates', 'tools', 'scripts'];
    const skipDirs = new Set(['node_modules', 'target', 'dist', '.git']);

    function walk(dir: string): void {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        if (skipDirs.has(entry.name)) {
          continue;
        }
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (
          entry.isFile() &&
          /\.(ts|tsx|js|mjs|astro|css|rs|py|sh|capnp|json|toml|md|svg)$/i.test(
            entry.name,
          )
        ) {
          const text = readFileSync(fullPath, 'utf8');
          if (text.includes('★')) {
            offenders.push(relative(ROOT, fullPath));
          }
        }
      }
    }

    for (const rel of scanDirs) {
      walk(join(ROOT, rel));
    }

    expect(offenders).toEqual([]);
  });
});
