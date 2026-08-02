import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    coverage: {
      enabled: false,
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
      // Baseline medido post Sprint 1 (2026-08): ~37 % líneas / ~36 % stmts.
      // Umbral por debajo del medido para bloquear regresiones; objetivo
      // gradual del plan C6: 40 → 55 → 70 al trocear cli.ts / cli-interactivo.
      thresholds: {
        lines: 34,
        branches: 26,
        functions: 38,
        statements: 34,
      },
    },
  },
});
