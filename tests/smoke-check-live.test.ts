import {describe, expect, it} from 'vitest';
import {
  METRO_SLUGS,
  PRIMARY_BASE_URL,
  checkFullEndpoints,
  checkRefreshEndpoints,
  parseSmokeCheckArgs,
  runSmokeChecks,
} from '../scripts/smoke-check-live.js';

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {'content-type': 'application/json'},
  });
}

function redirectRes(location: string, status = 301): Response {
  return new Response(null, {status, headers: {location}});
}

function makeFullMockFetch(baseUrl: string): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url === 'https://www.waitgrade.org/') {
      return redirectRes('https://waitgrade.org/');
    }
    if (url === 'https://www.waitgrade.org/agencies') {
      return redirectRes('https://waitgrade.org/agencies');
    }
    if (url === `${baseUrl}/sources`) {
      return redirectRes(`${baseUrl}/agencies`);
    }
    if (url === `${baseUrl}/api/v1/health`) {
      return jsonRes({ok: true});
    }
    if (url === `${baseUrl}/api/v1/agencies`) {
      return jsonRes({
        feeds: [
          {coverage: {includedSummary: 'All routes'}, modes: ['rail']},
          {coverage: {includedSummary: 'Core lines'}, modes: ['metro']},
        ],
      });
    }
    if (url === `${baseUrl}/api/v1/sources`) {
      return jsonRes({feeds: [{id: 'a'}, {id: 'b'}]});
    }
    if (url === `${baseUrl}/changes.xml`) {
      return new Response('<feed></feed>', {status: 200});
    }
    if (url === `${baseUrl}/api/v1/changes`) {
      return jsonRes({
        schemaVersion: 1,
        lastCheckedAt: '2026-12-25T00:00:00Z',
        feedsCheckedCount: 2,
      });
    }
    if (url === `${baseUrl}/design`) {
      return new Response('<html>WaitGrade Badge Generator</html>', {
        status: 200,
      });
    }
    if (url === `${baseUrl}/api/v1/station/usbrl-ctburlingame`) {
      return jsonRes({code: 'usbrl-ctburlingame', destinations: [{}]});
    }
    if (url === `${baseUrl}/api/v1/trip/usbrl-ctburlingame/ussjc-snv`) {
      return jsonRes({combined: {summary: 'Every 30 min'}});
    }
    if (url === `${baseUrl}/api/v1/trip/ussjc-snv/ussfo-sfo`) {
      return jsonRes({
        transferSummary: {representativeLegs: [{}, {}]},
      });
    }
    for (const slug of METRO_SLUGS) {
      if (url === `${baseUrl}/api/v1/station/${slug}`) {
        return jsonRes({serviceLines: [{color: '#DA291C'}]});
      }
    }
    return new Response('ok', {status: 200});
  };
}

describe('parseSmokeCheckArgs', () => {
  it('parses refresh mode and material-changes env flag', () => {
    const opts = parseSmokeCheckArgs(
      [
        '--mode',
        'refresh',
        '--primary-retries',
        '2',
        '--primary-delay-ms',
        '0',
      ],
      {
        MATERIAL_CHANGES: 'true',
        WORKERS_DEV_URL: 'https://preview.workers.dev/',
      },
    );
    expect(opts.mode).toBe('refresh');
    expect(opts.materialChanges).toBe(true);
    expect(opts.workersDevUrl).toBe('https://preview.workers.dev');
    expect(opts.primaryRetries).toBe(2);
    expect(opts.primaryDelayMs).toBe(0);
  });

  it('rejects invalid mode', () => {
    expect(() => parseSmokeCheckArgs(['--mode', 'partial'])).toThrow(
      /Invalid --mode/,
    );
  });
});

