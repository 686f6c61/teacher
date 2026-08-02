/**
 * Tests de los workflows YAML registrados en el catálogo público.
 *
 * Cierra:
 *  - PRD §6: "ficheros válidos (un test parsea cada uno con esquema)".
 *  - TM-SLASH-06: los nombres `name` y `handler.export` cuadran con la
 *    whitelist estática del dispatcher.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as YAML from 'yaml';
import { NOMBRES_COMANDO_VALIDOS, WorkflowSchema } from './lib/workflows-schema.js';

const DIR_WORKFLOWS = resolve(__dirname, '..', 'workflows');

describe('workflows YAML', () => {
  const ficheros = readdirSync(DIR_WORKFLOWS).filter((f) => f.endsWith('.yml'));

  it('hay exactamente 47 ficheros YAML', () => {
    expect(ficheros.length).toBe(47);
  });

  for (const fichero of ficheros) {
    it(`${fichero} parsea como YAML y supera el WorkflowSchema`, () => {
      const contenido = readFileSync(join(DIR_WORKFLOWS, fichero), 'utf-8');
      const datos = YAML.parse(contenido) as unknown;
      const r = WorkflowSchema.safeParse(datos);
      if (!r.success) {
        // Para depuración en CI
        // eslint-disable-next-line no-console
        console.error(`Fichero ${fichero} no valida:`, r.error.issues);
      }
      expect(r.success).toBe(true);
    });
  }

  it('la unión de `name` de los YAML cuadra con la whitelist', () => {
    const nombres: string[] = [];
    for (const fichero of ficheros) {
      const datos = YAML.parse(readFileSync(join(DIR_WORKFLOWS, fichero), 'utf-8')) as {
        name: string;
      };
      nombres.push(datos.name);
    }
    const set = new Set(nombres);
    expect(set.size).toBe(47);
    for (const nombre of NOMBRES_COMANDO_VALIDOS) {
      expect(set.has(nombre), `falta workflow para ${nombre}`).toBe(true);
    }
  });
});
