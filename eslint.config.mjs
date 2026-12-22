import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import eslintPluginAstro from 'eslint-plugin-astro';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const GOOGLE_TS_RESTRICTED_SYNTAX = [
  {
    selector: 'NewExpression[callee.name="Array"]',
    message:
      'Do not use the Array() constructor; use [] or Array.from() instead.',
  },
  {
    selector: 'CallExpression[callee.name="Array"]',
    message:
      'Do not use the Array() constructor; use [] or Array.from() instead.',
  },
  {
    selector:
      'FunctionExpression:not(MethodDefinition > FunctionExpression):not([generator=true])',
    message:
      'Do not use function expressions; use function declarations or arrow functions.',
  },
  {
    selector:
      'Program > VariableDeclaration > VariableDeclarator[init.type="ArrowFunctionExpression"]:not([id.typeAnnotation])',
    message:
      'Prefer function declarations for named top-level functions unless explicitly typed.',
  },
  {
    selector: 'ExportNamedDeclaration > VariableDeclaration[kind="let"]',
    message: 'Mutable exports (export let) are disallowed; export a getter.',
  },
];

const NO_DEFAULT_EXPORT_RULE = {
  selector: 'ExportDefaultDeclaration',
  message: 'Do not use default exports; use named exports instead.',
};

