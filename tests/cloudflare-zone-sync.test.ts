import {readFileSync} from 'node:fs';
import {describe, expect, it, vi} from 'vitest';
import {
  syncZoneConfig,
  validateBotManagement,
  validateZoneSettings,
} from '../scripts/lib/cloudflare-zone-sync.js';
import {
  DEFAULT_RULESETS_PATH,
  syncCloudflareRules,
  validateRulesetConfig,
} from '../scripts/sync-cloudflare-rules.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

const SAMPLE_ZONE_SETTINGS = {
  smart_tiered_cache: 'on' as const,
  ssl: 'strict',
  early_hints: 'on' as const,
  '0rtt': 'on' as const,
  email_obfuscation: 'off' as const,
  security_header: {
    strict_transport_security: {
      enabled: true,
      max_age: 31536000,
      include_subdomains: true,
      preload: false,
      nosniff: true,
    },
  },
};

const SAMPLE_BOT_MGMT = {
  ai_bots_protection: 'disabled',
  ai_training: 'block',
  ai_search: 'disabled',
  ai_user: 'disabled',
  fight_mode: false,
  enable_js: true,
  is_robots_txt_managed: false,
};

describe('zone_settings and bot_management validation', () => {
  it('accepts omitted or valid configs', () => {
    const errs: string[] = [];
    expect(validateZoneSettings(undefined, errs)).toBeUndefined();
    expect(validateBotManagement(undefined, errs)).toBeUndefined();
    expect(validateZoneSettings(SAMPLE_ZONE_SETTINGS, errs)).toEqual(
      SAMPLE_ZONE_SETTINGS,
    );
    expect(validateBotManagement(SAMPLE_BOT_MGMT, errs)).toEqual(
      SAMPLE_BOT_MGMT,
    );
    expect(errs).toEqual([]);
  });

  it('rejects unknown keys and invalid value types', () => {
    const errs: string[] = [];
    validateZoneSettings(
      {
        bogus: 'on',
        early_hints: 'yes',
        ssl: '',
        security_header: 'invalid',
      },
      errs,
    );
    expect(errs).toContain('Unknown zone_settings key "bogus".');
    expect(errs).toContain('zone_settings.early_hints must be "on" or "off".');
    expect(errs).toContain('zone_settings.ssl must be a non-empty string.');
    expect(errs).toContain('zone_settings.security_header must be an object.');

    const botErrs: string[] = [];
    validateBotManagement(
      {
        extra: true,
        ai_bots_protection: '',
        fight_mode: 'false',
      },
      botErrs,
    );
    expect(botErrs).toContain('Unknown bot_management key "extra".');
    expect(botErrs).toContain(
      'bot_management.ai_bots_protection must be a non-empty string.',
    );
    expect(botErrs).toContain('bot_management.fight_mode must be a boolean.');
  });
});

