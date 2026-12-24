import Module, { createRequire } from 'node:module';
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

/*
 * typescript-eslint reads TypeScript with TypeScript's own parser, through its
 * JavaScript API. TypeScript 7, which builds and checks this project, is the
 * native compiler, whose API is another one, so typescript-eslint gets
 * TypeScript 6 (the devDependency typescript-6): every require('typescript')
 * made while ESLint runs resolves to it. Here only parsing uses it, for the
 * rules below need no type information; eslint.types.config.js has the two that
 * do.
 *
 * This goes, with typescript-6, at the first release of typescript-eslint whose
 * peer dependency on typescript takes version 7 (8.77.0 asks for less than
 * 6.1.0). Until then reading types from TypeScript 7.1 is an experimental option
 * of it: https://github.com/typescript-eslint/typescript-eslint/issues/10940
 */
const require = createRequire(import.meta.url);
const typescript6 = require.resolve('typescript-6');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request === 'typescript' ? typescript6 : request, ...rest);
};
const { default: tseslint } = await import('typescript-eslint');

export default defineConfig(
  // plugins/core/index.js is built from web/core (pnpm run build:core): its sources are linted there.
  { ignores: ['dist/', 'coverage/', 'node_modules/', 'plugins/core/index.js', 'deploy/', 'docs/', 'data/'] },
  // A disable comment that no longer silences anything is an error: it goes, or the code it excused is back.
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      // Arguments and variables named with a leading underscore are unused on purpose; so are caught errors.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // Names, file names and SQL are checked for control characters on purpose, with ranges such as [\u0000-\u001f].
      'no-control-regex': 'off',
      // A byte order mark written as it is, in a pattern that strips it or a file that starts with it, is meant.
      'no-irregular-whitespace': ['error', { skipStrings: true, skipRegExps: true, skipTemplates: true }],
    },
  },
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'e2e/**/*.ts', 'scripts/**/*.{ts,mjs}', '*.config.{js,ts}', 'brand/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // The plugins' server code runs in the server, with its rights: it is linted as the server is.
    files: ['plugins/*/server/**/*.js'],
    languageOptions: { globals: globals.node, sourceType: 'module' },
  },
  {
    // The plugins' components and the gallery's run in the frame, a browser page.
    files: ['plugins/*/*.js', 'gallery/src/**/*.js'],
    languageOptions: { globals: globals.browser, sourceType: 'module' },
  },
  {
    // The web app, and its tests, which run in a browser-like document.
    files: ['web/**/*.{ts,tsx}', 'test/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  /*
   * Where code may import from. The web app and the frame run in browsers:
   * of the server they take only src/shared, so no server code (and nothing
   * that handles secrets) ends up in a bundle. src/shared runs on both sides
   * and imports only itself. The server never imports the web app, tests or
   * plugins.
   */
  {
    files: ['web/src/**/*.{ts,tsx}'],
    // No comment turns a rule off here. An effect that must not run again for something it reads takes that from a
    // useEffectEvent, which says so in the code and always sees the page as it is now.
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^(\\.\\./)+src/(?!shared/)', message: 'The web app imports server code only from src/shared.' },
            { regex: '^(\\.\\./)+frame/', message: 'The web app and the frame are built apart: share code through src/shared.' },
            { regex: '^node:', message: 'The web app runs in browsers: no Node modules.' },
          ],
        },
      ],
    },
  },
  {
    files: ['web/frame/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^(\\.\\./)+src/(?!shared/)', message: 'The frame imports server code only from src/shared.' },
            { regex: '^\\.\\./src/', message: 'The frame and the web app are built apart: share code through src/shared.' },
            { regex: '^node:', message: 'The frame runs in browsers: no Node modules.' },
          ],
        },
      ],
    },
  },
  {
    // The core plugin's sources: built apart into one script the frame loads like any plugin's (vite.core.config.ts).
    files: ['web/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            // Of the rest of the repository, only src/shared: not the server, not the web app (web/src), not the frame.
            { regex: '^(\\.\\./)+src/(?!shared/)', message: 'The core plugin imports only from src/shared: it is built apart, and uses only the platform it is given.' },
            { regex: '^(\\.\\./)+frame/', message: 'The core plugin is built apart from the frame: it uses only the platform it is given.' },
            { regex: '^node:', message: 'The core plugin runs in browsers: no Node modules.' },
          ],
        },
      ],
      // Written as plain JavaScript first, with ECharts options built as plain objects: any is allowed until a file is typed.
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^(\\.\\./)+(web|test|e2e|plugins)/', message: 'The server does not import the web app, tests or plugins.' },
            { regex: '^@anthropic-ai/', message: "A model provider's SDK is known only by its adapter (src/ai/providers): the rest uses src/ai/types.ts." },
          ],
        },
      ],
    },
  },
  {
    // The adapter of Claude's API: the only files that know its SDK.
    files: ['src/ai/providers/{anthropic,claude-request,optional}.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '^(\\.\\./)+(web|test|e2e|plugins)/', message: 'The server does not import the web app, tests or plugins.' }] },
      ],
    },
  },
  {
    // A route reads the request, calls one of the platform's functions and writes the answer: what the database
    // holds is read and written by those functions, so the command line, MCP and the API apply the same rules.
    files: ['src/http/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name=/^(query|transaction)$/][callee.object.name=/^(db|tx)$/]",
          message: 'No SQL in src/http: call a function of the platform (src/*.ts) that reads or writes it.',
        },
        {
          selector: "CallExpression[callee.property.name=/^(query|transaction)$/][callee.object.property.name='db']",
          message: 'No SQL in src/http: call a function of the platform (src/*.ts) that reads or writes it.',
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^\\.\\./', message: 'src/shared runs in browsers and on the server: it imports only from src/shared.' },
            { regex: '^node:', message: 'src/shared runs in browsers too: no Node modules.' },
            { regex: '^[^./]', message: 'src/shared imports no package: the frame and the web app would carry it.' },
          ],
        },
      ],
    },
  },
  {
    // The API's contract, one folder down: it may take what src/shared has, and nothing above it.
    files: ['src/shared/api/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^\\.\\./\\.\\./', message: 'src/shared runs in browsers and on the server: it imports only from src/shared.' },
            { regex: '^\\.\\./[^/]+/', message: 'src/shared/api takes from src/shared itself, not from its other folders.' },
            { regex: '^node:', message: 'src/shared runs in browsers too: no Node modules.' },
            { regex: '^[^./]', message: 'src/shared imports no package: the frame and the web app would carry it.' },
          ],
        },
      ],
    },
  },
);
