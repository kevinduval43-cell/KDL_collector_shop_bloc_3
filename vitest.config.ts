import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'web/test/**/*.test.tsx'],
    maxWorkers: 2,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['packages/shared/src/**/*.ts', 'services/*/src/**/*.ts'],
      // main.ts : trois lignes de démarrage, exécutées par les tests d'images.
      exclude: ['**/main.ts', '**/index.ts'],
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 80 },
    },
  },
});
