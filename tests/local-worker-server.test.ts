import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import {REPO_ROOT} from '../scripts/lib/cli-utils.js';
import {
  startLocalWorkerServer,
  waitForServerShutdownSignal,
} from '../scripts/local-worker-server.js';

describe('local-worker-server dataDir validation', () => {
  it('fails fast when explicit dataDir does not exist', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-lws-missing-'));
    const missingDir = join(tempRoot, 'does-not-exist');
    try {
      await expect(
        startLocalWorkerServer({
          workerDir: tempRoot,
          dataDir: missingDir,
        }),
      ).rejects.toThrow(`Snapshot dataDir does not exist: ${missingDir}`);
    } finally {
      rmSync(tempRoot, {recursive: true, force: true});
    }
  });

  it('fails fast when explicit dataDir points to a regular file', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-lws-file-'));
    const filePath = join(tempRoot, 'snapshot.json');
    writeFileSync(filePath, '{}', 'utf-8');
    try {
      await expect(
        startLocalWorkerServer({
          workerDir: tempRoot,
          dataDir: filePath,
        }),
      ).rejects.toThrow(`Snapshot dataDir is not a directory: ${filePath}`);
    } finally {
      rmSync(tempRoot, {recursive: true, force: true});
    }
  });

  it('fails fast when explicit dataDir is blank', async () => {
    await expect(startLocalWorkerServer({dataDir: '   '})).rejects.toThrow(
      'Explicit dataDir must be a non-empty directory path.',
    );
  });

  it('skips dataDir validation when dataDir is omitted', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-lws-nodata-'));
    try {
      await expect(
        startLocalWorkerServer({workerDir: tempRoot}),
      ).rejects.toThrow(/Missing Build Output worker config/);
    } finally {
      rmSync(tempRoot, {recursive: true, force: true});
    }
  });

  it(
    'exits non-zero via CLI when --data-dir is missing or empty',
    {timeout: 30_000},
    () => {
      const tempRoot = mkdtempSync(join(tmpdir(), 'waitgrade-lws-cli-'));
      const missingDir = join(tempRoot, 'missing-v1');
      try {
        const missingResult = spawnSync(
          'npx',
          ['tsx', 'scripts/local-worker-server.ts', '--data-dir', missingDir],
          {cwd: REPO_ROOT, encoding: 'utf-8'},
        );
        expect(missingResult.status).toBe(1);
        expect(missingResult.stderr).toContain(
          `Snapshot dataDir does not exist: ${missingDir}`,
        );

        const emptyFlagResult = spawnSync(
          'npx',
          ['tsx', 'scripts/local-worker-server.ts', '--data-dir'],
          {cwd: REPO_ROOT, encoding: 'utf-8'},
        );
        expect(emptyFlagResult.status).toBe(1);
        expect(emptyFlagResult.stderr).toContain(
          'Explicit dataDir must be a non-empty directory path.',
        );
      } finally {
        rmSync(tempRoot, {recursive: true, force: true});
      }
    },
  );
});

describe('local-worker-server shutdown disposal', () => {
  it('disposes once across duplicate signals and cleans up listeners', async () => {
    const signalTarget = new EventEmitter();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const prevExitCode = process.exitCode;
    process.exitCode = undefined;

    let releaseDispose: (() => void) | undefined;
    const dispose = vi.fn(
      () =>
        new Promise<void>((resolveDispose) => {
          releaseDispose = resolveDispose;
        }),
    );

    try {
      const waitPromise = waitForServerShutdownSignal(
        {dispose},
        'test-worker',
        signalTarget,
      );

      signalTarget.emit('SIGINT');
      signalTarget.emit('SIGTERM');
      signalTarget.emit('SIGINT');

      expect(dispose).toHaveBeenCalledTimes(1);
      expect(signalTarget.listenerCount('SIGINT')).toBe(0);
      expect(signalTarget.listenerCount('SIGTERM')).toBe(0);

      releaseDispose?.();
      await waitPromise;

      expect(errSpy).not.toHaveBeenCalled();
      expect(process.exitCode).toBeUndefined();
    } finally {
      process.exitCode = prevExitCode;
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('logs disposal errors, sets non-zero exitCode, and avoids unhandled rejections', async () => {
    const signalTarget = new EventEmitter();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    const prevExitCode = process.exitCode;
    process.exitCode = undefined;

    const disposalError = new Error('workerd disposal failed');
    const dispose = vi.fn(async () => {
      throw disposalError;
    });

    try {
      const waitPromise = waitForServerShutdownSignal(
        {dispose},
        'test-worker',
        signalTarget,
      );

      signalTarget.emit('SIGTERM');
      await waitPromise;
      await new Promise((resolveTick) => setImmediate(resolveTick));

      expect(dispose).toHaveBeenCalledTimes(1);
      expect(errSpy).toHaveBeenCalledWith(
        '[test-worker] Error while disposing local worker server:',
        disposalError,
      );
      expect(process.exitCode).toBe(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.exitCode = prevExitCode;
      process.off('unhandledRejection', onUnhandled);
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

describe('local-worker-tcp-forwarder', () => {
  it('forwards HTTP requests preserving Host header and closes cleanly', async () => {
    const {createServer} = await import('node:http');
    const {startTcpForwarder} =
      await import('../scripts/local-worker-tcp-forwarder.js');
    const upstream = createServer((req, res) => {
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({host: req.headers.host, url: req.url}));
    });
    await new Promise<void>((resolveListen) => {
      upstream.listen(0, '127.0.0.1', resolveListen);
    });
    const addr = upstream.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('unexpected server address');
    }
    const forwarder = await startTcpForwarder(
      '127.0.0.1',
      0,
      new URL(`http://127.0.0.1:${addr.port}/`),
    );
    try {
      const resp = await fetch(`${forwarder.url.origin}/api/v1/health`);
      expect(resp.status).toBe(200);
      const body = (await resp.json()) as {host: string; url: string};
      expect(body.host).toBe(forwarder.url.host);
      expect(body.url).toBe('/api/v1/health');
    } finally {
      await forwarder.close();
      await new Promise<void>((resolveClose) => {
        upstream.close(() => resolveClose());
      });
    }
  });
});
