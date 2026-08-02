/**
 * Test SLOW del backend Transformers.js (H-011).
 *
 * A diferencia de `transformers-local.test.ts` (mock determinista), este
 * test carga el modelo real `Xenova/paraphrase-multilingual-MiniLM-L12-v2`
 * desde Hugging Face Hub y genera un embedding sin mock. Verifica:
 *
 *   - El backend produce vectores con `dim = 384`.
 *   - La norma del vector es > 0 (sanidad: no devuelve ceros).
 *   - El modelo se carga correctamente para texto en castellano.
 *
 * Coste temporal:
 *   - Primera ejecución (sin caché): ~15-60s (descarga del modelo ~120 MB).
 *   - Ejecuciones posteriores (con caché): ~1-3s.
 *   Transformers.js v4 cachea los modelos por defecto en
 *   `node_modules/@huggingface/transformers/.cache/`, por lo que la
 *   segunda ejecución en el mismo `pnpm install` ya es rápida.
 *
 * Política:
 *   - SKIPPED por defecto en `pnpm -r test`. Solo se ejecuta cuando se
 *     define `RUN_SLOW=1` en el entorno.
 *   - Ejecutable manualmente con:
 *     `RUN_SLOW=1 pnpm --filter @uni-686f6c61/teacher-embeddings-router test`
 *
 */

import { describe, expect, it } from 'vitest';
import { crearBackendTransformersLocal } from './transformers-local.js';

const ejecutarSlow = process.env['RUN_SLOW'] === '1';

describe.skipIf(!ejecutarSlow)('crearBackendTransformersLocal — SLOW (H-011)', () => {
  it('carga el modelo real paraphrase-multilingual-MiniLM-L12-v2 y genera embedding válido', async () => {
    const backend = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    });

    const resultado = await backend.embeddear({
      textos: ['El profesor explica el teorema de Pitágoras a sus alumnos.'],
      familia: 'text',
    });

    expect(resultado.vectores).toHaveLength(1);
    const vector = resultado.vectores[0];
    expect(vector).toBeDefined();
    if (vector === undefined) return;

    expect(vector.length).toBe(384);
    expect(resultado.dim).toBe(384);
    expect(resultado.modelo).toBe('Xenova/paraphrase-multilingual-MiniLM-L12-v2');

    // Norma L2 > 0: el modelo debe producir algo no trivial.
    let suma = 0;
    for (const componente of vector) {
      suma += componente * componente;
    }
    const norma = Math.sqrt(suma);
    expect(norma).toBeGreaterThan(0);
  }, 120_000); // Timeout 120s para cubrir descarga del modelo en la primera ejecución.
});
