/**
 * Live smoke-check assertions verifying private R2-only compiled artifacts
 * return HTTP 404 publicly without following redirects.
 */

/** Private R2-only artifacts that must return HTTP 404 publicly. */
export const PRIVATE_NOT_FOUND_PATHS = [
  '/data/v1/feeds/caltrain.schedule.capnp.bin',
  '/data/v1/transfers/bay-area.capnp.bin',
  '/data/v1/transfers/cross-region.capnp.bin',
  '/data/v1/registry.capnp.bin',
  '/data/v1/index.json',
] as const;

/** Fetches `url` without following redirects and asserts HTTP 404. */
export async function checkPrivateAssetNotFound(
  url: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl(url, {redirect: 'manual'});
  await res.body?.cancel();
  if (res.status !== 404) {
    throw new Error(
      `Expected 404 for private artifact ${url} (got ${res.status})`,
    );
  }
}