describe('checkFullEndpoints', () => {
  it('passes when all primary endpoints and host isolation match', async () => {
    await expect(
      checkFullEndpoints(PRIMARY_BASE_URL, 'agencies.json', {
        fetchImpl: makeFullMockFetch(PRIMARY_BASE_URL),
        readFileSync: () => JSON.stringify({feeds: [{}, {}]}),
        log: () => {},
      }),
    ).resolves.toBeUndefined();
  });

  it('fails if metro station lacks a branded line color', async () => {
    const baseFetch = makeFullMockFetch(PRIMARY_BASE_URL);
    await expect(
      checkFullEndpoints(PRIMARY_BASE_URL, 'agencies.json', {
        fetchImpl: async (input, init) => {
          if (String(input).endsWith('/usbos-bos')) {
            return jsonRes({serviceLines: [{color: '#005EA5'}]});
          }
          return baseFetch(input, init);
        },
        readFileSync: () => JSON.stringify({feeds: [{}, {}]}),
        log: () => {},
      }),
    ).rejects.toThrow(/branded line color/);
  });
});

describe('checkRefreshEndpoints', () => {
  it('skips material-change endpoints when materialChanges is false', async () => {
    const seen: string[] = [];
    await checkRefreshEndpoints('https://waitgrade.org', false, {
      fetchImpl: async (input) => {
        const url = String(input);
        seen.push(url);
        if (url.endsWith('/api/v1/health')) {
          return jsonRes({ok: true});
        }
        if (url.endsWith('/changes.xml')) {
          return new Response('<feed/>', {status: 200});
        }
        if (url.endsWith('/api/v1/changes')) {
          return jsonRes({
            schemaVersion: 1,
            lastCheckedAt: '2026-12-25T00:00:00Z',
          });
        }
        return new Response('ok', {status: 200});
      },
    });
    expect(seen).toEqual([
      'https://waitgrade.org/api/v1/health',
      'https://waitgrade.org/changes',
      'https://waitgrade.org/changes.xml',
      'https://waitgrade.org/api/v1/changes',
    ]);
  });
});

describe('runSmokeChecks', () => {
  it('falls back to workers.dev after primary retries are exhausted', async () => {
    const fallbackUrl = 'https://fallback.workers.dev';
    const fallbackFetch = makeFullMockFetch(fallbackUrl);
    const sleeps: number[] = [];

    const result = await runSmokeChecks(
      {
        mode: 'full',
        materialChanges: false,
        primaryBaseUrl: PRIMARY_BASE_URL,
        workersDevUrl: fallbackUrl,
        agenciesJsonPath: 'agencies.json',
        primaryRetries: 2,
        primaryDelayMs: 5,
        fallbackRetries: 2,
        fallbackDelayMs: 10,
      },
      {
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.includes('waitgrade.org')) {
            return new Response('down', {status: 502});
          }
          return fallbackFetch(input, init);
        },
        readFileSync: () => JSON.stringify({feeds: [{}, {}]}),
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: () => {},
        error: () => {},
      },
    );

    expect(result).toEqual({ok: true, passedBaseUrl: fallbackUrl});
    expect(sleeps).toEqual([5, 5]);
  });

  it('returns ok=false and attempts diagnostic health fetch on full failure', async () => {
    const seen: string[] = [];
    const result = await runSmokeChecks(
      {
        mode: 'full',
        materialChanges: false,
        primaryBaseUrl: PRIMARY_BASE_URL,
        workersDevUrl: 'https://fallback.workers.dev',
        agenciesJsonPath: 'agencies.json',
        primaryRetries: 1,
        primaryDelayMs: 0,
        fallbackRetries: 1,
        fallbackDelayMs: 0,
      },
      {
        fetchImpl: async (input) => {
          seen.push(String(input));
          return new Response('down', {status: 503});
        },
        sleep: async () => {},
        log: () => {},
        error: () => {},
      },
    );

    expect(result.ok).toBe(false);
    expect(seen.at(-1)).toBe('https://fallback.workers.dev/api/v1/health');
  });
});
