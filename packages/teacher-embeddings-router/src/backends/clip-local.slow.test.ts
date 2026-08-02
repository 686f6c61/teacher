/**
 * Test SLOW del backend CLIP local (fase 10 bloque A5).
 *
 * A diferencia de `clip-local.test.ts` (mocks deterministas), este
 * test carga el modelo real `Xenova/clip-vit-base-patch32` desde
 * Hugging Face Hub y genera embeddings sin mock. Verifica:
 *
 *   - `embedirTexto` produce vector 512-dim válido.
 *   - `embedirImagen` produce vector 512-dim válido (PNG sintético
 *     generado con el encoder de A1 para reutilizar utillaje).
 *   - La similitud coseno entre texto y su imagen relacionada es
 *     positiva (>= 0.05). Umbral muy bajo: no exigimos calidad
 *     semántica perfecta para no depender del modelo exacto; sólo
 *     que el modelo NO produzca embeddings aleatorios.
 *   - Coherencia: misma entrada → mismo vector.
 *
 * Coste temporal:
 *   - Primera ejecución sin caché: ~30-90s (descarga ~150 MB en dos
 *     bloques: text encoder + vision encoder).
 *   - Ejecuciones con caché en `node_modules/@huggingface/transformers/.cache/`:
 *     ~2-5s.
 *
 * Política:
 *   - SKIPPED por defecto en `pnpm -r test`. Solo se ejecuta cuando
 *     se define `RUN_SLOW=1`.
 *   - Ejecutable manualmente con:
 *     `RUN_SLOW=1 pnpm --filter @uni-686f6c61/teacher-embeddings-router test`
 *
 */

import { describe, expect, it } from 'vitest';
import { crearBackendClipLocal, similitudCoseno } from './clip-local.js';

const ejecutarSlow = process.env['RUN_SLOW'] === '1';

/**
 * PNG 8x8 sintético uniforme (rojo). Construido manualmente con
 * zlib + CRC32 (mismo patrón que el encoder de A1, pero compacto e
 * inline para mantener el test autónomo).
 */
function pngRojo8x8(): Uint8Array {
  // Datos RGB 8x8 todos rojo (255, 0, 0). Cada fila se prefija con
  // un byte de filtro 0 (None).
  const filas: number[] = [];
  for (let y = 0; y < 8; y++) {
    filas.push(0); // filtro
    for (let x = 0; x < 8; x++) {
      filas.push(255, 0, 0);
    }
  }
  // Usamos zlib en runtime: el constructor del test puede importar
  // Node modules sin problema (vitest corre en Node).
  const { deflateSync } = require('node:zlib') as typeof import('node:zlib');
  const idatStream = deflateSync(Buffer.from(filas));

  function crc32(datos: Uint8Array): number {
    const tabla = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      tabla[n] = c >>> 0;
    }
    let c = 0xffffffff;
    for (let i = 0; i < datos.length; i++) {
      c = (tabla[(c ^ (datos[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(tipo: string, datos: Uint8Array): Buffer {
    const buf = Buffer.alloc(8 + datos.length + 4);
    buf.writeUInt32BE(datos.length, 0);
    buf.write(tipo, 4, 'latin1');
    Buffer.from(datos).copy(buf, 8);
    const cuerpo = Buffer.concat([buf.subarray(4, 8 + datos.length)]);
    buf.writeUInt32BE(crc32(new Uint8Array(cuerpo)), 8 + datos.length);
    return buf;
  }
  const firma = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0); // width
  ihdr.writeUInt32BE(8, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const png = Buffer.concat([
    firma,
    chunk('IHDR', new Uint8Array(ihdr)),
    chunk('IDAT', new Uint8Array(idatStream)),
    chunk('IEND', new Uint8Array(0)),
  ]);
  return new Uint8Array(png);
}

describe.skipIf(!ejecutarSlow)('crearBackendClipLocal — SLOW (fase 10 A5)', () => {
  it('descarga Xenova/clip-vit-base-patch32 y emite embedding 512-dim de texto', async () => {
    const backend = crearBackendClipLocal({ modelo: 'Xenova/clip-vit-base-patch32' });
    const vector = await backend.embedirTexto('un cuadrado rojo');
    expect(vector.length).toBe(512);
    let norma = 0;
    for (const c of vector) norma += c * c;
    expect(Math.sqrt(norma)).toBeGreaterThan(0);
  }, 120_000);

  it('emite embedding 512-dim de imagen (PNG 8x8 rojo)', async () => {
    const backend = crearBackendClipLocal({ modelo: 'Xenova/clip-vit-base-patch32' });
    const vector = await backend.embedirImagen(pngRojo8x8());
    expect(vector.length).toBe(512);
    let norma = 0;
    for (const c of vector) norma += c * c;
    expect(Math.sqrt(norma)).toBeGreaterThan(0);
  }, 120_000);

  it('similitud(texto, imagen) > 0.05 y misma entrada → mismo vector', async () => {
    const backend = crearBackendClipLocal({ modelo: 'Xenova/clip-vit-base-patch32' });
    const png = pngRojo8x8();
    const [t, t2] = await Promise.all([
      backend.embedirTexto('a photo of a red square'),
      backend.embedirTexto('a photo of a red square'),
    ]);
    const i = await backend.embedirImagen(png);
    expect(t).toEqual(t2);
    const s = similitudCoseno(t, i);
    expect(s).toBeGreaterThan(0.05);
    expect(s).toBeLessThanOrEqual(1.0);
  }, 180_000);
});
