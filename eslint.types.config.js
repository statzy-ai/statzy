import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';

/*
 * The two rules that need types, in a run of their own (pnpm run lint:types): a promise nobody waits for, and a
 * function that returns one given where its failure is dropped. Such a failure reaches nobody: on the server it is a
 * line in the log, in the web app nothing happens and nothing says why. `void` before a call says that its
 * failure is dealt with inside it.
 *
 * It takes about half a minute, for it builds the program of every tsconfig.json with TypeScript 6: importing
 * eslint.config.js is what gives typescript-eslint that TypeScript, and says until when.
 */
await import('./eslint.config.js');
const { default: tseslint } = await import('typescript-eslint');

export default defineConfig(
  { ignores: ['dist/', 'coverage/', 'node_modules/', 'plugins/', 'deploy/', 'docs/', 'data/', 'gallery/'] },
  // The other rules' disable comments are for eslint.config.js: here they silence nothing.
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    files: ['src/**/*.ts', 'web/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}', 'e2e/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: { parser: tseslint.parser, parserOptions: { project: ['tsconfig.json', 'web/tsconfig.json', 'web/core/tsconfig.json', 'e2e/tsconfig.json'], tsconfigRootDir: import.meta.dirname } },
    // The hooks' plugin is only named, for the comments that silence its rules to find them.
    plugins: { '@typescript-eslint': tseslint.plugin, 'react-hooks': reactHooks },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    // The servers the tests stand in for take async handlers: Vitest fails the run on a rejection nobody handles.
    files: ['test/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }] },
  },
);
