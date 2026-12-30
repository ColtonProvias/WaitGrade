import fs from 'node:fs';
import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import eslintPluginAstro from 'eslint-plugin-astro';
import importX from 'eslint-plugin-import-x';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const FILE_SIZE_CAPS = JSON.parse(
  fs.readFileSync(new URL('./file-size-caps.json', import.meta.url), 'utf8'),
);

function escapeEslintGlob(filePath) {
  return filePath.replace(/[[\]{}()*?!]/g, '\\$&');
}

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

const NO_AS_NEVER_RULE = {
  selector: 'TSAsExpression[typeAnnotation.type="TSNeverKeyword"]',
  message:
    'Do not cast with `as never`; use proper types instead of bypassing type checking.',
};

export default [
  {
    ignores: [
      'dist/**',
      '.cache/**',
      '.cloudflare/**',
      'playwright-report/**',
      'test-results/**',
      '.astro/**',
      'node_modules/**',
      'public/data/**',
      'src/core/generated/**',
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
        {max: 500, skipBlankLines: true, skipComments: true},
      ],
    },
  },
  // Per-file legacy caps loaded from file-size-caps.json (no growth allowed).
  // Run `npm run lint:sizes:tighten` periodically to ratchet caps downward.
  ...Object.entries(FILE_SIZE_CAPS.eslint).map(([file, max]) => ({
    files: [escapeEslintGlob(file)],
    rules: {
      'max-lines': ['error', {max, skipBlankLines: true, skipComments: true}],
    },
  })),
  {
    files: [
      'tests/**/*.{ts,tsx,mjs}',
      'e2e/**/*.{ts,tsx,mjs}',
      'testing/**/*.{ts,tsx,mjs}',
      '**/*.{test,spec}.{ts,tsx,mjs}',
    ],
    rules: {'max-lines': 'off'},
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
    files: [
      'tests/**/*.{ts,tsx}',
      'e2e/**/*.{ts,tsx}',
      'testing/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_DEFAULT_EXPORT_RULE,
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_DEFAULT_EXPORT_RULE,
        NO_AS_NEVER_RULE,
      ],
    },
  },
  {
    files: ['src/worker.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_AS_NEVER_RULE,
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['src/env.d.ts', '**/*.{test,spec}.{ts,tsx}'],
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
        NO_AS_NEVER_RULE,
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
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...GOOGLE_TS_RESTRICTED_SYNTAX,
        NO_DEFAULT_EXPORT_RULE,
        NO_AS_NEVER_RULE,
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
  // Pure domain logic: no runtime, storage, HTTP, UI, or browser globals.
  {
    files: ['src/core/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'cloudflare:workers',
              message:
                'src/core must remain runtime-agnostic (no cloudflare:workers).',
            },
          ],
          patterns: [
            {
              regex: '^node:',
              message:
                'src/core must remain runtime-agnostic (no node:* built-ins).',
            },
            {
              regex:
                '(^|/)(data|http|design-system|pages|islands|components|layouts)/',
              message:
                'src/core cannot import from data, http, design-system, pages, islands, components, or layouts.',
            },
            {
              regex: '(^|/)(worker|middleware)(\\.js)?$',
              message:
                'src/core cannot import Worker entry or server middleware.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'window',
          message: 'src/core cannot access browser global window.',
        },
        {
          name: 'document',
          message: 'src/core cannot access browser global document.',
        },
        {
          name: 'localStorage',
          message: 'src/core cannot access browser global localStorage.',
        },
        {
          name: 'sessionStorage',
          message: 'src/core cannot access browser global sessionStorage.',
        },
      ],
    },
  },
  // Design system primitives (node:zlib stays allowed for og-canvas.ts).
  {
    files: ['src/design-system/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'cloudflare:workers',
              message: 'src/design-system cannot import cloudflare:workers.',
            },
          ],
          patterns: [
            {
              regex: '(^|/)(data|http|pages|islands|components|layouts)/',
              message:
                'src/design-system cannot import from data, http, pages, islands, components, or layouts.',
            },
            {
              regex: '(^|/)(worker|middleware)(\\.js)?$',
              message:
                'src/design-system cannot import Worker entry or server middleware.',
            },
          ],
        },
      ],
    },
  },
  // Data/storage layer: cannot depend upward on HTTP, design system, or UI layers.
  {
    files: ['src/data/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '(^|/)(http|design-system|pages|islands|components|layouts)/',
              message:
                'src/data cannot import from http, design-system, pages, islands, components, or layouts.',
            },
            {
              regex: '(^|/)(worker|middleware)(\\.js)?$',
              message:
                'src/data cannot import Worker entry or server middleware.',
            },
          ],
        },
      ],
    },
  },
  // HTTP response/header helpers: no direct Cloudflare bindings or UI layers.
  {
    files: ['src/http/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'cloudflare:workers',
              message: 'src/http cannot import cloudflare:workers directly.',
            },
          ],
          patterns: [
            {
              regex: '(^|/)(pages|islands|components|layouts)/',
              message:
                'src/http cannot import from pages, islands, components, or layouts.',
            },
            {
              regex: '(^|/)(worker|middleware)(\\.js)?$',
              message:
                'src/http cannot import Worker entry or server middleware.',
            },
          ],
        },
      ],
    },
  },
  // Islands and UI components run in the browser, so they must not import Worker,
  // R2, or server modules. (.astro components render on the server and are exempt.)
  {
    files: ['src/islands/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'cloudflare:workers',
              message: 'Worker runtime module: not available to browser code.',
            },
          ],
          patterns: [
            {
              regex: '^node:',
              message: 'Node built-ins are not available to browser code.',
            },
            {
              regex: '(^|/)(data|http|pages)/',
              message:
                'src/data, src/http, and src/pages are Worker/server code (R2, storage, HTTP, routes).',
            },
            {
              regex: '(^|/)(worker|middleware)(\\.js)?$',
              message:
                'Worker entry and server middleware: not for browser code.',
            },
          ],
        },
      ],
    },
  },
  // Runtime import cycles in src and scripts (type-only imports are ignored).
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['**/*.{test,spec}.{ts,tsx}'],
    plugins: {'import-x': importX},
    // Required: these settings tell import-x how to parse the TypeScript modules
    // it follows. Without them, no-cycle silently finds no TypeScript cycles.
    settings: importX.flatConfigs.typescript.settings,
    rules: {'import-x/no-cycle': ['error', {ignoreExternal: true}]},
  },
];
