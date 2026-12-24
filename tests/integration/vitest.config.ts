import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.int.spec.ts'],
    setupFiles: ['src/setup.ts'],
    // One shared database: run files serially so lock and timing assertions are not perturbed.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
