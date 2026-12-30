// One lint setup for the whole repo. TypeScript and plain scripts only:
// .astro files are checked by `astro check` and formatted by Prettier.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cdk.out/**',
      '**/.astro/**',
      '**/.lighthouseci/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // The tests read synthesized CloudFormation templates, which are untyped JSON.
    files: ['infra/test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // Files the browser runs: the notifications button and its service worker.
    files: ['apps/web/public/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.serviceworker } },
  },
  {
    // The bar. embed.js is put together with these names by apps/web/src/bar/script.ts.
    files: ['apps/web/src/bar/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...Object.fromEntries(
          ['CSS_TEXT', 'HTML_TEXT', 'PLACES', 'PROJECTS'].map((name) => [name, 'readonly']),
        ),
      },
    },
  },
  {
    files: ['apps/web/src/bar/embed.js'],
    languageOptions: { globals: { wire: 'readonly' } },
  },
);
