import {beforeEach, describe, expect, it, vi} from 'vitest';

const {handleMock} = vi.hoisted(() => ({
  handleMock: vi.fn(async () => new Response('ssr-ok', {status: 200})),
}));

vi.mock('@astrojs/cloudflare/handler', () => ({
  handle: handleMock,
}));

import worker from '../src/worker.js';

const mockEnv = {} as Env;
const mockCtx = {} as ExecutionContext;

beforeEach(() => {
  handleMock.mockClear();
});

describe('worker host guard', () => {
  it.each([
    'https://waitgrade-web.cj-77a.workers.dev/',
    'https://preview-abc123-waitgrade-web.cj-77a.workers.dev/api/v1/health',
    'https://waitgrade-web.cj-77a.workers.dev./',
    'https://workers.dev/agencies',
    'https://WAITGRADE-WEB.CJ-77A.WORKERS.DEV./spec',
  ])(
    'rejects %s with 404 no-store noindex without calling handle',
    async (url) => {
      const res = await worker.fetch(new Request(url), mockEnv, mockCtx);
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(handleMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'https://www.waitgrade.org/agencies?tab=rail',
      'https://waitgrade.org/agencies?tab=rail',
    ],
    ['https://www.waitgrade.org./', 'https://waitgrade.org/'],
  ])('redirects %s with 301 to %s', async (url, expectedLocation) => {
    const res = await worker.fetch(new Request(url), mockEnv, mockCtx);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(expectedLocation);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it('delegates waitgrade.org requests to Astro SSR handler', async () => {
    const req = new Request('https://waitgrade.org/api/v1/health');
    const res = await worker.fetch(req, mockEnv, mockCtx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ssr-ok');
    expect(handleMock).toHaveBeenCalledOnce();
    expect(handleMock).toHaveBeenCalledWith(req, mockEnv, mockCtx);
  });
});
