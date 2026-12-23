import tailwindcss from '@tailwindcss/vite';
import {createServer, type Connect, type Plugin} from 'vite';
import {join} from 'node:path';
import {
  renderDefaultOgPng,
  renderStationOgPng,
  renderTripOgPng,
} from '../src/design-system/og-png.js';
import {
  VISUAL_CHANGELOG,
  VISUAL_CLIENT_SITE_INDEX,
  VISUAL_GEO_INDEX,
  VISUAL_GEO_PLACES,
  VISUAL_REGION_SEARCH_FILES,
  VISUAL_SITE_INDEX,
  VISUAL_STATIONS,
  VISUAL_TRIPS,
} from '../tests/visual/fixtures.js';
import {REPO_ROOT, takeArg} from './lib/cli-utils.js';

const DEFAULT_PORT = 4173;

function visualFixturePlugin(): Plugin {
  const indexJson = JSON.stringify(VISUAL_SITE_INDEX);
  const clientIndexJson = JSON.stringify(VISUAL_CLIENT_SITE_INDEX);
  const geoIndexJson = JSON.stringify(VISUAL_GEO_INDEX);
  const changelogJson = JSON.stringify(VISUAL_CHANGELOG);
  const defaultOg = renderDefaultOgPng();
  const tripOg = renderTripOgPng(VISUAL_TRIPS['ussfo-embr__ussfo-daly']);
  const stationOg = renderStationOgPng(VISUAL_STATIONS['ussfo-mlbr']);

  return {
    name: 'waitgrade-visual-fixture-middleware',
    configureServer: (server) => {
      const handler: Connect.NextHandleFunction = (req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        if (urlPath === '/data/v1/index.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(indexJson);
          return;
        }
        if (urlPath === '/data/v1/client-index.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(clientIndexJson);
          return;
        }
        if (urlPath === '/data/v1/geo/index.json') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(geoIndexJson);
          return;
        }
        const regionMatch =
          /^\/data\/v1\/regions\/([a-z0-9-]+)\.search\.json$/.exec(urlPath);
        if (regionMatch) {
          const payload = VISUAL_REGION_SEARCH_FILES[regionMatch[1]];
          if (payload) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(payload));
            return;
          }
        }
        const placesMatch =
          /^\/data\/v1\/geo\/([a-z0-9-]+)\.places\.json$/.exec(urlPath);
        if (placesMatch) {
          const payload = VISUAL_GEO_PLACES[placesMatch[1]];
          if (payload) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(payload));
            return;
          }
        }
        if (urlPath === '/api/v1/changes') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(changelogJson);
          return;
        }
        if (urlPath === '/og-fixture/default.png') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/png');
          res.end(Buffer.from(defaultOg));
          return;
        }
        if (urlPath === '/og-fixture/trip.png') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/png');
          res.end(Buffer.from(tripOg));
          return;
        }
        if (urlPath === '/og-fixture/station.png') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/png');
          res.end(Buffer.from(stationOg));
          return;
        }
        next();
      };
      server.middlewares.use(handler);
    },
  };
}

/**
 * Starts the Vite development server serving the isolated Preact component
 * visual gallery with deterministic JSON and OpenGraph PNG fixture endpoints.
 */
export async function startVisualHarnessServer(
  port = DEFAULT_PORT,
): Promise<void> {
  const server = await createServer({
    root: join(REPO_ROOT, 'tests', 'visual', 'harness'),
    publicDir: join(REPO_ROOT, 'public'),
    plugins: [tailwindcss(), visualFixturePlugin()],
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      fs: {
        allow: [REPO_ROOT],
      },
    },
    optimizeDeps: {
      include: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    },
  });

  await server.listen();
  server.printUrls();

  let closing = false;
  const shutdown = () => {
    if (closing) {
      return;
    }
    closing = true;
    void server.close().finally(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const portArg = takeArg(process.argv.slice(2), '--port');
const parsedPort = portArg ? Number.parseInt(portArg, 10) : DEFAULT_PORT;
const targetPort =
  Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;

await startVisualHarnessServer(targetPort);
