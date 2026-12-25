import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';

const ROOT = process.cwd();
const DRAWER_TSX = readFileSync(
  join(ROOT, 'src', 'islands', 'ShareEmbedDrawer.tsx'),
  'utf8',
);
const DRAWER_CSS = readFileSync(
  join(ROOT, 'src', 'islands', 'ShareEmbedDrawer.css'),
  'utf8',
);
const THEME_CSS = readFileSync(
  join(ROOT, 'src', 'styles', 'theme-civic-slate.css'),
  'utf8',
);

function extractShareClassesFromTsx(source: string): string[] {
  const classes = new Set<string>();
  for (const match of source.matchAll(/class(?:Name)?="([^"]+)"/g)) {
    for (const token of match[1].split(/\s+/)) {
      if (token.startsWith('share-')) {
        classes.add(token);
      }
    }
  }
  for (const match of source.matchAll(/class(?:Name)?=\{([^}]+)\}/g)) {
    for (const tokenMatch of match[1].matchAll(/\b(share-[a-z0-9-]+)\b/g)) {
      classes.add(tokenMatch[1]);
    }
  }
  return [...classes].sort();
}

function extractDefinedCustomProps(css: string): Set<string> {
  const defined = new Set<string>();
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:/gi)) {
    defined.add(match[1]);
  }
  return defined;
}

function extractReferencedCustomProps(css: string): string[] {
  const referenced = new Set<string>();
  for (const match of css.matchAll(/var\((--[a-z0-9-]+)/gi)) {
    referenced.add(match[1]);
  }
  return [...referenced].sort();
}

describe('ShareEmbedDrawer CSS contract', () => {
  it('defines a CSS selector for every .share-* class emitted by ShareEmbedDrawer.tsx', () => {
    const tsxClasses = extractShareClassesFromTsx(DRAWER_TSX);
    expect(tsxClasses.length).toBeGreaterThan(0);

    const missing = tsxClasses.filter((cls) => {
      const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return !new RegExp(`\\.${escaped}(?![a-z0-9-])`, 'i').test(DRAWER_CSS);
    });

    expect(missing, `Missing CSS selectors: ${missing.join(', ')}`).toEqual([]);
  });

  it('styles light and dark preview surfaces and wrapping snippet code blocks', () => {
    expect(DRAWER_CSS).toMatch(
      /\.share-preview-box\[data-surface=['"]light['"]\]/,
    );
    expect(DRAWER_CSS).toMatch(
      /\.share-preview-box\[data-surface=['"]dark['"]\]\s*\{[^}]*background:\s*#101318/s,
    );
    expect(DRAWER_CSS).toMatch(
      /\.share-snippet-code--wrap\s*\{[^}]*overflow-wrap:\s*anywhere/s,
    );
    expect(DRAWER_CSS).toMatch(
      /\.share-snippet-code--wrap\s*\{[^}]*white-space:\s*pre-wrap/s,
    );
  });

  it('references only custom properties defined in theme-civic-slate.css', () => {
    const defined = extractDefinedCustomProps(THEME_CSS);
    const referenced = extractReferencedCustomProps(DRAWER_CSS);
    expect(referenced.length).toBeGreaterThan(0);

    const undefinedVars = referenced.filter((name) => !defined.has(name));
    expect(
      undefinedVars,
      `Undefined CSS custom properties: ${undefinedVars.join(', ')}`,
    ).toEqual([]);
  });

  it('uses mutually exclusive responsive media queries and preserves forced-colors and print rules', () => {
    expect(DRAWER_CSS).toContain('@media (min-width: 769px)');
    expect(DRAWER_CSS).toContain('@media (max-width: 768px)');
    expect(DRAWER_CSS).toContain(
      '@media (min-width: 769px) and (pointer: fine)',
    );
    expect(DRAWER_CSS).toContain(
      '@media (max-width: 768px), (pointer: coarse)',
    );
    expect(DRAWER_CSS).toContain('@media (forced-colors: active)');
    expect(DRAWER_CSS).toContain('@media print');
    expect(DRAWER_CSS).not.toContain('@media (max-width: 640px)');
  });
});
