import {describe, expect, it, vi} from 'vitest';
import {
  corsPreflightResponse,
  isValidSlug,
  matchesIfNoneMatch,
  safeDecodeParam,
} from '../src/data/edge.js';

vi.mock('cloudflare:workers', () => ({env: {}}));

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
});
