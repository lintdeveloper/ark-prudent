import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * `server-only` throws unless the bundler resolves it under React's server condition, which is how
 * Next turns a client import of a server module into a BUILD error. Plain Node (this runner) is not
 * that bundler, so the tests point it at the package's own empty module. Only the marker changes:
 * every other import resolves as it does in the app.
 */
export default defineConfig({
  resolve: {
    alias: { 'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)) },
  },
  test: { environment: 'node', include: ['src/**/*.spec.ts'] },
});
