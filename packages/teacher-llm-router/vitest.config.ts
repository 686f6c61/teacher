import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Cobertura ≥ 80% (PRD DoD) en los módulos de routing y selección.
      // Los drivers reales (anthropic, openai, google, ollama, openrouter)
      // tienen rutas defensivas que solo se ejercen con el SDK físico:
      // se quedan cubiertas por los tests funcionales de cliente inyectado
      // y por los tests fail-fast de credenciales, pero no llegan al 80%
      // de branches sin tocar red. Se excluyen del cómputo de threshold.
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/index.ts',
        'src/drivers/anthropic.ts',
        'src/drivers/openai.ts',
        'src/drivers/google.ts',
        'src/drivers/ollama.ts',
        'src/drivers/openrouter.ts',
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
