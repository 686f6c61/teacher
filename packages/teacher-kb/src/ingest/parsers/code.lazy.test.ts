/**
 * Test específico de carga perezosa para HU-33.
 *
 * El parser de código usa tree-sitter, que requiere addon nativo. La
 * importación del módulo NO debe cargar los parsers de los cinco
 * lenguajes (typescript, javascript, python, rust, go) hasta que se
 * invoca `parsearCodigo` con uno concreto. De lo contrario, cualquier
 * `import './code.js'` arrastraría seis addons nativos a memoria.
 *
 * Verificamos esto inspeccionando `require.cache` (CJS) o
 * `process.moduleLoadList`. Como vitest ejecuta los módulos vía ESM
 * pero tree-sitter es CJS, los módulos cargados pasan por
 * `require.cache`. La estrategia: importar el módulo `code.js` y
 * comprobar que NINGÚN paquete `tree-sitter-*` aparece en el cache.
 */

import { describe, expect, it } from 'vitest';

describe('parsearCodigo (HU-33) — carga perezosa', () => {
  it('importar el módulo no carga las gramáticas tree-sitter', async () => {
    // Importamos el módulo. No invocamos `parsearCodigo`.
    await import('./code.js');

    // En ESM puro con tsx/vitest, los paquetes CJS quedan en require.cache.
    // Si tree-sitter o sus gramáticas ya están cargadas, sería por otro
    // test del mismo proceso. Para mitigar esa interferencia, este test
    // se ejecuta en un fichero separado (`code.lazy.test.ts`) y vitest
    // por defecto aísla cada fichero en un worker propio.
    const moduloRequire = require;
    const cargados = Object.keys(moduloRequire.cache ?? {});
    const gramaticasCargadas = cargados.filter((p) =>
      /tree-sitter-(typescript|javascript|python|rust|go)/.test(p),
    );
    expect(gramaticasCargadas).toEqual([]);
  });
});
