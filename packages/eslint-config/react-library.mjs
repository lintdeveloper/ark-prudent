// For a package of React components that is not itself a Next app (packages/ui, packages/portal-kit):
// the node config's type-aware rules, plus the Rules of Hooks on .tsx files. Without the second
// half a hook called conditionally in a 'use client' component lints clean and fails at runtime.
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import node from './node.mjs';

export default [
  ...node,
  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser } },
    rules: { ...reactHooks.configs.recommended.rules },
  },
];
