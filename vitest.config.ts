import {configDefaults, defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    // Builds the untracked WASM binary when it is missing or outdated (#436).
    globalSetup: ['testing/ensure-wasm-global-setup.ts'],
    exclude: [
      ...configDefaults.exclude,
      'bazel-*/**',
      'target/**',
      'dist/**',
      '.cloudflare/**',
      'tests/visual/**',
      'e2e/**',
      '**/*.spec.ts',
      '**/*.spec.tsx',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.spec.{ts,tsx}',
        'src/core/generated/**',
        'src/core/wasm/**',
        'src/env.d.ts',
      ],
    },
  },
});
