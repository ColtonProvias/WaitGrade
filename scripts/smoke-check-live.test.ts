/**
 * @fileoverview Tests the `/api/v1/health` diagnostic that runSmokeChecks logs when
 * `full` mode fails (#369).
 */

import {describe, expect, it, vi} from 'vitest';
import {runSmokeChecks, type SmokeCheckOptions} from './smoke-check-live.js';

const FULL: SmokeCheckOptions = {
  mode: 'full',
  materialChanges: false,
  primaryBaseUrl: 'https://staging.example',
  agenciesJsonPath: 'agencies.json',
  primaryRetries: 1,
  primaryDelayMs: 0,
};

describe('runSmokeChecks health diagnostic', () => {
  it('logs the health status when full mode fails', async () => {
    const error = vi.fn();

    await runSmokeChecks(FULL, {
      fetchImpl: () => Promise.resolve(new Response('down', {status: 503})),
      sleep: () => Promise.resolve(),
      log: () => {},
      error,
    });

    expect(error).toHaveBeenCalledWith(
      'Diagnostic https://staging.example/api/v1/health: HTTP 503',
    );
  });

  it('logs the error when the health request fails', async () => {
    const error = vi.fn();

    await runSmokeChecks(FULL, {
      fetchImpl: () => Promise.reject(new Error('connect ECONNREFUSED')),
      sleep: () => Promise.resolve(),
      log: () => {},
      error,
    });

    expect(error).toHaveBeenCalledWith(
      'Diagnostic https://staging.example/api/v1/health failed: connect ECONNREFUSED',
    );
  });
});
