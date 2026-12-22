import {describe, expect, it, vi} from 'vitest';
import {
  parsePurgeArgs,
  purgeCloudflareCache,
  resolveZoneId,
  type PurgeLogger,
} from '../scripts/purge-cache.js';

function createLogger(): {
  logger: PurgeLogger;
  logs: string[];
  warnings: string[];
} {
  const logs: string[] = [];
  const warnings: string[] = [];
  return {
    logger: {
      log: (msg: string) => logs.push(msg),
      warn: (msg: string) => warnings.push(msg),
    },
    logs,
    warnings,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

describe('purge-cache script', () => {
  it('parses --dry-run and --strict flags', () => {
    expect(parsePurgeArgs([])).toEqual({dryRun: false, strict: false});
    expect(parsePurgeArgs(['--dry-run'])).toEqual({
      dryRun: true,
      strict: false,
    });
    expect(parsePurgeArgs(['--strict'])).toEqual({
      dryRun: false,
      strict: true,
    });
    expect(parsePurgeArgs(['--dry-run', '--strict'])).toEqual({
      dryRun: true,
      strict: true,
    });
  });

  it('skips network calls in --dry-run mode', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const {logger, logs} = createLogger();

    const result = await purgeCloudflareCache({
      dryRun: true,
      apiToken: 'test-token',
      zoneId: 'zone-123',
      fetchFn,
      logger,
    });

    expect(result).toEqual({status: 'dry-run', zoneId: 'zone-123'});
    expect(fetchFn).not.toHaveBeenCalled();
    expect(logs[0]).toContain('zone-123');
    expect(logs[0]).not.toContain('test-token');
  });

  it('uses explicit CLOUDFLARE_ZONE_ID and sends purge_everything payload', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        errors: [],
        result: {id: 'zone-abc'},
      }),
    );
    const {logger, logs} = createLogger();

    const result = await purgeCloudflareCache({
      apiToken: 'secret-token-value',
      zoneId: 'zone-abc',
      fetchFn,
      logger,
    });

    expect(result).toEqual({status: 'purged', zoneId: 'zone-abc'});
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/zones/zone-abc/purge_cache',
    );
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({purge_everything: true}));
    expect(init?.headers).toEqual({
      Authorization: 'Bearer secret-token-value',
      'Content-Type': 'application/json',
    });
    expect(logs[0]).toContain('zone-abc');
    expect(logs[0]).not.toContain('secret-token-value');
  });

  it('falls back to zones lookup when CLOUDFLARE_ZONE_ID is omitted', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          errors: [],
          result: [{id: 'zone-looked-up', name: 'waitgrade.org'}],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          errors: [],
          result: {id: 'zone-looked-up'},
        }),
      );
    const {logger} = createLogger();

    const result = await purgeCloudflareCache({
      apiToken: 'lookup-token',
      zoneId: '',
      fetchFn,
      logger,
    });

    expect(result).toEqual({status: 'purged', zoneId: 'zone-looked-up'});
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      'https://api.cloudflare.com/client/v4/zones?name=waitgrade.org',
    );
    expect(fetchFn.mock.calls[1]?.[0]).toBe(
      'https://api.cloudflare.com/client/v4/zones/zone-looked-up/purge_cache',
    );
  });

  it('returns undefined from resolveZoneId when lookup returns 403', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          errors: [{code: 10000, message: 'Authentication error'}],
        },
        403,
      ),
    );

    const zoneId = await resolveZoneId({
      apiToken: 'limited-token',
      zoneName: 'waitgrade.org',
      fetchFn,
    });

    expect(zoneId).toBeUndefined();
  });

  it('skips cleanly when API token is missing and fails under --strict', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const {logger, warnings} = createLogger();

    const skipped = await purgeCloudflareCache({
      apiToken: '',
      zoneId: 'zone-123',
      fetchFn,
      logger,
    });
    expect(skipped).toEqual({status: 'skipped', reason: 'missing-api-token'});
    expect(warnings).toHaveLength(1);
    expect(fetchFn).not.toHaveBeenCalled();

    await expect(
      purgeCloudflareCache({
        apiToken: '',
        zoneId: 'zone-123',
        strict: true,
        fetchFn,
        logger,
      }),
    ).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
  });

  it('skips cleanly when zone cannot be resolved and fails under --strict', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        success: true,
        errors: [],
        result: [],
      }),
    );
    const {logger, warnings} = createLogger();

    const skipped = await purgeCloudflareCache({
      apiToken: 'no-zone-token',
      zoneId: '',
      fetchFn,
      logger,
    });
    expect(skipped).toEqual({status: 'skipped', reason: 'missing-zone-id'});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain('no-zone-token');

    await expect(
      purgeCloudflareCache({
        apiToken: 'no-zone-token',
        zoneId: '',
        strict: true,
        fetchFn,
        logger,
      }),
    ).rejects.toThrow(/could not resolve Cloudflare zone ID/);
  });

  it('skips cleanly on 403 purge permission error when non-strict and throws when strict', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          success: false,
          errors: [{code: 10000, message: 'Authentication error'}],
        },
        403,
      ),
    );
    const {logger, warnings} = createLogger();

    const skipped = await purgeCloudflareCache({
      apiToken: 'readonly-token',
      zoneId: 'zone-123',
      fetchFn,
      logger,
    });
    expect(skipped).toEqual({
      status: 'skipped',
      zoneId: 'zone-123',
      reason: 'insufficient-permissions',
    });
    expect(warnings[0]).toContain('HTTP 403');
    expect(warnings[0]).not.toContain('readonly-token');

    await expect(
      purgeCloudflareCache({
        apiToken: 'readonly-token',
        zoneId: 'zone-123',
        strict: true,
        fetchFn,
        logger,
      }),
    ).rejects.toThrow(/HTTP 403/);
  });

  it('throws on non-permission API errors and unsuccessful response payloads', async () => {
    const serverErrFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          errors: [
            {code: 9109, message: 'Unauthorized to access requested resource'},
          ],
        },
        500,
      ),
    );
    const {logger} = createLogger();

    await expect(
      purgeCloudflareCache({
        apiToken: 'tok-500',
        zoneId: 'zone-123',
        fetchFn: serverErrFetch,
        logger,
      }),
    ).rejects.toThrow(/HTTP 500.*9109/);

    const rejectedFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: false,
        errors: [{code: 1082, message: 'Invalid zone identifier'}],
      }),
    );

    await expect(
      purgeCloudflareCache({
        apiToken: 'tok-bad',
        zoneId: 'zone-bad',
        fetchFn: rejectedFetch,
        logger,
      }),
    ).rejects.toThrow(/Invalid zone identifier/);
  });
});
