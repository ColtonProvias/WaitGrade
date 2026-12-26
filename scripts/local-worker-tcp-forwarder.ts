import {
  createConnection,
  createServer,
  type Server,
  type Socket,
} from 'node:net';

/** Running raw TCP pass-through handle bound after local R2 seeding completes. */
export interface TcpForwarderHandle {
  url: URL;
  close: () => Promise<void>;
}

/**
 * Listens on `(listenHost, listenPort)` and forwards raw TCP streams to `targetUrl`,
 * preserving HTTP/1.1 keep-alive and original `Host` headers while guaranteeing
 * immediate teardown of open sockets on `close()`.
 */
export async function startTcpForwarder(
  listenHost: string,
  listenPort: number,
  targetUrl: URL,
): Promise<TcpForwarderHandle> {
  const targetPort = Number(targetUrl.port) || 80;
  const targetHost = targetUrl.hostname;
  const sockets = new Set<Socket>();
  const server: Server = createServer((client) => {
    const upstream = createConnection({host: targetHost, port: targetPort});
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    sockets.add(client);
    sockets.add(upstream);
    const cleanup = (): void => {
      sockets.delete(client);
      sockets.delete(upstream);
    };
    client.on('close', cleanup);
    upstream.on('close', cleanup);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream);
    upstream.pipe(client);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(listenPort, listenHost, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const boundPort =
    typeof addr === 'object' && addr !== null ? addr.port : listenPort;
  const hostForUrl = listenHost.includes(':') ? `[${listenHost}]` : listenHost;
  return {
    url: new URL(`http://${hostForUrl}:${boundPort}/`),
    close: () =>
      new Promise<void>((resolveClose) => {
        for (const s of sockets) {
          s.destroy();
        }
        server.close(() => resolveClose());
      }),
  };
}
