import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {ModeCode} from '../src/core/types.js';
import {GRADE_META, MODE_COLORS} from '../src/design-system/tokens.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const GLOBAL_CSS_PATH = join(REPO_ROOT, 'src', 'styles', 'global.css');

function expandHexColor(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (/^#[0-9A-F]{3}$/.test(clean)) {
    const [, r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return clean;
}

function parseCssAttributeBlocks(
  css: string,
  attrName: string,
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const blockRe = new RegExp(
    `\\[${attrName}=['"]([^'"]+)['"]\\]\\s*\\{([^}]+)\\}`,
    'g',
  );
  let match: RegExpExecArray | null = blockRe.exec(css);
  while (match !== null) {
    const attrVal = match[1];
    const body = match[2];
    const vars = new Map<string, string>();
    const propRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let prop: RegExpExecArray | null = propRe.exec(body);
    while (prop !== null) {
      vars.set(prop[1], prop[2].trim());
      prop = propRe.exec(body);
    }
    out.set(attrVal, vars);
    match = blockRe.exec(css);
  }
  return out;
}

describe('design tokens <-> global.css parity', () => {
  const css = readFileSync(GLOBAL_CSS_PATH, 'utf-8');

  it('matches every GRADE_META hex color in [data-grade] CSS custom properties', () => {
    const gradeBlocks = parseCssAttributeBlocks(css, 'data-grade');
    const keys: Array<keyof typeof GRADE_META> = ['A', 'B', 'C', 'D', 'F', '—'];
    for (const key of keys) {
      const cssKey = key === '—' ? 'none' : key.toLowerCase();
      const vars = gradeBlocks.get(cssKey);
      expect(
        vars,
        `Missing [data-grade='${cssKey}'] block in global.css`,
      ).toBeDefined();
      if (!vars) {
        continue;
      }
      const token = GRADE_META[key];
      expect(expandHexColor(vars.get('--grade-bg') ?? '')).toBe(
        expandHexColor(token.bg),
      );
      expect(expandHexColor(vars.get('--grade-fg') ?? '')).toBe(
        expandHexColor(token.fg),
      );
      expect(expandHexColor(vars.get('--grade-soft') ?? '')).toBe(
        expandHexColor(token.soft),
      );
      expect(expandHexColor(vars.get('--grade-soft-text') ?? '')).toBe(
        expandHexColor(token.softText),
      );
      expect(expandHexColor(vars.get('--grade-border') ?? '')).toBe(
        expandHexColor(token.border),
      );
    }
  });

  it('matches every MODE_COLORS hex color in [data-mode] CSS custom properties', () => {
    const modeBlocks = parseCssAttributeBlocks(css, 'data-mode');
    const modes: ModeCode[] = [
      'HSR',
      'RAIL',
      'METRO',
      'LRT',
      'BRT',
      'BUS',
      'FERRY',
    ];
    for (const mode of modes) {
      const cssKey = mode.toLowerCase();
      const vars = modeBlocks.get(cssKey);
      expect(
        vars,
        `Missing [data-mode='${cssKey}'] block in global.css`,
      ).toBeDefined();
      if (!vars) {
        continue;
      }
      expect(expandHexColor(vars.get('--mode-color') ?? '')).toBe(
        expandHexColor(MODE_COLORS[mode]),
      );
    }
  });
});
