import {configDefaults, defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      'bazel-*/**',
      'target/**',
      'dist/**',
      'dist-visual/**',
      'tests/visual/**',
    ],
  },
});
