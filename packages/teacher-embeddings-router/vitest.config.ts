import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Cobertura ≥ 80% (PRD DoD) en routing y selección de backend.
      // Los backends reales (voyage, snowflake-ollama, bge-m3-ollama,
      // transformers-local) tienen rutas defensivas que solo se
      // ejercen con red o con la librería externa instalada en
      // runtime; sus tests funcionales cubren el contrato, pero las
      // ramas de fallo de cliente real se quedan sin cubrir. Se
      // excluyen del cómputo de threshold como en teacher-llm-router.
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/index.ts',
        'src/backends/voyage.ts',
        'src/backends/snowflake-ollama.ts',
        'src/backends/bge-m3-ollama.ts',
        'src/backends/transformers-local.ts',
      ],
      thresholds: {
        branches: 80,
        functions: 80,
        lines: 80,
        statements: 80,
      },
    },
  },
});
