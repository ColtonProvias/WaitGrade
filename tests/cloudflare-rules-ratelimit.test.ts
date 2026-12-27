import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {
  DEFAULT_RULESETS_PATH,
  REQUIRED_RATELIMIT_DYNAMIC_PATHS,
  validateRulesetConfig,
} from '../scripts/sync-cloudflare-rules.js';

function loadConfig() {
  const raw = JSON.parse(readFileSync(DEFAULT_RULESETS_PATH, 'utf-8'));
  return validateRulesetConfig(raw as unknown);
}

describe('sync-cloudflare-rules rate-limit dynamic path validation', () => {
  it('rejects configs missing required dynamic route prefixes in rate limiting', () => {
    for (const prefix of REQUIRED_RATELIMIT_DYNAMIC_PATHS) {
      const mutated = structuredClone(loadConfig());
      const rule = mutated.phases.http_ratelimit.rules[0];
      if (rule) {
        rule.expression = rule.expression.replaceAll(prefix, '/x/');
      }
      expect(() => validateRulesetConfig(mutated)).toThrow(
        /cover dynamic routes/i,
      );
    }
  });
});
