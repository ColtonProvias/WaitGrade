import {readFileSync} from 'node:fs';
import {describe, expect, it, vi} from 'vitest';
import {
  DEFAULT_RULESETS_PATH,
  MANAGED_PHASES,
  REQUIRED_RATELIMIT_EXCLUSIONS,
  parseSyncArgs,
  resolveZoneId,
  syncCloudflareRules,
  validateRulesetConfig,
} from '../scripts/sync-cloudflare-rules.js';

const EXPECTED_ALLOWED_BOTS = [
  'OAI-SearchBot',
  'PerplexityBot',
  'Claude-SearchBot',
  'Googlebot',
  'Bingbot',
] as const;

const EXPECTED_BLOCKED_BOTS = [
  'GPTBot',
  'CCBot',
  'ClaudeBot',
  'Google-Extended',
  'Bytespider',
  'Amazonbot',
  'Applebot-Extended',
  'meta-externalagent',
  'anthropic-ai',
] as const;

function loadRepoConfig() {
  const raw = JSON.parse(
    readFileSync(DEFAULT_RULESETS_PATH, 'utf-8'),
  ) as unknown;
  return validateRulesetConfig(raw);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

describe('infra/cloudflare/rulesets.json', () => {
  it('validates all four managed phases and required rules', () => {
    const config = loadRepoConfig();
    expect(config.zone).toBe('waitgrade.org');
    expect(Object.keys(config.phases).sort()).toEqual(
      [...MANAGED_PHASES].sort(),
    );

    const redirectRule = config.phases.http_request_dynamic_redirect.rules[0];
    expect(redirectRule?.ref).toBe('redirect_www_to_apex');
    expect(redirectRule?.action).toBe('redirect');
    expect(redirectRule?.expression).toContain('www.waitgrade.org');
    expect(redirectRule?.action_parameters).toMatchObject({
      from_value: {
        status_code: 301,
        preserve_query_string: true,
      },
    });

    const cacheRules = config.phases.http_request_cache_settings.rules;
    const cacheExprs = cacheRules.map((rule) => rule.expression);
    expect(cacheExprs.some((expr) => expr.includes('/_astro/'))).toBe(true);
    expect(cacheExprs.some((expr) => expr.includes('/brand/'))).toBe(true);
    expect(cacheExprs.some((expr) => expr.includes('/robots.txt'))).toBe(true);
    expect(cacheExprs.some((expr) => expr.includes('/sitemap.xml'))).toBe(true);
    expect(cacheExprs.some((expr) => expr.includes('/changes.xml'))).toBe(true);

    const staticHtmlRule = cacheRules.find(
      (rule) => rule.ref === 'cache-static-editorial-and-directories',
    );
    expect(staticHtmlRule?.expression).toContain('"/"');
    expect(staticHtmlRule?.expression).toContain('"/about"');
    expect(staticHtmlRule?.expression).toContain('"/location/"');

    const ssrHtmlRule = cacheRules.find(
      (rule) => rule.ref === 'cache-ssr-entity-and-trip-pages',
    );
    for (const prefix of [
      '/station/',
      '/agency/',
      '/line/',
      '/trip/',
      '/changes',
    ]) {
      expect(ssrHtmlRule?.expression).toContain(prefix);
    }
    expect(ssrHtmlRule?.action_parameters).toMatchObject({
      cache: true,
      edge_ttl: {mode: 'respect_origin'},
    });

    const healthRule = cacheRules.find((rule) =>
      rule.expression.includes('/api/v1/health'),
    );
    expect(healthRule?.action_parameters).toMatchObject({cache: false});
  });

  it('explicitly excludes static assets from rate limits', () => {
    const config = loadRepoConfig();
    const rateRules = config.phases.http_ratelimit.rules;
    expect(rateRules.length).toBeGreaterThan(0);
    for (const rule of rateRules) {
      for (const prefix of [
        '/trip/',
        '/api/v1/',
        '/og/',
        '/badge/',
        '/station/',
        '/agency/',
        '/line/',
      ]) {
        expect(rule.expression).toContain(prefix);
      }
      expect(rule.ratelimit).toMatchObject({
        period: 10,
        mitigation_timeout: 10,
      });
      expect(rule.expression).toMatch(/\bnot\s*\(/i);
      for (const excluded of REQUIRED_RATELIMIT_EXCLUSIONS) {
        expect(rule.expression).toContain(excluded);
      }
    }
  });

  it('separates allowed search/answer bots from blocked AI training scrapers', () => {
    const config = loadRepoConfig();
    const wafRules = config.phases.http_request_firewall_custom.rules;
    const allowIndex = wafRules.findIndex((rule) => rule.action === 'skip');
    const blockIndex = wafRules.findIndex((rule) => rule.action === 'block');
    expect(blockIndex).toBeGreaterThanOrEqual(0);
    expect(allowIndex).toBeGreaterThanOrEqual(0);
    expect(blockIndex).toBeLessThan(allowIndex);
    const allowRule = wafRules[allowIndex];
    const blockRule = wafRules[blockIndex];
    expect(blockRule?.ref).toBe('block-ai-training-scrapers');
    expect(allowRule?.ref).toBe('allow-search-and-answer-bots');

    const allowExpr = allowRule?.expression.toLowerCase() ?? '';
    const blockExpr = blockRule?.expression.toLowerCase() ?? '';

    for (const bot of EXPECTED_ALLOWED_BOTS) {
      expect(allowExpr).toContain(bot.toLowerCase());
      expect(blockExpr).not.toContain(bot.toLowerCase());
    }
    for (const bot of EXPECTED_BLOCKED_BOTS) {
      expect(blockExpr).toContain(bot.toLowerCase());
      expect(allowExpr).not.toContain(bot.toLowerCase());
    }
  });
});

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) {
    return v.map(sortKeys);
  }
  return v && typeof v === 'object'
    ? Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, val]) => [k, sortKeys(val)]),
      )
    : v;
}

