/**
 * @module @uni-686f6c61/teacher/lib/cli-callbacks-setup
 *
 * Constructor de `CallbacksSetup` interactivos basados en
 * `node:readline/promises` (fase 10 B1 — cierra TD-CLI-01).
 *
 * Diseño:
 *   - Recibe un `LectorPrompts` inyectable (no construye readline ni
 *     toca TTY): la apertura/cierre del `Interface` es responsabilidad
 *     del caller (`commands/setup.ts`) en `try/finally`.
 *   - Cada callback aplica reintentos acotados con un máximo
 *     uniforme `MAX_INTENTOS = 3` antes de degradar (devolver vacío /
 *     `undefined`) y registrar advertencia en `avisos`.
 *   - El paginador de modelos vendrá del bloque B2: aquí se usa la
 *     función ya cableada `mostrarYElegirConPaginacion`.
 *
 * @see packages/teacher/src/lib/cli-prompts.ts
 * @see packages/teacher/src/lib/setup.ts
 */

import { statSync } from 'node:fs';
import type { ModeloDescubierto } from '@uni-686f6c61/teacher-llm-router';
import {
  expandirTilde,
  type LectorPrompts,
  mostrarYElegirConPaginacion,
  pregunta,
  preguntaConfirmacion,
  preguntaSecreta,
  sanitizarLineaUsuario,
} from './cli-prompts.js';
import type { CallbacksSetup, ProveedorWizard, RespuestaCifrado } from './setup.js';

const MAX_INTENTOS = 3;
const LONGITUD_MIN_API_KEY = 8;

export interface OpcionesCallbacksInteractivos {
  /** Lector de prompts ya construido por el caller. */
  readonly lector: LectorPrompts;
  /** Acumulador externo de advertencias (mutable). */
  readonly avisos: string[];
  /**
   * Función para emitir información al usuario que NO sea pregunta
   * (listados, mensajes "Consultando ..."). Defecto: `process.stdout.write`.
   * Inyectable para tests.
   */
  readonly escribir?: (linea: string) => void;
}

// ---------- Selección de proveedores -----------------------------------

function parsearSeleccion(
  respuesta: string,
  disponibles: ReadonlyArray<ProveedorWizard>,
): ReadonlyArray<ProveedorWizard> {
  if (respuesta.toLowerCase() === 'todos') return disponibles;
  if (respuesta === '') return [];
  const elegidos: ProveedorWizard[] = [];
  const yaIncluidos = new Set<ProveedorWizard>();
  const partes = respuesta
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  for (const parte of partes) {
    const num = Number.parseInt(parte, 10);
    if (Number.isFinite(num) && String(num) === parte) {
      const idx = num - 1;
      const p = disponibles[idx];
      if (p !== undefined && !yaIncluidos.has(p)) {
        elegidos.push(p);
        yaIncluidos.add(p);
      }
    }
  }
  return elegidos;
}

// ---------- Selección de modelos ---------------------------------------

function modelosAItems(
  modelos: ReadonlyArray<ModeloDescubierto>,
): ReadonlyArray<{ readonly id: string; readonly etiqueta?: string }> {
  return modelos.map((m) => {
    const tagsCap: string[] = [];
    if (m.capabilities?.vision === true) tagsCap.push('vision');
    if (m.capabilities?.audio === true) tagsCap.push('audio');
    if (m.capabilities?.tools === true) tagsCap.push('tools');
    if (m.capabilities?.thinking === true) tagsCap.push('thinking');
    const obs = m.observaciones;
    const partes: string[] = [];
    if (typeof obs === 'string' && obs.length > 0) partes.push(obs);
    if (tagsCap.length > 0) partes.push(`[${tagsCap.join('+')}]`);
    return partes.length > 0 ? { id: m.id, etiqueta: partes.join(' ') } : { id: m.id };
  });
}

// ---------- Ruta de PDFs -----------------------------------------------

function rutaExiste(ruta: string): boolean {
  try {
    statSync(ruta);
    return true;
  } catch {
    return false;
  }
}

// ---------- Cifrado: passphrase con confirmación -----------------------

async function pedirPassphraseConConfirmacion(
  lector: LectorPrompts,
  avisos: string[],
): Promise<string | undefined> {
  for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
    const pass1 = await preguntaSecreta(lector, 'Frase de paso (oculta): ');
    const pass2 = await preguntaSecreta(lector, 'Repite la frase de paso: ');
    if (pass1 === pass2 && pass1.length > 0) {
      return pass1;
    }
    if (intento < MAX_INTENTOS) {
      // Re-pregunta.
    }
  }
  avisos.push(
    'Cifrado: la passphrase no se ha confirmado correctamente en 3 intentos. ' +
      'Se desactiva el cifrado en reposo. Ejecuta `/teacher:setup` de nuevo cuando ' +
      'tengas la passphrase a mano.',
  );
  return undefined;
}

