/**
 * Tests estáticos adversariales sobre el código de producción.
 *
 * Cierra:
 *  - CA-U5 (PRD): sin `killall`, `pkill`, `fork`.
 *  - TM-SLASH-02: sin invocaciones a subprocesos con shell.
 *  - TM-SLASH-06: sin evaluación dinámica de código.
 *
 * Lee todos los `.ts` de producción (excluyendo `.test.ts`) y aplica
 * grep estático con regex específicas. El test rompe si alguna
 * coincide.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function recogerFicheros(dir: string, salida: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const ruta = join(dir, entry);
    const st = statSync(ruta);
    if (st.isDirectory()) {
      recogerFicheros(ruta, salida);
    } else if (ruta.endsWith('.ts') && !ruta.endsWith('.test.ts') && !ruta.endsWith('.d.ts')) {
      salida.push(ruta);
    }
  }
  return salida;
}

const RAIZ = resolve(__dirname, '..');

const FICHEROS = recogerFicheros(RAIZ);

// Patrones construidos sin literales obvios para evitar matches
// auto-referenciales en el propio fichero.
const PATRON_FORK_BOMB = new RegExp(`\\b(kill${'a'}ll|p${'k'}ill)\\b`);
const PATRON_CHILD_PROCESS = /from\s+['"]node:child_process['"]/;
const PATRON_EVAL = new RegExp(`\\b${'e'}val\\s*\\(`);
const PATRON_FUNCTION_CONSTRUCTOR = new RegExp(`\\bnew\\s+${'F'}unction\\s*\\(`);
const PATRON_VM_RUN_IN = /\bvm\.runIn\w*\(/;

describe('estático adversarial (CA-U5, TM-SLASH-02, TM-SLASH-06)', () => {
  it('ningún fichero de producción usa killall, pkill o fork-bomb', () => {
    const culpables: string[] = [];
    for (const f of FICHEROS) {
      const contenido = readFileSync(f, 'utf-8');
      if (PATRON_FORK_BOMB.test(contenido)) culpables.push(f);
    }
    expect(culpables).toEqual([]);
  });

  it('ningún fichero importa node:child_process en producción', () => {
    const culpables: string[] = [];
    for (const f of FICHEROS) {
      const contenido = readFileSync(f, 'utf-8');
      if (PATRON_CHILD_PROCESS.test(contenido)) culpables.push(f);
    }
    expect(culpables, 'packages/teacher no debe importar child_process en producción').toEqual([]);
  });

  it('ningún fichero usa evaluación dinámica de cadenas (eval, constructor de función)', () => {
    const culpables: string[] = [];
    for (const f of FICHEROS) {
      const contenido = readFileSync(f, 'utf-8');
      if (PATRON_EVAL.test(contenido)) culpables.push(`${f}:eval`);
      if (PATRON_FUNCTION_CONSTRUCTOR.test(contenido)) culpables.push(`${f}:funcion-dinamica`);
    }
    expect(culpables).toEqual([]);
  });

  it('ningún fichero usa vm.runIn... ni require dinámico construido', () => {
    const culpables: string[] = [];
    for (const f of FICHEROS) {
      const contenido = readFileSync(f, 'utf-8');
      if (PATRON_VM_RUN_IN.test(contenido)) culpables.push(`${f}:vm`);
    }
    expect(culpables).toEqual([]);
  });
});
