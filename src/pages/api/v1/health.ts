import type {APIRoute} from 'astro';
import {env} from 'cloudflare:workers';
import {corsPreflightResponse} from '../../../data/edge.js';

/** Marks the health endpoint as dynamic Cloudflare Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for the health endpoint. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/** Returns service health status, spec version, and R2 bucket availability. */
export const GET: APIRoute = async () => {
  const hasBucket = typeof env.DATA_BUCKET !== 'undefined';
  return new Response(
    JSON.stringify({
      ok: true,
      specVersion: '0.3',
      r2Bound: hasBucket,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'X-WaitGrade-Spec': '0.3',
        'Cache-Control': 'no-store',
      },
    },
  );
};
