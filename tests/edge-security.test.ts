import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  corsPreflightResponse,
  isValidSlug,
  matchesIfNoneMatch,
  safeDecodeParam,
} from '../src/data/edge.js';
import {
  loadEdgeAgencyReport,
  loadEdgeLineReport,
} from '../src/data/edge-storage.js';
import {
  getAgencyReport,
  getAgencyReportLocal,
  getLineReport,
  getLineReportLocal,
} from '../src/data/local.js';
import {onRequest} from '../src/middleware.js';

const mockEnv = vi.hoisted(() => ({
  DATA_BUCKET: undefined as
    | {
        get: (key: string) => Promise<{json: <T>() => Promise<T>} | null>;
      }
    | undefined,
}));

vi.mock('cloudflare:workers', () => ({env: mockEnv}));
vi.mock('astro:middleware', () => ({
  defineMiddleware: <T>(fn: T) => fn,
}));

afterEach(() => {
  mockEnv.DATA_BUCKET = undefined;
  delete process.env.WAITGRADE_DATA_DIR;
});

describe('edge parameter & HTTP security helpers', () => {
  it('validates slugs against path traversal and malformed characters', () => {
    expect(isValidSlug('ussfo-embr')).toBe(true);
    expect(isValidSlug('usnyc-123-a')).toBe(true);
    expect(isValidSlug('usnyc_123')).toBe(false);
    expect(isValidSlug('')).toBe(false);
    expect(isValidSlug('../secret')).toBe(false);
    expect(isValidSlug('%2e%2e/etc/passwd')).toBe(false);
    expect(isValidSlug('USSFO-EMBR')).toBe(false);
    expect(isValidSlug('station with spaces')).toBe(false);
    expect(isValidSlug('a'.repeat(129))).toBe(false);
  });

  it('safely decodes route parameters without throwing on invalid %-sequences', () => {
    expect(safeDecodeParam(' usnyc-tsq ')).toBe('usnyc-tsq');
    expect(safeDecodeParam('redwood%20city')).toBe('redwood city');
    expect(safeDecodeParam('%E0%A4%A')).toBe('');
    expect(safeDecodeParam(null)).toBe('');
    expect(safeDecodeParam(undefined)).toBe('');
    expect(safeDecodeParam('   ')).toBe('');
  });

  it('matches strong, weak, comma-separated, and wildcard If-None-Match ETags', () => {
    const etag = '"v1-abc123"';
    expect(matchesIfNoneMatch('"v1-abc123"', etag)).toBe(true);
    expect(matchesIfNoneMatch('W/"v1-abc123"', etag)).toBe(true);
    expect(matchesIfNoneMatch('"other", W/"v1-abc123"', etag)).toBe(true);
    expect(matchesIfNoneMatch('*', etag)).toBe(true);
    expect(matchesIfNoneMatch('"v1-other"', etag)).toBe(false);
    expect(matchesIfNoneMatch(null, etag)).toBe(false);
  });

  it('builds 204 CORS preflight responses allowing GET, HEAD, and OPTIONS', () => {
    const res = corsPreflightResponse();
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain(
      'OPTIONS',
    );
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('applies X-Frame-Options: DENY and Referrer-Policy on non-embed SSR HTML while allowing /embed/*', async () => {
    const callMiddleware = async (
      url: string,
      next: () => Promise<Response>,
    ): Promise<Response> => {
      const res = await onRequest({request: new Request(url)} as never, next);
      if (!(res instanceof Response)) {
        throw new Error(`Expected Response from middleware for ${url}`);
      }
      return res;
    };

    const htmlRes = await callMiddleware(
      'https://waitgrade.org/agency/caltrain',
      async () =>
        new Response('<html>ok</html>', {
          status: 200,
          headers: {'Content-Type': 'text/html; charset=utf-8'},
        }),
    );
    expect(htmlRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(htmlRes.headers.get('Referrer-Policy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(htmlRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const embedRes = await callMiddleware(
      'https://waitgrade.org/embed/station/usbrl-ctburlingame',
      async () =>
        new Response('<html>embed</html>', {
          status: 200,
          headers: {'Content-Type': 'text/html; charset=utf-8'},
        }),
    );
    expect(embedRes.headers.get('X-Frame-Options')).toBeNull();

    const jsonRes = await callMiddleware(
      'https://waitgrade.org/api/v1/agency/caltrain',
      async () =>
        new Response('{}', {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        }),
    );
    expect(jsonRes.headers.get('X-Frame-Options')).toBeNull();

    const wwwRes = await callMiddleware(
      'https://www.waitgrade.org/agency/caltrain?x=1',
      async () => new Response('unused'),
    );
    expect(wwwRes.status).toBe(301);
    expect(wwwRes.headers.get('Location')).toBe(
      'https://waitgrade.org/agency/caltrain?x=1',
    );
  });

  it('rejects traversal slugs in edge and local agency/line report loaders', async () => {
    const requestedKeys: string[] = [];
    mockEnv.DATA_BUCKET = {
      get: async (key: string) => {
        requestedKeys.push(key);
        if (key === 'v1/agencies/caltrain.json') {
          return {
            json: async <T>() => ({feedId: 'caltrain', lines: []}) as T,
          };
        }
        if (key === 'v1/lines/caltrain/mainline.json') {
          return {
            json: async <T>() =>
              ({
                feedId: 'caltrain',
                lineSlug: 'mainline',
                stops: [],
              }) as T,
          };
        }
        return null;
      },
    };

    const req = new Request('https://waitgrade.org/agency/caltrain');
    expect(await loadEdgeAgencyReport(req, '../secret')).toBeNull();
    expect(await loadEdgeLineReport(req, 'caltrain', '../mainline')).toBeNull();
    expect(requestedKeys).toEqual([]);

    const agencyOk = await loadEdgeAgencyReport(req, 'Caltrain');
    expect(agencyOk?.feedId).toBe('caltrain');
    const lineOk = await loadEdgeLineReport(req, 'caltrain', 'Mainline');
    expect(lineOk?.lineSlug).toBe('mainline');
    expect(requestedKeys).toEqual([
      'v1/agencies/caltrain.json',
      'v1/lines/caltrain/mainline.json',
    ]);

    const tempDir = mkdtempSync(join(tmpdir(), 'wg-local-reports-'));
    try {
      mkdirSync(join(tempDir, 'agencies'), {recursive: true});
      mkdirSync(join(tempDir, 'lines', 'caltrain'), {recursive: true});
      writeFileSync(
        join(tempDir, 'agencies', 'caltrain.json'),
        JSON.stringify({feedId: 'caltrain', lines: []}),
      );
      writeFileSync(
        join(tempDir, 'lines', 'caltrain', 'mainline.json'),
        JSON.stringify({feedId: 'caltrain', lineSlug: 'mainline', stops: []}),
      );
      process.env.WAITGRADE_DATA_DIR = tempDir;

      expect(getAgencyReport('../caltrain')).toBeNull();
      expect(getLineReport('caltrain', '../../etc/passwd')).toBeNull();
      expect(getAgencyReport('caltrain')?.feedId).toBe('caltrain');
      expect(getAgencyReportLocal('caltrain')?.feedId).toBe('caltrain');
      expect(getLineReport('caltrain', 'mainline')?.lineSlug).toBe('mainline');
      expect(getLineReportLocal('caltrain', 'mainline')?.lineSlug).toBe(
        'mainline',
      );
    } finally {
      rmSync(tempDir, {recursive: true, force: true});
    }
  });
});
