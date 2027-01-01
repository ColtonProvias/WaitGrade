import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {isValidSlug, resolveOrEvaluateLineEdge} from '../data/edge.js';
import {
  applySnapshotPageHeaders,
  corsPreflightResponse,
  matchesIfNoneMatch,
  safeDecodeParam,
} from './edge-http.js';
import {loadEdgeAgencyReport} from '../data/edge-storage.js';
import {getAgencyReport, getAgencyReportLocal} from '../data/local.js';
import {HTML_CSP, HTML_PERMISSIONS_POLICY} from '../core/constants.js';
import {onRequest} from '../middleware.js';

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
      const res = await onRequest(
        {request: new Request(url)} as Parameters<typeof onRequest>[0],
        next,
      );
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

    // `www` redirects happen in src/worker.ts (tested in edge-routes.test.ts),
    // so the middleware passes these requests through.
    const wwwRes = await callMiddleware(
      'https://www.waitgrade.org/agency/caltrain?x=1',
      async () => new Response('passed through', {status: 200}),
    );
    expect(wwwRes.status).toBe(200);
    expect(await wwwRes.text()).toBe('passed through');
  });

  it('applies the baseline CSP and Permissions-Policy on non-embed SSR HTML', async () => {
    const res = await onRequest(
      {
        request: new Request('https://waitgrade.org/agency/caltrain'),
      } as Parameters<typeof onRequest>[0],
      async () =>
        new Response('<html>ok</html>', {
          headers: {'Content-Type': 'text/html; charset=utf-8'},
        }),
    );

    if (!(res instanceof Response)) {
      throw new Error('Expected a Response from the middleware');
    }
    expect([
      res.headers.get('Content-Security-Policy'),
      res.headers.get('Permissions-Policy'),
    ]).toEqual([HTML_CSP, HTML_PERMISSIONS_POLICY]);
  });

  it('keeps geolocation available to the site for "Use my location"', () => {
    expect(HTML_PERMISSIONS_POLICY.split(', ')).toContain('geolocation=(self)');
  });

  it('keeps the baseline CSP and Permissions-Policy on 304 page responses', async () => {
    const request = new Request('https://waitgrade.org/agency/caltrain', {
      headers: {'If-None-Match': '*'},
    });

    const notModified = await applySnapshotPageHeaders(
      request,
      {status: 200, headers: new Headers()},
      true,
      false,
      'caltrain',
    );

    expect([
      notModified?.status,
      notModified?.headers.get('Content-Security-Policy'),
      notModified?.headers.get('Permissions-Policy'),
    ]).toEqual([304, HTML_CSP, HTML_PERMISSIONS_POLICY]);
  });

  it('rejects traversal slugs in edge and local agency/line report loaders', async () => {
    const requestedKeys: string[] = [];
    const agencyUuid = '0000000001001000000000000w';
    const lineUuid = '0000000001001000000000001g';
    mockEnv.DATA_BUCKET = {
      get: async (key: string) => {
        requestedKeys.push(key);
        if (key === `v1/agencies/${agencyUuid}.json`) {
          return {
            json: async <T>() =>
              ({entityId: agencyUuid, feedId: 'caltrain', lines: []}) as T,
          };
        }
        return null;
      },
    };

    const req = new Request(`https://waitgrade.org/agency/${agencyUuid}`);
    expect(await loadEdgeAgencyReport(req, '../secret')).toBeNull();
    expect(await loadEdgeAgencyReport(req, 'caltrain')).toBeNull();
    expect(
      await resolveOrEvaluateLineEdge(req, '../mainline', undefined, {
        resolvedLine: {
          entityId: '../mainline',
          feedId: 'caltrain',
          lineSlug: 'mainline',
          agencyId: agencyUuid,
          aliases: [],
          isCanonicalMatch: false,
        },
      }),
    ).toBeNull();
    expect(
      await resolveOrEvaluateLineEdge(req, 'caltrain', undefined, {
        resolvedLine: {
          entityId: 'caltrain',
          feedId: 'caltrain',
          lineSlug: 'mainline',
          agencyId: agencyUuid,
          aliases: [],
          isCanonicalMatch: false,
        },
      }),
    ).toBeNull();
    expect(requestedKeys).toEqual([]);

    // Even with a canonical line entityId, production mode never reads v1/lines/*
    expect(
      await resolveOrEvaluateLineEdge(req, lineUuid, undefined, {
        resolvedLine: {
          entityId: lineUuid,
          feedId: 'caltrain',
          lineSlug: 'mainline',
          agencyId: agencyUuid,
          aliases: [],
          isCanonicalMatch: true,
        },
      }),
    ).toBeNull();
    expect(requestedKeys.filter((k) => k.startsWith('v1/lines/'))).toEqual([]);

    const agencyOk = await loadEdgeAgencyReport(req, agencyUuid.toUpperCase());
    expect(agencyOk?.feedId).toBe('caltrain');
    expect(requestedKeys).toContain(`v1/agencies/${agencyUuid}.json`);

    const tempDir = mkdtempSync(join(tmpdir(), 'wg-local-reports-'));
    try {
      mkdirSync(join(tempDir, 'agencies'), {recursive: true});
      writeFileSync(
        join(tempDir, 'agencies', `${agencyUuid}.json`),
        JSON.stringify({entityId: agencyUuid, feedId: 'caltrain', lines: []}),
      );
      process.env.WAITGRADE_DATA_DIR = tempDir;

      expect(getAgencyReport('../caltrain')).toBeNull();
      expect(getAgencyReport('caltrain')).toBeNull();
      expect(getAgencyReport(agencyUuid)?.feedId).toBe('caltrain');
      expect(getAgencyReportLocal(agencyUuid)?.feedId).toBe('caltrain');
    } finally {
      rmSync(tempDir, {recursive: true, force: true});
    }
  });
});