export default [
  {
    ignores: [
      'dist/**',
      'dist-visual/**',
      'playwright-report/**',
      'test-results/**',
      '.astro/**',
      'node_modules/**',
      'worker-configuration.d.ts',
      'public/data/**',
      'src/core/wasm/**',
      'tests/fixtures/**',
      'target/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...eslintPluginAstro.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs,astro}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.es2022,
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      'no-var': 'error',
      'prefer-const': 'error',
      'one-var': ['error', 'never'],
      eqeqeq: ['error', 'always'],
      curly: ['error', 'all'],
      'no-object-constructor': 'error',
      'no-new-wrappers': 'error',
      'no-throw-literal': 'error',
      'guard-for-in': 'error',
      'default-case': 'error',
      'no-empty': 'error',
      'no-debugger': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-with': 'error',
      'no-caller': 'error',
      'no-extend-native': 'error',
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'prefer-arrow-callback': 'error',
      'no-duplicate-imports': 'error',
      'object-shorthand': ['error', 'always'],
      '@typescript-eslint/no-inferrable-types': 'error',
      '@typescript-eslint/array-type': ['error', {default: 'array-simple'}],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {prefer: 'type-imports', fixStyle: 'inline-type-imports'},
      ],
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        {assertionStyle: 'as'},
      ],
      '@typescript-eslint/explicit-member-accessibility': [
        'error',
        {accessibility: 'no-public'},
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-namespace': 'error',
      '@typescript-eslint/no-empty-object-type': 'error',
      '@typescript-eslint/no-wrapper-object-types': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {argsIgnorePattern: '^_', varsIgnorePattern: '^_'},
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
        },
      ],
      '@typescript-eslint/triple-slash-reference': 'error',
      'no-restricted-syntax': ['error', ...GOOGLE_TS_RESTRICTED_SYNTAX],
      'max-lines': [
        'error',
        {max: 350, skipBlankLines: true, skipComments: true},
      ],
    },
  },
  // Shrinking allowlist for existing files exceeding 350 non-blank,
  // non-comment lines. Do not add new files; remove entries as files are
  // split into smaller modules.
  {
    files: [
      'scripts/build-geo-gazetteer.ts',
      'scripts/changelog-diff.ts',
      'scripts/publish-r2.ts',
      'scripts/refresh-feeds.ts',
      'src/core/export.ts',
      'src/core/grade-explain.ts',
      'src/core/headway.ts',
      'src/core/scorecard.ts',
      'src/core/search.ts',
      'src/core/types.ts',
      'src/core/watchlist.ts',
      'src/core/what-if.ts',
      'src/data/edge-storage.ts',
      'src/data/edge.ts',
      'src/design-system/badge.ts',
      'src/design-system/og-font-data.ts',
      'src/design-system/og-png.ts',
      'src/islands/AgenciesDirectory.tsx',
      'src/islands/AgencyReportView.tsx',
      'src/islands/BadgePlayground.tsx',
      'src/islands/ChangesFeed.tsx',
      'src/islands/client-index.ts',
      'src/islands/ExploreDirectory.tsx',
      'src/islands/GradeExplainerSection.tsx',
      'src/islands/LineStripMap.tsx',
      'src/islands/NearExplorer.tsx',
      'src/islands/ShareEmbedDrawer.tsx',
      'src/islands/StationBoard.tsx',
      'src/islands/TripLookup.tsx',
      'src/islands/TripTierView.tsx',
      'src/pages/about.astro',
      'src/pages/agencies.astro',
      'src/pages/spec.astro',
      'src/pages/station/\\[stationSlug\\].astro',
      'tests/changelog-diff.test.ts',
      'tests/client-index.test.ts',
      'tests/config.cue.test.ts',
      'tests/core.parity.test.ts',
      'tests/edge-routes.test.ts',
      'tests/export.test.ts',
      'tests/grade-explain.test.ts',
      'tests/incremental-sync.test.ts',
      'tests/schedule-shard.test.ts',
      'tests/scorecard.test.ts',
      'tests/shared-helpers.test.ts',
      'tests/visual/fixtures.ts',
      'tests/visual/harness/main.tsx',
      'tests/watchlist.test.ts',
      'tests/what-if.test.ts',
    ],
    rules: {
      'max-lines': 'off',
    },
  },
  {
    files: ['src/env.d.ts'],
    rules: {
      '@typescript-eslint/triple-slash-reference': 'off',
    },
  },
  {
    files: ['scripts/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', 'tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_DEFAULT_EXPORT_RULE,
      ],
    },
  },
  {
    files: ['src/worker.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...GOOGLE_TS_RESTRICTED_SYNTAX],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['src/env.d.ts'],
    plugins: {jsdoc},
    rules: {
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: true,
          require: {
            FunctionDeclaration: true,
            ClassDeclaration: true,
          },
          contexts: [
            'ExportNamedDeclaration > TSInterfaceDeclaration',
            'ExportNamedDeclaration > TSTypeAliasDeclaration',
            'ExportNamedDeclaration > VariableDeclaration',
          ],
        },
      ],
      'jsdoc/no-types': 'error',
      'jsdoc/require-description': ['error', {contexts: ['any']}],
      'jsdoc/check-tag-names': ['error', {definedTags: ['fileoverview']}],
      'jsdoc/check-alignment': 'error',
      'jsdoc/multiline-blocks': 'error',
    },
  },
  {
    files: ['**/*.astro'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        {
          selector: 'AstroAttribute[key.name="style"]',
          message:
            'Separation of Concerns: move inline style attributes to CSS classes.',
        },
        {
          selector: 'JSXAttribute[name.name="style"]',
          message:
            'Separation of Concerns: move inline style attributes to CSS classes.',
        },
      ],
    },
  },
  {
    files: ['src/islands/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_DEFAULT_EXPORT_RULE,
        {
          selector: 'JSXAttribute[name.name="style"] > Literal',
          message:
            'Separation of Concerns: do not use inline style strings in TSX; use CSS classes.',
        },
        {
          selector:
            'JSXAttribute[name.name="style"] > JSXExpressionContainer > TemplateLiteral',
          message:
            'Separation of Concerns: do not use inline style template strings in TSX; use CSS classes.',
        },
        {
          selector:
            'JSXAttribute[name.name="style"] > JSXExpressionContainer > Identifier',
          message:
            'Separation of Concerns: do not pass variable style objects in TSX; use CSS classes.',
        },
        {
          selector:
            'JSXAttribute[name.name="style"] ObjectExpression > Property[key.type="Identifier"]',
          message:
            'Separation of Concerns: only CSS custom properties (--*) are allowed in TSX style objects.',
        },
        {
          selector:
            'JSXAttribute[name.name="style"] ObjectExpression > Property[key.type="Literal"]:not([key.value=/^--/])',
          message:
            'Separation of Concerns: only CSS custom properties (--*) are allowed in TSX style objects.',
        },
      ],
    },
  },
  eslintConfigPrettier,
  {
    files: ['**/*.{ts,tsx,mjs,astro}'],
    rules: {
      curly: ['error', 'all'],
    },
  },
];
