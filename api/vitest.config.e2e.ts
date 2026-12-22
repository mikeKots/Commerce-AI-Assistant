import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Migrates the test DB, refuses any other DB, switches real AI providers off.
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false, // e2e files share one DB: run them one by one
  },
});