describe('public/robots.txt and public/_headers policy', () => {
  it('separates search/answer bots from AI training scrapers without disallowing /trip/', () => {
    const robots = readFileSync(
      join(process.cwd(), 'public', 'robots.txt'),
      'utf8',
    );
    const blocks = new Map<string, string[]>();
    let currentAgent: string | null = null;
    for (const rawLine of robots.split('\n')) {
      const line = rawLine.trim();
      if (!line) {
        currentAgent = null;
        continue;
      }
      if (line.startsWith('User-agent:')) {
        currentAgent = line.slice('User-agent:'.length).trim();
        if (!blocks.has(currentAgent)) {
          blocks.set(currentAgent, []);
        }
      } else if (currentAgent) {
        blocks.get(currentAgent)?.push(line);
      }
    }

    expect(robots).toContain('Sitemap: https://waitgrade.org/sitemap.xml');
    expect(robots).not.toMatch(/^Disallow:\s*\/trip\/?/im);

    for (const agent of [
      '*',
      'OAI-SearchBot',
      'PerplexityBot',
      'Claude-SearchBot',
      'Googlebot',
      'Bingbot',
    ]) {
      const rules = blocks.get(agent);
      expect(rules, `expected robots rules for ${agent}`).toBeDefined();
      expect(rules).toContain('Allow: /');
      expect(rules).toContain('Disallow: /api/');
      expect(rules).toContain('Disallow: /badge/');
      expect(rules).toContain('Disallow: /og/');
      expect(rules).not.toContain('Disallow: /');
    }

    for (const agent of [
      'GPTBot',
      'CCBot',
      'ClaudeBot',
      'Google-Extended',
      'Bytespider',
      'Amazonbot',
      'Applebot-Extended',
      'meta-externalagent',
      'anthropic-ai',
      'Reflectionbot',
      'ElevenlabsCrawler',
      'Epochal-Search',
      'AhrefsBot',
      'SemrushBot',
      'SERankingBacklinksBot',
    ]) {
      expect(blocks.get(agent), `expected disallow for ${agent}`).toEqual([
        'Disallow: /',
      ]);
    }
  });

  it('declares cache headers for hashed assets, brand assets, data assets, robots.txt, sitemap.xml, and changes.xml', () => {
    const headersFile = readFileSync(
      join(process.cwd(), 'public', '_headers'),
      'utf8',
    );
    const sections = new Map<string, string[]>();
    let currentPath: string | null = null;
    for (const rawLine of headersFile.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        currentPath = null;
        continue;
      }
      if (!rawLine.startsWith(' ')) {
        currentPath = trimmed;
        sections.set(currentPath, []);
      } else if (currentPath) {
        sections.get(currentPath)?.push(trimmed);
      }
    }

    expect(sections.get('/*')).toEqual([
      'X-Content-Type-Options: nosniff',
      'Referrer-Policy: strict-origin-when-cross-origin',
      'X-Frame-Options: DENY',
      `Content-Security-Policy: ${HTML_CSP}`,
      `Permissions-Policy: ${HTML_PERMISSIONS_POLICY}`,
    ]);
    expect(sections.get('/_astro/*')).toEqual([
      'Cache-Control: public, max-age=31536000, immutable',
    ]);
    expect(sections.get('/brand/*')).toEqual([
      'Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
      'CDN-Cache-Control: public, max-age=604800, stale-while-revalidate=2592000',
    ]);
    expect(sections.get('/data/*')).toEqual([
      'Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
      'CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    ]);
    expect(sections.get('/robots.txt')).toEqual([
      'Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
      'CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    ]);
    expect(sections.get('/sitemap.xml')).toEqual([
      'Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
      'CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    ]);
    expect(sections.get('/changes.xml')).toEqual([
      'Content-Type: application/atom+xml; charset=utf-8',
      'Cache-Control: public, max-age=3600, stale-while-revalidate=86400',
      'CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800',
    ]);
  });
});