function runSync(
  fetchImpl: typeof fetch,
  opts: Partial<Parameters<typeof syncCloudflareRules>[0]> = {},
) {
  return syncCloudflareRules({
    config: loadRepoConfig(),
    mode: 'plan',
    apiToken: 'tok',
    fetchImpl,
    log: vi.fn(),
    ...opts,
  });
}

describe('scripts/sync-cloudflare-rules.ts', () => {
  it('parses CLI flags and rejects conflicting modes', () => {
    expect(parseSyncArgs(['--plan'])).toMatchObject({
      mode: 'plan',
      strict: false,
    });
    expect(parseSyncArgs(['--apply', '--strict'])).toMatchObject({
      mode: 'apply',
      strict: true,
    });
    expect(
      parseSyncArgs(['--config', 'custom/rulesets.json']).configPath,
    ).toContain('custom/rulesets.json');
    expect(() => parseSyncArgs(['--plan', '--apply'])).toThrow(/not both/i);
  });

  it('rejects configs missing static asset exclusions in rate limiting', () => {
    const config = loadRepoConfig();
    const mutated = structuredClone(config);
    const firstRule = mutated.phases.http_ratelimit.rules[0];
    if (firstRule) {
      firstRule.expression = '(starts_with(http.request.uri.path, "/api/v1/"))';
    }
    expect(() => validateRulesetConfig(mutated)).toThrow(
      /exclude static assets/i,
    );
  });

  it('skips cleanly without token in non-strict mode and fails in strict mode', async () => {
    const config = loadRepoConfig();
    const log = vi.fn();

    const skipped = await syncCloudflareRules({config, mode: 'plan', log});
    expect(skipped.status).toBe('skipped');
    expect(log).toHaveBeenCalled();

    await expect(
      syncCloudflareRules({config, mode: 'plan', strict: true}),
    ).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
  });

  it('resolves zone id from env or via API lookup', async () => {
    const fromEnv = await resolveZoneId({
      zoneName: 'waitgrade.org',
      apiToken: 'tok',
      envZoneId: 'zone-env-123',
    });
    expect(fromEnv).toBe('zone-env-123');

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        result: [{id: 'zone-api-456', name: 'waitgrade.org'}],
      }),
    );
    const fromApi = await resolveZoneId({
      zoneName: 'waitgrade.org',
      apiToken: 'tok',
      fetchImpl: fetchMock,
    });
    expect(fromApi).toBe('zone-api-456');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.cloudflare.com/client/v4/zones?name=waitgrade.org',
    );
  });

  it('plans diffs against existing and missing phase entrypoints', async () => {
    const config = loadRepoConfig();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('/zones?name=')) {
        return jsonResponse({
          success: true,
          result: [{id: 'zone-1', name: 'waitgrade.org'}],
        });
      }
      if (url.includes('http_request_dynamic_redirect')) {
        return jsonResponse({
          success: true,
          result: {rules: config.phases.http_request_dynamic_redirect.rules},
        });
      }
      if (url.includes('http_request_cache_settings')) {
        return jsonResponse(
          {success: false, errors: [{code: 10003, message: 'Not found'}]},
          404,
        );
      }
      return jsonResponse({success: true, result: {rules: []}});
    });

    const result = await runSync(fetchMock, {config});
    expect(result.status).toBe('planned');
    expect(result.zoneId).toBe('zone-1');
    expect(result.diffs.some((d) => d.includes('up to date'))).toBe(true);
    expect(result.diffs.some((d) => d.includes('create entrypoint'))).toBe(
      true,
    );
    expect(result.diffs.some((d) => d.includes('update'))).toBe(true);
  });

  it('plans up to date when API returns alphabetically reordered nested keys', async () => {
    const config = loadRepoConfig();
    const reordered = Object.fromEntries(
      MANAGED_PHASES.map((p) => [p, sortKeys(config.phases[p].rules)]),
    );
    expect(JSON.stringify(reordered.http_request_cache_settings)).not.toBe(
      JSON.stringify(config.phases.http_request_cache_settings.rules),
    );
    expect(JSON.stringify(reordered.http_ratelimit)).not.toBe(
      JSON.stringify(config.phases.http_ratelimit.rules),
    );
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const phase = MANAGED_PHASES.find((p) => String(input).includes(p));
      return jsonResponse({
        success: true,
        result: {rules: phase ? reordered[phase] : []},
      });
    });

    const result = await runSync(fetchMock, {config, zoneId: 'zone-1'});
    expect(result.status).toBe('planned');
    expect(result.diffs).toHaveLength(MANAGED_PHASES.length);
    for (const phase of MANAGED_PHASES) {
      const len = config.phases[phase].rules.length;
      expect(result.diffs).toContain(`${phase}: up to date (${len})`);
    }
  });

  it('applies all four phase entrypoints via PUT without kind or phase', async () => {
    const config = loadRepoConfig();
    const puts: Array<{url: string; body: Record<string, unknown>}> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === 'PUT') {
        puts.push({
          url: String(input),
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
      }
      return jsonResponse({success: true, result: {id: 'rs-1'}});
    });

    const result = await runSync(fetchMock, {
      config,
      mode: 'apply',
      zoneId: 'zone-99',
    });
    expect(result.status).toBe('applied');
    expect(puts).toHaveLength(MANAGED_PHASES.length);
    for (const [i, phase] of MANAGED_PHASES.entries()) {
      const put = puts[i];
      const body = put?.body ?? {};
      const keys = Object.keys(body).sort();
      expect(put?.url).toBe(
        `https://api.cloudflare.com/client/v4/zones/zone-99/rulesets/phases/${phase}/entrypoint`,
      );
      expect(keys).toEqual(['description', 'name', 'rules']);
      expect(body).not.toHaveProperty('kind');
      expect(body).not.toHaveProperty('phase');
      expect(body).toEqual({
        name: `${config.zone} ${phase}`,
        description: config.phases[phase].description,
        rules: config.phases[phase].rules,
      });
    }
  });

  it('handles permission errors gracefully unless strict mode is enabled', async () => {
    const err = {code: 10000, message: 'Authentication error'};
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({success: false, errors: [err]}, 403),
    );
    expect((await runSync(fetchMock)).status).toBe('skipped');
    await expect(runSync(fetchMock, {strict: true})).rejects.toThrow(
      /HTTP 403/,
    );
  });

  it('surfaces non-permission API errors even in non-strict mode', async () => {
    const err = {code: 50000, message: 'Internal error'};
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({success: false, errors: [err]}, 500),
    );
    await expect(
      runSync(fetchMock, {mode: 'apply', zoneId: 'zone-99'}),
    ).rejects.toThrow(/HTTP 500/);
  });
});
