import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

export const prerender = false;

export const GET: APIRoute = async () => {
  const hasBucket = typeof env.DATA_BUCKET !== "undefined";
  return new Response(
    JSON.stringify({
      ok: true,
      specVersion: "0.1",
      r2Bound: hasBucket,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "X-WaitGrade-Spec": "0.1",
        "Cache-Control": "no-store",
      },
    },
  );
};
