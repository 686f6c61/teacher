import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    // HU-43.f: el sandbox.adversarial.test.ts spawnea muchos subprocesos
    // (unshare + bash + prlimit). Forks + maxWorkers acotan la carga sin
    // usar `poolOptions`, retirado en Vitest 4.
    pool: 'forks',
    maxWorkers: 4,
    testTimeout: 20_000,
    coverage: {
      enabled: false,
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.ts'],
      // Excluimos los stubs todo, los tests, el barrel y los fixtures
      // para no falsear la cobertura. Los stubs entraran cuando se
      // entreguen en mini-iteraciones siguientes.
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.d.ts',
        'src/index.ts',
        'src/fixtures/**',
        'src/ingest/parsers/pdf-ocr.ts',
        // 'src/ingest/parsers/ipynb.ts': implementado en HU-31, entra en cobertura.
        // 'src/ingest/parsers/pptx/': implementado en HU-32, entra en cobertura.
        // 'src/ingest/parsers/code.ts': implementado en HU-33, entra en cobertura.
        // 'src/ingest/parsers/url.ts': implementado en HU-34, entra en cobertura.
        // 'src/ingest/parsers/video-transcript.ts': implementado en HU-34, entra.
        // categorize/ y validate/ están implementados en la mini-iteración
        // HU-39/HU-40; entran en la cobertura.
        // 'src/calendar/**': implementado en HU-41/HU-42, entra en cobertura.
        // 'src/skin-in-the-game/**': implementado en HU-43, entra en cobertura.
        // 'src/web/**': implementado en HU-34, entra en cobertura.
        // 'src/store/manifests.ts': implementado en HU-38/HU-44, entra en cobertura.
        // 'src/store/topics.ts': implementado en HU-41, entra en cobertura.
        // 'src/store/calendar.ts': implementado en HU-41, entra en cobertura.
        // 'src/store/verifications.ts': implementado en HU-43, entra en cobertura.
        'src/store/taxonomies.ts',
      ],
      thresholds: {
        lines: 80,
        branches: 70,
        functions: 80,
        statements: 80,
      },
    },
  },
});