// ---------- Constructor principal --------------------------------------

export function construirCallbacksInteractivos(
  opciones: OpcionesCallbacksInteractivos,
): CallbacksSetup {
  const { lector, avisos } = opciones;
  const escribir =
    opciones.escribir ??
    ((s: string) => {
      process.stdout.write(`${s}\n`);
    });

  return {
    async seleccionarProveedores(disponibles) {
      escribir('');
      escribir('Proveedores LLM disponibles:');
      for (let i = 0; i < disponibles.length; i++) {
        escribir(`  ${String(i + 1)}. ${disponibles[i] ?? '?'}`);
      }
      const respuesta = await pregunta(
        lector,
        'Selecciona números separados por coma, "todos" o vacío para terminar: ',
      );
      return parsearSeleccion(respuesta, disponibles);
    },

    async solicitarApiKey(proveedor) {
      for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
        const valor = await preguntaSecreta(
          lector,
          `API key para "${proveedor}" (no se mostrará): `,
        );
        const limpio = valor.trim();
        if (limpio.length >= LONGITUD_MIN_API_KEY && !/\s/.test(limpio)) {
          return limpio;
        }
        if (intento < MAX_INTENTOS) {
          escribir(
            `  API key inválida (vacía, demasiado corta o con espacios). ` +
              `Intento ${String(intento)}/${String(MAX_INTENTOS)}.`,
          );
        }
      }
      avisos.push(
        `Proveedor "${proveedor}": no se ha podido capturar una API key válida en 3 intentos. ` +
          'Se omite este proveedor.',
      );
      return '';
    },

    async mostrarYElegirModelo(proveedor, modelos) {
      if (modelos.length === 0) {
        avisos.push(
          `Proveedor "${proveedor}": el descubridor devolvió sin modelos multimodales disponibles. Se omite.`,
        );
        return '';
      }
      const items = modelosAItems(modelos);
      const elegido = await mostrarYElegirConPaginacion({
        lector,
        encabezado: `Modelos descubiertos para "${proveedor}":`,
        items,
        escribir,
      });
      return elegido ?? '';
    },

    async solicitarRutaRaizPdfs() {
      for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
        const respuesta = await pregunta(
          lector,
          'Ruta raíz para PDFs (vacío = saltar, "~/" se expande a HOME): ',
        );
        if (respuesta === '') return undefined;
        const expandida = expandirTilde(respuesta);
        if (rutaExiste(expandida)) return expandida;
        if (intento < MAX_INTENTOS) {
          escribir(
            `  Ruta no accesible: "${expandida}". Intento ${String(intento)}/${String(MAX_INTENTOS)}.`,
          );
        }
      }
      avisos.push(
        'Ruta raíz de PDFs no proporcionada o inaccesible en 3 intentos. ' +
          'Se omite (puedes configurarla más tarde por asignatura).',
      );
      return undefined;
    },

    async preguntarGuardarCredenciales() {
      return preguntaConfirmacion(
        lector,
        '¿Persistir las API keys en `credentials.env` (0600)?',
        'n',
      );
    },

    async solicitarNombreProfesor(nombreActual): Promise<string> {
      // Fase 10 B4 (cierre TD-UX-NOMBRE-01). En modo "modificar", el
      // wizard ofrece mantener el nombre actual. En modo "primer uso",
      // pregunta hasta obtener un nombre válido (>=2 chars).
      if (nombreActual !== undefined && nombreActual.length >= 2 && nombreActual !== 'Profesor') {
        const mantener = await preguntaConfirmacion(
          lector,
          `Tu nombre en el perfil actual es "${nombreActual}". ¿Mantenerlo?`,
          's',
        );
        if (mantener) return nombreActual;
      }
      for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
        const nombre = await pregunta(lector, 'Tu nombre completo (mín. 2 caracteres): ');
        if (nombre.length >= 2) return nombre;
        if (intento < MAX_INTENTOS) {
          escribir(`  Nombre demasiado corto. Intento ${String(intento)}/${String(MAX_INTENTOS)}.`);
        }
      }
      avisos.push(
        'Nombre del profesor no proporcionado en 3 intentos. Se conserva el valor anterior.',
      );
      return nombreActual ?? '';
    },

    async preguntarCifrado(): Promise<RespuestaCifrado> {
      const activar = await preguntaConfirmacion(
        lector,
        '¿Activar cifrado en reposo (AES-256-GCM por chunk)?',
        'n',
      );
      if (!activar) return { activar: false };
      const passphrase = await pedirPassphraseConConfirmacion(lector, avisos);
      if (passphrase === undefined) return { activar: false };
      return { activar: true, passphrase };
    },

    avisar(mensaje) {
      avisos.push(sanitizarLineaUsuario(mensaje));
    },
  };
}
