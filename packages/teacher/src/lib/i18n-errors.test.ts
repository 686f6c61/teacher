/**
 * Tests de `lib/i18n-errors.ts` -- traducción de códigos `KB_*` y
 * compañía a castellano RAE neutro con acción sugerida.
 *
 * Cubre CA-U2 (errores tipados traducidos) y CA-U4 (sin latinismos
 * ni emojis).
 */
import { CODIGOS_ERROR } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { I18N_ERRORS, traducir } from './i18n-errors.js';

const LATINISMOS = [
  'ad hoc',
  'a priori',
  'a posteriori',
  'de facto',
  'et al.',
  'per se',
  ' vs ',
  ' vs.',
];

// Patron Unicode emoji estándar (RGI emoji): cubre la inmensa mayoría sin
// dependencias externas.
const EMOJI_RE = /\p{Extended_Pictographic}/u;

describe('I18N_ERRORS', () => {
  it('mapea KB_SOURCE_NO_ENCONTRADA con mensaje y acción no vacíos', () => {
    const e = I18N_ERRORS.KB_SOURCE_NO_ENCONTRADA;
    expect(e.mensaje.length).toBeGreaterThan(0);
    expect(e.accion.length).toBeGreaterThan(0);
  });

  it('mapea MISSING_API_KEY', () => {
    const e = I18N_ERRORS.MISSING_API_KEY;
    expect(e.mensaje).toContain('clave');
  });

  it('mapea KB_PATH_INVALID (nuevo en fase 7)', () => {
    const e = I18N_ERRORS.KB_PATH_INVALID;
    expect(e.mensaje.length).toBeGreaterThan(0);
  });

  it('mapea SLASH_COMANDO_DESCONOCIDO (nuevo en fase 7)', () => {
    const e = I18N_ERRORS.SLASH_COMANDO_DESCONOCIDO;
    expect(e.mensaje.length).toBeGreaterThan(0);
  });

  it('todos los mensajes están en castellano RAE neutro (sin latinismos)', () => {
    for (const [codigo, entrada] of Object.entries(I18N_ERRORS)) {
      const completo = `${entrada.mensaje} ${entrada.accion}`.toLowerCase();
      for (const lat of LATINISMOS) {
        expect(completo.includes(lat), `${codigo}: contiene latinismo '${lat}'`).toBe(false);
      }
    }
  });

  it('ningún mensaje contiene emojis (CA-U4)', () => {
    for (const [codigo, entrada] of Object.entries(I18N_ERRORS)) {
      const completo = `${entrada.mensaje} ${entrada.accion}`;
      expect(EMOJI_RE.test(completo), `${codigo}: contiene emoji`).toBe(false);
    }
  });

  it('al menos 60 códigos mapeados (objetivo PRD §8: 65)', () => {
    expect(Object.keys(I18N_ERRORS).length).toBeGreaterThanOrEqual(60);
  });

  it('todo CODIGOS_ERROR de core tiene entrada en I18N_ERRORS', () => {
    const faltantes: string[] = [];
    for (const codigo of Object.values(CODIGOS_ERROR)) {
      if (!(codigo in I18N_ERRORS)) {
        faltantes.push(codigo);
      }
    }
    expect(faltantes, `Códigos sin i18n: ${faltantes.join(', ')}`).toEqual([]);
  });

  it('mapea los códigos KB_SETUP_* del wizard /teacher:setup (fase 9)', () => {
    const claves: ReadonlyArray<keyof typeof I18N_ERRORS> = [
      'KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO',
      'KB_SETUP_API_KEY_INVALIDA',
      'KB_SETUP_RUTA_PDFS_NO_EXISTE',
      'KB_SETUP_HANDSHAKE_FALLIDO',
      'KB_SETUP_PERFIL_BLOQUEADO',
      'KB_SETUP_CIFRADO_PASSPHRASE_DEBIL',
    ];
    for (const c of claves) {
      const e = I18N_ERRORS[c];
      expect(e.mensaje.length, `${c} mensaje vacío`).toBeGreaterThan(0);
      expect(e.accion.length, `${c} acción vacía`).toBeGreaterThan(0);
    }
  });

  it('mapea los códigos KB_ONBOARD_* (fase 9, integración con perfil global)', () => {
    const claves: ReadonlyArray<keyof typeof I18N_ERRORS> = [
      'KB_ONBOARD_PERFIL_GLOBAL_AUSENTE',
      'KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES',
      'KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE',
    ];
    for (const c of claves) {
      const e = I18N_ERRORS[c];
      expect(e.mensaje.length, `${c} mensaje vacío`).toBeGreaterThan(0);
      expect(e.accion.length, `${c} acción vacía`).toBeGreaterThan(0);
    }
  });

  it('mapea KB_SETUP_MODO_INTERACTIVO_PENDIENTE con texto orientado al profesor (H-01 ux-review)', () => {
    const e = I18N_ERRORS.KB_SETUP_MODO_INTERACTIVO_PENDIENTE;
    expect(e.mensaje.length).toBeGreaterThan(0);
    expect(e.accion.length).toBeGreaterThan(0);
    // No debe contener jerga TypeScript ni nombres de parámetros internos.
    const completo = `${e.mensaje} ${e.accion}`.toLowerCase();
    expect(completo.includes('nointeractivo')).toBe(false);
    expect(completo.includes('datosnointeractivo')).toBe(false);
    expect(completo.includes('handler')).toBe(false);
    expect(completo.includes('typescript')).toBe(false);
  });
});

describe('traducir()', () => {
  it('devuelve el mapeo conocido', () => {
    const e = traducir('KB_SOURCE_NO_ENCONTRADA');
    expect(e.mensaje.length).toBeGreaterThan(0);
  });

  it('degrada silenciosamente si el código no está mapeado', () => {
    const e = traducir('CODIGO_INVENTADO_INEXISTENTE');
    expect(e.mensaje).toContain('CODIGO_INVENTADO_INEXISTENTE');
    expect(e.accion.length).toBeGreaterThan(0);
  });
});
