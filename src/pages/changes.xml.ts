import type {APIRoute} from 'astro';
import {renderChangelogAtomXml} from '../core/changelog-atom.js';
import {SITE_ORIGIN} from '../core/constants.js';
import {
  loadEdgeAgencies,
  loadEdgeChangelog,
  logEdgeEvent,
} from '../data/edge.js';
import {cachedEdgeResponse, corsPreflightResponse} from '../http/edge-http.js';

/** Marks the Atom 1.0 changelog feed endpoint as dynamic Worker SSR. */
export const prerender = false;

/** Handles CORS preflight requests for `/changes.xml`. */
export const OPTIONS: APIRoute = () => corsPreflightResponse();

/**
 * Serves the rolling 7-day WaitGrade Atom 1.0 XML feed dynamically from R2 (`v1/changelog.json`)
 * with edge caching, CORS, spec version, and ETag 304 negotiation headers.
 */
export const GET: APIRoute = async ({request}) => {
  const [changelog, agencies] = await Promise.all([
    loadEdgeChangelog(request),
    loadEdgeAgencies(request),
  ]);
  if (!changelog) {
    return cachedEdgeResponse(
      request,
      'Changelog unavailable',
      'text/plain; charset=utf-8',
      503,
    );
  }

  const feedEntityIdById = new Map<string, string>();
  for (const f of agencies?.feeds ?? []) {
    if (f.entityId) {
      feedEntityIdById.set(f.id, f.entityId);
    }
  }
  const xml = renderChangelogAtomXml(changelog, SITE_ORIGIN, feedEntityIdById);
  logEdgeEvent('changes_xml', {
    days: changelog.days.length,
    bytes: new TextEncoder().encode(xml).byteLength,
  });

  return cachedEdgeResponse(
    request,
    xml,
    'application/atom+xml; charset=utf-8',
    200,
  );
};
