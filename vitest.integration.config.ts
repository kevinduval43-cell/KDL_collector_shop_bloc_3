import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    globalSetup: 'tests/integration/global-setup.ts',
    // Les fichiers partagent un broker : un seul à la fois.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
