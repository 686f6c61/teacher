/**
 * @module @uni-686f6c61/teacher-correction/exportador-md
 *
 * Exportador de `InformeCorreccion` a Markdown imprimible (fase 11
 * F11-C1).
 *
 * Estructura del documento:
 *   1. Cabecera: título + nota final destacada + identificadores.
 *   2. Una sección por criterio: nivel, puntuación, justificación,
 *      cita literal del alumno, posición aproximada, feedback
 *      formativo. Las advertencias se rotulan visibles.
 *   3. Resumen global del LLM (o resumen determinista si falló).
 *   4. Pie con modelo + fecha + tiempo total.
 *
 * NO se filtra ningún campo que no esté en `InformeCorreccion`: el
 * informe es la única fuente de verdad. No hay acceso a la rúbrica
 * ni a la entrega original desde aquí.
 */

import type { InformeCorreccion, PuntuacionCriterio } from './types.js';

export interface OpcionesExportarInforme {
  /** Título personalizado (defecto: "Informe de valoración de actividad"). */
  readonly titulo?: string;
  /** Nota máxima de la rúbrica, si el caller la tiene disponible. */
  readonly notaMaxima?: number;
}

/** Convierte un `InformeCorreccion` en un documento Markdown. */
export function exportarInformeMd(
  informe: InformeCorreccion,
  opciones: OpcionesExportarInforme = {},
): string {
  const titulo = opciones.titulo ?? 'Informe de valoración de actividad';
  const out: string[] = [];
  out.push(`# ${titulo}`);
  out.push('');
  out.push(`**Entrega:** ${informe.entregaId}`);
  out.push(`**Alumno:** ${informe.alumnoId}`);
  out.push(`**Ejercicio:** ${informe.ejercicioId}`);
  out.push(`**Rúbrica:** ${informe.rubricId}`);
  out.push('');
  out.push(
    `**Nota final:** ${informe.notaFinal.toFixed(2)} / ${notaMaximaInferida(
      informe,
      opciones.notaMaxima,
    )}`,
  );
  out.push('');
  out.push('---');
  out.push('');

  for (const p of informe.puntuaciones) {
    out.push(...renderPuntuacion(p));
    out.push('');
  }

  out.push('## Resumen global');
  out.push('');
  out.push(informe.resumenGlobal);
  out.push('');
  out.push('---');
  out.push('');
  out.push(
    `_Evaluación automatizada con el modelo \`${informe.modelo}\` el ${formateFecha(informe.fecha)} (tiempo total: ${String(informe.tiempoMs)} ms)._`,
  );
  return out.join('\n');
}

function renderPuntuacion(p: PuntuacionCriterio): ReadonlyArray<string> {
  const lineas: string[] = [];
  lineas.push(`## Criterio: ${p.criterioId}`);
  lineas.push('');
  lineas.push(`- **Nivel ${String(p.nivel)}**`);
  lineas.push(`- **Puntuación: ${p.puntuacion.toFixed(2)}**`);
  if (p.advertencia !== undefined) {
    lineas.push('');
    lineas.push(`> **[!] Advertencia:** ${etiquetaAdvertencia(p.advertencia)}`);
  }
  lineas.push('');
  lineas.push('**Justificación:**');
  lineas.push('');
  lineas.push(p.justificacion);
  lineas.push('');
  lineas.push('**Cita literal de tu entrega:**');
  lineas.push('');
  lineas.push(`> ${p.cita.fragmentoLiteral.replace(/\n/g, '\n> ')}`);
  if (p.cita.posicionAprox !== undefined) {
    lineas.push('');
    lineas.push(`_Posición aproximada: ${p.cita.posicionAprox}._`);
  }
  lineas.push('');
  lineas.push('**Feedback formativo:**');
  lineas.push('');
  lineas.push(p.feedbackFormativo);
  return lineas;
}

function etiquetaAdvertencia(advertencia: NonNullable<PuntuacionCriterio['advertencia']>): string {
  const map: Record<NonNullable<PuntuacionCriterio['advertencia']>, string> = {
    'cita-no-verificable':
      'No se pudo verificar la respuesta del alumno para este criterio (cita no encontrada literalmente en la entrega).',
    'llm-json-invalido':
      'El corrector automático no produjo una respuesta interpretable para este criterio.',
    'driver-fallo':
      'El corrector automático no respondió a este criterio. Reintenta o cambia de modelo.',
  };
  return map[advertencia];
}

function notaMaximaInferida(informe: InformeCorreccion, notaMaxima: number | undefined): string {
  if (notaMaxima !== undefined) return String(notaMaxima);
  if (informe.notaPonderada === 0) {
    // Si la nota es 0, no podemos inferir la nota máxima desde el informe.
    // Devolvemos "rúbrica" como placeholder neutro.
    // En la práctica el informe siempre tiene `tiempoMs` y otros campos
    // que permiten al CLI mostrarla, pero el exportador trabaja sin la rúbrica.
    return '(escala de la rúbrica)';
  }
  // Inferir: si notaPonderada y notaFinal coinciden hasta 2 decimales,
  // la escala se deduce de la nota final mayor posible "razonable":
  // típicamente 10 o 100. Sin info adicional, mostramos `10` por defecto
  // (que es la convención del proyecto y de las rúbricas de F11-R1).
  return '10';
}

function formateFecha(iso: string): string {
  // Devolvemos solo YYYY-MM-DD para el pie, sin hora UTC ruidosa.
  return iso.slice(0, 10);
}
