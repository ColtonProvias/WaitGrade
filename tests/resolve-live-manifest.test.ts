import crypto from 'node:crypto';
import {describe, expect, it} from 'vitest';
import {
  isValidManifestBytes,
  resolveLiveManifest,
} from '../scripts/resolve-live-manifest.js';

function makeResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {'content-type': 'application/json'},
  });
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

describe('isValidManifestBytes', () => {
  it('accepts JSON objects with a non-null files object', () => {
    const bytes = new TextEncoder().encode('{"files":{"a":"b"}}');
    expect(isValidManifestBytes(bytes)).toBe(true);
  });

  it('rejects empty, non-JSON, missing files, or null files', () => {
    expect(isValidManifestBytes(new Uint8Array())).toBe(false);
    expect(isValidManifestBytes(new TextEncoder().encode('not-json'))).toBe(
      false,
    );
    expect(isValidManifestBytes(new TextEncoder().encode('{}'))).toBe(false);
    expect(
      isValidManifestBytes(new TextEncoder().encode('{"files":null}')),
    ).toBe(false);
  });
});

describe('resolveLiveManifest', () => {
  it('uses primary manifest when valid and returns raw SHA-256 digest', async () => {
    const body = '{"files":{"registry.capnp.bin":"abc"}}';
    const seenUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      seenUrls.push(String(input));
      return makeResponse(body);
    };

    const result = await resolveLiveManifest({fetchImpl});
    expect(result).toEqual({
      sha: sha256(body),
      dataUrl: 'https://waitgrade.org/data/v1',
    });
    expect(seenUrls).toEqual(['https://waitgrade.org/data/v1/manifest.json']);
  });

  it('falls back to workers.dev when primary fails or returns invalid JSON', async () => {
    const fallbackBody = '{"files":{"registry.capnp.bin":"def"}}';
    const seenUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith('https://waitgrade.org')) {
        return makeResponse('{"files":null}', 200);
      }
      return makeResponse(fallbackBody, 200);
    };

    const result = await resolveLiveManifest({
      workersDevUrl: 'https://example.workers.dev/',
      fetchImpl,
    });
    expect(result).toEqual({
      sha: sha256(fallbackBody),
      dataUrl: 'https://example.workers.dev/data/v1',
    });
    expect(seenUrls).toEqual([
      'https://waitgrade.org/data/v1/manifest.json',
      'https://example.workers.dev/data/v1/manifest.json',
    ]);
  });

  it('returns seed when both endpoints fail', async () => {
    const fetchImpl: typeof fetch = async () => makeResponse('error', 503);

    const result = await resolveLiveManifest({
      workersDevUrl: 'https://example.workers.dev',
      fetchImpl,
    });
    expect(result).toEqual({
      sha: 'seed',
      dataUrl: 'https://example.workers.dev/data/v1',
    });
  });
});
