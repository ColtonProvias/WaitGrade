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

  it('returns seed with primary dataUrl when primary fails or returns invalid JSON', async () => {
    const seenUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      seenUrls.push(String(input));
      return makeResponse('{"files":null}', 200);
    };

    const result = await resolveLiveManifest({fetchImpl});
    expect(result).toEqual({
      sha: 'seed',
      dataUrl: 'https://waitgrade.org/data/v1',
    });
    expect(seenUrls).toEqual(['https://waitgrade.org/data/v1/manifest.json']);
  });
});
