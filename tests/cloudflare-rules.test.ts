import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import {
  DEFAULT_RULESETS_PATH,
  MANAGED_PHASES,
  REQUIRED_RATELIMIT_DYNAMIC_PATHS,
  REQUIRED_RATELIMIT_EXCLUSIONS,
  parseSyncArgs,
  resolveZoneId,
  syncCloudflareRules,
  validateRulesetConfig,
} from '../scripts/sync-cloudflare-rules.js';

const EXPECTED_AI_BOTS =
  'GPTBot CCBot ClaudeBot Google-Extended Bytespider Amazonbot Applebot-Extended meta-externalagent anthropic-ai Reflectionbot ElevenlabsCrawler'.split(
    ' ',
  );
const EXPECTED_SEO_BOTS =
  'Epochal-Search AhrefsBot SemrushBot SERankingBacklinksBot'.split(' ');
const EXPECTED_UNFURLERS =
  'twitterbot slackbot discordbot facebookexternalhit facebot linkedinbot whatsapp telegrambot bluesky redditbot pinterest applebot bingpreview skypeuripreview googlebot-image'.split(
    ' ',
  );

function loadPhasesOnlyConfig() {
  const raw = JSON.parse(readFileSync(DEFAULT_RULESETS_PATH, 'utf-8'));
  const {zone, phases} = validateRulesetConfig(raw as unknown);
  return {zone, phases};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

describe('infra/cloudflare/rulesets.json', () => {
  it('validates all four managed phases and updated cache rules', () => {
    const config = loadPhasesOnlyConfig();
    expect(config.zone).toBe('waitgrade.org');
    expect(Object.keys(config.phases).sort()).toEqual(
      [...MANAGED_PHASES].sort(),
    );

    const redirectRule = config.phases.http_request_dynamic_redirect.rules[0];
    expect(redirectRule?.ref).toBe('redirect_www_to_apex');
    expect(redirectRule?.action).toBe('redirect');
    expect(redirectRule?.action_parameters).toMatchObject({
      from_value: {status_code: 301, preserve_query_string: true},
    });

    const cacheRules = config.phases.http_request_cache_settings.rules;
    const byRef = new Map(cacheRules.map((r) => [r.ref, r]));
    expect(
      byRef.get('cache-immutable-astro-assets')?.action_parameters,
    ).toMatchObject({
      cache: true,
      edge_ttl: {mode: 'respect_origin'},
      browser_ttl: {mode: 'respect_origin'},
    });

    const discoveryExpr =
      byRef.get('cache-static-brand-and-discovery')?.expression ?? '';
    for (const marker of '/brand/ /data/ /robots.txt /sitemap.xml /changes.xml'.split(
      ' ',
    )) {
      expect(discoveryExpr).toContain(marker);
    }

    const staticHtml = byRef.get('cache-static-editorial-and-directories');
    expect(staticHtml?.expression).toContain('"/"');
    expect(staticHtml?.expression).toContain('"/near"');
    expect(staticHtml?.expression).toContain('"/near/"');
    expect(staticHtml?.expression).not.toContain('/location/');
    expect(staticHtml?.action_parameters).toMatchObject({
      browser_ttl: {mode: 'respect_origin'},
    });

    const ssrHtml = byRef.get('cache-ssr-entity-and-trip-pages');
    for (const p of '/station/ /agency/ /line/ /location/ /trip/ /changes'.split(
      ' ',
    )) {
      expect(ssrHtml?.expression).toContain(p);
    }
    expect(ssrHtml?.action_parameters).toMatchObject({
      cache: true,
      edge_ttl: {mode: 'respect_origin'},
      browser_ttl: {mode: 'respect_origin'},
    });
    expect(
      byRef.get('bypass-health-endpoint')?.action_parameters,
    ).toMatchObject({cache: false});
  });

  it('tightens rate limits and explicitly excludes static assets', () => {
    const rateRules = loadPhasesOnlyConfig().phases.http_ratelimit.rules;
    expect(rateRules).toHaveLength(1);
    const rule = rateRules[0];
    for (const p of '/trip/ /api/v1/ /og/ /badge/ /station/ /agency/ /line/ /location/ /changes'.split(
      ' ',
    )) {
      expect(rule?.expression).toContain(p);
    }
    expect(rule?.ratelimit).toMatchObject({
      characteristics: ['cf.colo.id', 'ip.src'],
      period: 10,
      requests_per_period: 20,
      mitigation_timeout: 10,
    });
    expect(rule?.expression).toMatch(/\bnot\s*\(/i);
    for (const excluded of REQUIRED_RATELIMIT_EXCLUSIONS) {
      expect(rule?.expression).toContain(excluded);
    }
  });

  it('configures 3 custom WAF rules matching robots.txt and protects /og/*', () => {
    const wafRules =
      loadPhasesOnlyConfig().phases.http_request_firewall_custom.rules;
    expect(wafRules).toHaveLength(3);
    expect(wafRules.some((r) => r.ref === 'allow-search-and-answer-bots')).toBe(
      false,
    );

    const [aiRule, seoRule, ogRule] = wafRules;
    expect([aiRule?.ref, seoRule?.ref, ogRule?.ref]).toEqual([
      'block-ai-training-scrapers',
      'block-seo-and-aggressive-crawlers',
      'protect-og-image-generation',
    ]);
    expect([aiRule?.action, seoRule?.action, ogRule?.action]).toEqual([
      'block',
      'block',
      'block',
    ]);

    const robots = readFileSync(
      join(process.cwd(), 'public', 'robots.txt'),
      'utf8',
    ).toLowerCase();
    const aiExpr = aiRule?.expression.toLowerCase() ?? '';
    const seoExpr = seoRule?.expression.toLowerCase() ?? '';
    for (const bot of EXPECTED_AI_BOTS) {
      expect(aiExpr).toContain(bot.toLowerCase());
      expect(robots).toContain(`user-agent: ${bot.toLowerCase()}`);
    }
    for (const bot of EXPECTED_SEO_BOTS) {
      expect(seoExpr).toContain(bot.toLowerCase());
      expect(robots).toContain(`user-agent: ${bot.toLowerCase()}`);
    }
    const ogExpr = ogRule?.expression.toLowerCase() ?? '';
    expect(ogExpr).toContain('"/og/"');
    expect(ogExpr).toContain('cf.client.bot');
    for (const unfurler of EXPECTED_UNFURLERS) {
      expect(ogExpr).toContain(unfurler);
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
    config: loadPhasesOnlyConfig(),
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
    const mutated = structuredClone(loadPhasesOnlyConfig());
    const rule = mutated.phases.http_ratelimit.rules[0];
    if (rule) { rule.expression = '(starts_with(http.request.uri.path, "/api/v1/"))'; }
    expect(() => validateRulesetConfig(mutated)).toThrow(/exclude static assets/i);
  });

  it('rejects configs missing required dynamic route prefixes in rate limiting', () => {
    for (const prefix of REQUIRED_RATELIMIT_DYNAMIC_PATHS) {
      const mutated = structuredClone(loadPhasesOnlyConfig());
      const rule = mutated.phases.http_ratelimit.rules[0];
      if (rule) { rule.expression = rule.expression.replaceAll(prefix, '/x/'); }
      expect(() => validateRulesetConfig(mutated)).toThrow(/cover dynamic routes/i);
    }
  });

  it('skips cleanly without token in non-strict mode and fails in strict mode', async () => {
    const config = loadPhasesOnlyConfig();
    const log = vi.fn();
    expect(
      (await syncCloudflareRules({config, mode: 'plan', log})).status,
    ).toBe('skipped');
    expect(log).toHaveBeenCalled();
    await expect(
      syncCloudflareRules({config, mode: 'plan', strict: true}),
    ).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
  });

  it('resolves zone id from env or via API lookup', async () => {
    expect(
      await resolveZoneId({
        zoneName: 'waitgrade.org',
        apiToken: 'tok',
        envZoneId: 'zone-env-123',
      }),
    ).toBe('zone-env-123');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        result: [{id: 'zone-api-456', name: 'waitgrade.org'}],
      }),
    );
    expect(
      await resolveZoneId({
        zoneName: 'waitgrade.org',
        apiToken: 'tok',
        fetchImpl: fetchMock,
      }),
    ).toBe('zone-api-456');
  });

  it('plans diffs reporting added, removed, and modified rule refs', async () => {
    const config = loadPhasesOnlyConfig();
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
      if (url.includes('http_request_firewall_custom')) {
        const existing = structuredClone(
          config.phases.http_request_firewall_custom.rules,
        );
        existing[0].expression = '(lower(http.user_agent) contains "gptbot")';
        existing.pop();
        existing.push({
          ref: 'allow-search-and-answer-bots',
          description: 'Old no-op',
          expression: '(cf.client.bot)',
          action: 'skip',
          enabled: true,
        });
        return jsonResponse({success: true, result: {rules: existing}});
      }
      return jsonResponse({success: true, result: {rules: []}});
    });

    const result = await runSync(fetchMock, {config});
    expect(result.status).toBe('planned');
    expect(result.diffs.some((d) => d.includes('up to date'))).toBe(true);
    expect(result.diffs.some((d) => d.includes('create entrypoint'))).toBe(
      true,
    );
    const wafDiff = result.diffs.find((d) =>
      d.includes('http_request_firewall_custom'),
    );
    expect(wafDiff).toContain('~block-ai-training-scrapers');
    expect(wafDiff).toContain('+protect-og-image-generation');
    expect(wafDiff).toContain('-allow-search-and-answer-bots');
  });

  it('plans up to date with reordered keys and applies PUT without kind/phase', async () => {
    const config = loadPhasesOnlyConfig();
    const reordered = Object.fromEntries(
      MANAGED_PHASES.map((p) => [p, sortKeys(config.phases[p].rules)]),
    );
    const planFetch = vi.fn<typeof fetch>(async (input) => {
      const phase = MANAGED_PHASES.find((p) => String(input).includes(p));
      return jsonResponse({
        success: true,
        result: {rules: phase ? reordered[phase] : []},
      });
    });
    const planRes = await runSync(planFetch, {config, zoneId: 'zone-1'});
    expect(planRes.diffs).toHaveLength(MANAGED_PHASES.length);
    for (const p of MANAGED_PHASES) {
      expect(planRes.diffs).toContain(
        `${p}: up to date (${config.phases[p].rules.length})`,
      );
    }

    const puts: Array<{url: string; body: Record<string, unknown>}> = [];
    const applyFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (init?.method === 'PUT') {
        puts.push({
          url: String(input),
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
      }
      return jsonResponse({success: true, result: {id: 'rs-1'}});
    });
    expect(
      (await runSync(applyFetch, {config, mode: 'apply', zoneId: 'zone-99'}))
        .status,
    ).toBe('applied');
    expect(puts).toHaveLength(MANAGED_PHASES.length);
    for (const [i, phase] of MANAGED_PHASES.entries()) {
      expect(puts[i]?.url).toBe(
        `https://api.cloudflare.com/client/v4/zones/zone-99/rulesets/phases/${phase}/entrypoint`,
      );
      expect(Object.keys(puts[i]?.body ?? {}).sort()).toEqual([
        'description',
        'name',
        'rules',
      ]);
    }
  });

  it('handles permission errors gracefully unless strict, and surfaces 500s', async () => {
    const err403 = {code: 10000, message: 'Authentication error'};
    const fetch403 = vi.fn<typeof fetch>(async () =>
      jsonResponse({success: false, errors: [err403]}, 403),
    );
    expect((await runSync(fetch403)).status).toBe('skipped');
    await expect(runSync(fetch403, {strict: true})).rejects.toThrow(/HTTP 403/);
    const fetch500 = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        {success: false, errors: [{code: 50000, message: 'E'}]},
        500,
      ),
    );
    await expect(
      runSync(fetch500, {mode: 'apply', zoneId: 'zone-99'}),
    ).rejects.toThrow(/HTTP 500/);
  });
});
