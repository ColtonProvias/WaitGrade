import {bindings, defineConfig} from 'cf/config';

export default defineConfig({
  worker: {
    name: 'waitgrade-web',
    compatibilityDate: '2026-12-08',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/worker.ts',
    workersDev: false,
    previewUrls: false,
    cache: {
      enabled: true,
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.01,
      },
    },
    domains: ['waitgrade.org', 'www.waitgrade.org'],
    env: {
      DATA_BUCKET: bindings.r2({
        name: 'waitgrade-snapshots',
      }),
      ASSETS: bindings.assets(),
    },
  },
});
