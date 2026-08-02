/**
 * @module @uni-686f6c61/teacher/lib/fallback-material
 *
 * Degradación controlada de materiales docentes cuando el LLM falla.
 *
 * Reglas (auditoría 2026-06, hallazgo D-2 + sprint 0 2026-08):
 *   - La degradación NUNCA es silenciosa: el aviso de consola incluye el
 *     motivo concreto y el material degradado lleva una cabecera visible.
 *   - Con `requireLlm` la degradación se prohíbe: se lanza `ErrorTipado`
 *     con `LLM_REQUIERE_NO_DEGRADAR` (exit tipado 2 en el CLI).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/** Mensaje canónico del error cuando `requireLlm` impide degradar. */
export const ERROR_REQUIERE_LLM =
  'El LLM no ha completado el material y --require-llm impide la degradación determinista';

export interface OpcionesFallbackMaterial {
  /** Sustantivo para los mensajes: `material`, `laboratorio`, ... */
  readonly etiqueta: string;
  /** Si `true`, no se degrada: el fallo del LLM se propaga como ErrorTipado. */
  readonly requireLlm?: boolean;
}

/**
 * Ejecuta el generador LLM y, si falla, degrada al generador determinista
 * dejando el motivo visible en consola y en el propio Markdown.
 *
 * @throws {ErrorTipado} `LLM_REQUIERE_NO_DEGRADAR` si `requireLlm` está activo.
 */
export async function conFallbackMaterial(
  generar: () => Promise<string>,
  fallback: (motivo: string) => string,
  opciones: OpcionesFallbackMaterial,
): Promise<string> {
  try {
    return await generar();
  } catch (e: unknown) {
    const motivo = motivoDesdeError(e);
    if (opciones.requireLlm === true) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR,
        mensaje: `${ERROR_REQUIERE_LLM}: ${motivo}`,
        causa: e,
        metadatos: { etiqueta: opciones.etiqueta, motivo },
      });
    }
    console.error(
      `[aviso] El LLM no ha completado el ${opciones.etiqueta} (${motivo}); genero una versión determinista con citas exactas. Usa --require-llm si prefieres que el comando falle en vez de degradar.`,
    );
    return marcarMaterialDegradado(fallback(motivo), motivo);
  }
}

/**
 * Variante para generadores que devuelven un objeto en vez de Markdown
 * (laboratorios, informes, respuestas de foro). Respeta `requireLlm`.
 *
 * @throws {ErrorTipado} `LLM_REQUIERE_NO_DEGRADAR` si `requireLlm` está activo.
 */
export async function conFallbackArtefacto<T>(
  generar: () => Promise<T>,
  fallback: (motivo: string) => T,
  opciones: OpcionesFallbackMaterial,
): Promise<T> {
  try {
    return await generar();
  } catch (e: unknown) {
    const motivo = motivoDesdeError(e);
    if (opciones.requireLlm === true) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR,
        mensaje: `${ERROR_REQUIERE_LLM}: ${motivo}`,
        causa: e,
        metadatos: { etiqueta: opciones.etiqueta, motivo },
      });
    }
    console.error(
      `[aviso] El LLM no ha completado el ${opciones.etiqueta} (${motivo}); genero una versión determinista con citas exactas. Usa --require-llm si prefieres que el comando falle en vez de degradar.`,
    );
    return fallback(motivo);
  }
}

function motivoDesdeError(e: unknown): string {
  if (e instanceof Error && e.message.trim().length > 0) {
    return e.message.replace(/\s+/g, ' ').trim().slice(0, 240);
  }
  return 'el proveedor LLM no ha devuelto una respuesta utilizable';
}

/**
 * Inserta una cita de aviso inmediatamente después del título H1 (o al
 * principio si no hay título) para que el docente sepa, sin abrir ningún
 * JSON, que el material no lo redactó el modelo con su temario.
 */
function marcarMaterialDegradado(md: string, motivo: string): string {
  const aviso = [
    '> **Aviso**: este material se ha generado en modo determinista, sin modelo LLM.',
    `> Motivo: ${motivo}.`,
    '> Revísalo antes de llevarlo a clase o regenera con el proveedor disponible.',
  ].join('\n');
  const lineas = md.split('\n');
  if (lineas[0]?.startsWith('# ') === true) {
    return [lineas[0], '', aviso, '', ...lineas.slice(1)].join('\n');
  }
  return `${aviso}\n\n${md}`;
}
