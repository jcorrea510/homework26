// ESLint (flat config): `npm run lint`. no-undef is the main safety net for the split app:
// every name a module uses must be declared in it or imported.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['assets/', 'node_modules/', '.vercel/'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
    },
  },
  // The app, bundled for the browser.
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser } },
  },
  // The service worker is a classic script.
  {
    files: ['sw.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.serviceworker } },
  },
  // Vercel functions, build scripts and tests run on Node.
  {
    files: ['api/**/*.js', 'scripts/**/*.mjs', 'tests/**/*.{js,mjs}', '*.config.{js,cjs}'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.node } },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
];
