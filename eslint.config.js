// ESLint "flat config": one file that lints the whole monorepo.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '.local-storage/**',
      '**/src/generated/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Backend + shared code runs in Node.js
  {
    files: ['apps/api/**/*.ts', 'packages/shared/**/*.ts', '*.js', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },

  // Frontend runs in the browser and uses React hooks
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  // Must be last: turns off style rules that would fight with Prettier
  prettier,
);
