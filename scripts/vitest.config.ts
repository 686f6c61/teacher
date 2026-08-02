import { defineConfig } from 'vitest/config';

/**
 * Config minimo de vitest para los tests de `scripts/*.test.ts`.
 *
 * Este proyecto solo se usa para descubrir los tests del piloto fase 8
 * (`scripts/piloto-ia.test.ts`). Los tests son ligeros, no spawnean
 * subprocesos pesados ni descargan modelos: la ejecucion completa del
 * pipeline queda fuera de `pnpm test` y se invoca via
 * `pnpm exec tsx scripts/piloto-ia-unipro.ts` como smoke aparte.
 *
 * @see scripts/piloto-ia.test.ts
 * @see scripts/piloto-ia-unipro.ts
 */
export default defineConfig({
  test: {
    include: ['*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
    testTimeout: 10_000,
  },
});
