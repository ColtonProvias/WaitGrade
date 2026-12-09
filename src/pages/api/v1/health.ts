import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';

/** Marks the health endpoint as dynamic Cloudflare Worker SSR. */
export const prerender = false;

/** Returns service health status, spec version, and R2 bucket availability. */
export const GET: APIRoute = async () => {
  const hasBucket = typeof env.DATA_BUCKET !== 'undefined';
  return new Response(
    JSON.stringify({
      ok: true,
      specVersion: '0.2',
      r2Bound: hasBucket,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'X-WaitGrade-Spec': '0.2',
        'Cache-Control': 'no-store',
      },
    },
  );
};