describe('syncZoneConfig', () => {
  it('plans up to date with canonicalized nested keys and detects diffs', async () => {
    const fetchUpToDate = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/cache/tiered_cache_smart_topology_enable')) {
        return jsonResponse({success: true, result: {value: 'on'}});
      }
      if (url.endsWith('/settings/security_header')) {
        return jsonResponse({
          success: true,
          result: {
            value: {
              strict_transport_security: {
                nosniff: true,
                preload: false,
                include_subdomains: true,
                max_age: 31536000,
                enabled: true,
              },
            },
          },
        });
      }
      if (url.endsWith('/bot_management')) {
        return jsonResponse({
          success: true,
          result: {...SAMPLE_BOT_MGMT, unmanaged_extra_field: 'ignored'},
        });
      }
      const key = url.split(
        '/settings/',
      )[1] as keyof typeof SAMPLE_ZONE_SETTINGS;
      return jsonResponse({
        success: true,
        result: {value: SAMPLE_ZONE_SETTINGS[key]},
      });
    });

    const diffs = await syncZoneConfig({
      zoneId: 'zone-1',
      token: 'tok',
      mode: 'plan',
      strict: false,
      fetchImpl: fetchUpToDate,
      log: vi.fn(),
      zoneSettings: SAMPLE_ZONE_SETTINGS,
      botManagement: SAMPLE_BOT_MGMT,
    });
    expect(diffs).toEqual([
      'zone_settings/smart_tiered_cache: up to date',
      'zone_settings/ssl: up to date',
      'zone_settings/early_hints: up to date',
      'zone_settings/0rtt: up to date',
      'zone_settings/email_obfuscation: up to date',
      'zone_settings/security_header: up to date',
      'bot_management: up to date',
    ]);

    const fetchChanged = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/bot_management')) {
        return jsonResponse({
          success: true,
          result: {...SAMPLE_BOT_MGMT, ai_training: 'disabled'},
        });
      }
      return jsonResponse({success: true, result: {value: 'off'}});
    });
    const changed = await syncZoneConfig({
      zoneId: 'zone-1',
      token: 'tok',
      mode: 'plan',
      strict: false,
      fetchImpl: fetchChanged,
      log: vi.fn(),
      zoneSettings: {smart_tiered_cache: 'on', early_hints: 'on'},
      botManagement: SAMPLE_BOT_MGMT,
    });
    expect(changed).toEqual([
      'zone_settings/smart_tiered_cache: update',
      'zone_settings/early_hints: update',
      'bot_management: update (ai_training)',
    ]);
  });

  it('applies exact HTTP methods, URLs, and JSON payloads', async () => {
    const calls: Array<{url: string; method: string; body: unknown}> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
      });
      return jsonResponse({success: true, result: {}});
    });

    const diffs = await syncZoneConfig({
      zoneId: 'zone-42',
      token: 'tok',
      mode: 'apply',
      strict: false,
      fetchImpl: fetchMock,
      log: vi.fn(),
      zoneSettings: SAMPLE_ZONE_SETTINGS,
      botManagement: SAMPLE_BOT_MGMT,
    });

    expect(diffs).toHaveLength(7);
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/cache/tiered_cache_smart_topology_enable',
        method: 'PATCH',
        body: {value: 'on'},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/settings/ssl',
        method: 'PATCH',
        body: {value: 'strict'},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/settings/early_hints',
        method: 'PATCH',
        body: {value: 'on'},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/settings/0rtt',
        method: 'PATCH',
        body: {value: 'on'},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/settings/email_obfuscation',
        method: 'PATCH',
        body: {value: 'off'},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/settings/security_header',
        method: 'PATCH',
        body: {value: SAMPLE_ZONE_SETTINGS.security_header},
      },
      {
        url: 'https://api.cloudflare.com/client/v4/zones/zone-42/bot_management',
        method: 'PUT',
        body: SAMPLE_BOT_MGMT,
      },
    ]);
  });

  it('warns and continues on 401/403 in non-strict mode, throws in strict mode', async () => {
    const log = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/settings/ssl') || url.endsWith('/bot_management')) {
        return jsonResponse(
          {success: false, errors: [{code: 10000, message: 'Forbidden'}]},
          403,
        );
      }
      return jsonResponse({success: true, result: {value: 'on'}});
    });

    const diffs = await syncZoneConfig({
      zoneId: 'zone-1',
      token: 'tok',
      mode: 'plan',
      strict: false,
      fetchImpl: fetchMock,
      log,
      zoneSettings: {ssl: 'strict', early_hints: 'on'},
      botManagement: SAMPLE_BOT_MGMT,
    });
    expect(diffs).toEqual([
      'zone_settings/ssl: skipped (missing Zone Settings: Edit)',
      'zone_settings/early_hints: up to date',
      'bot_management: skipped (missing Bot Management: Edit)',
    ]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Zone Settings: Edit'),
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Bot Management: Edit'),
    );

    await expect(
      syncZoneConfig({
        zoneId: 'zone-1',
        token: 'tok',
        mode: 'plan',
        strict: true,
        fetchImpl: fetchMock,
        log: vi.fn(),
        zoneSettings: {ssl: 'strict'},
      }),
    ).rejects.toThrow(/HTTP 403/);
  });

  it('wires zone config sync into syncCloudflareRules', async () => {
    const raw = JSON.parse(
      readFileSync(DEFAULT_RULESETS_PATH, 'utf-8'),
    ) as unknown;
    const config = validateRulesetConfig(raw);
    expect(config.zone_settings).toEqual(SAMPLE_ZONE_SETTINGS);
    expect(config.bot_management).toEqual(SAMPLE_BOT_MGMT);
    const seenUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('/rulesets/phases/')) {
        return jsonResponse({success: true, result: {rules: []}});
      }
      if (url.endsWith('/bot_management')) {
        return jsonResponse({success: true, result: SAMPLE_BOT_MGMT});
      }
      return jsonResponse({success: true, result: {value: 'off'}});
    });
    const res = await syncCloudflareRules({
      config,
      mode: 'plan',
      apiToken: 'tok',
      zoneId: 'zone-1',
      fetchImpl: fetchMock,
      log: vi.fn(),
    });
    expect(res.status).toBe('planned');
    expect(
      seenUrls.some((u) =>
        u.endsWith('/cache/tiered_cache_smart_topology_enable'),
      ),
    ).toBe(true);
    expect(seenUrls.some((u) => u.endsWith('/bot_management'))).toBe(true);
  });
});
