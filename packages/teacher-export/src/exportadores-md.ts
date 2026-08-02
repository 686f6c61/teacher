/**
 * @module @uni-686f6c61/teacher-export/exportadores-md
 *
 * Exportador universal a Markdown (fase 13 F13-X1).
 *
 * Switch exhaustivo sobre `ArtefactoExportable.tipo` con
 * `assertNever`. Cada rama produce un `string` con la misma
 * convención:
 *
 *   - `# Título` de nivel 1 al inicio.
 *   - Secciones `##` por componente del artefacto.
 *   - Termina con `\n` (amistad POSIX).
 *   - Texto procedente del alumno o de fuentes externas pasa por
 *     `escaparMd` para evitar inyección de cabeceras y emfasis.
 *
 * NO depende de `marked`, `remark`, `handlebars` ni de ningún
 * renderer externo. Templates en TS puro con `string` y `\n`.
 *
 * `yaml` se usa para serializar el bloque YAML del calendario
 * (única dep runtime no-`core`).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import { escaparMd } from './escape.js';
import type {
  ArtefactoExportable,
  CalendarioExportable,
  Ejercicio,
  GrafoExportable,
  InformeCorreccion,
  MetadataReferencia,
  Rubric,
} from './types.js';

/** Exporta un `ArtefactoExportable` a Markdown. Switch exhaustivo. */
export function exportarArtefactoMd(artefacto: ArtefactoExportable): string {
  switch (artefacto.tipo) {
    case 'ejercicio':
      return mdEjercicioSolo(artefacto.dato);
    case 'lote_ejercicios':
      return mdLoteEjercicios(artefacto.dato, artefacto.titulo);
    case 'rubrica':
      return mdRubrica(artefacto.dato);
    case 'correccion':
      return mdCorreccion(artefacto.dato);
    case 'bibliografia':
      return mdBibliografia(artefacto.dato, artefacto.titulo);
    case 'grafo':
      return mdGrafo(artefacto.dato, artefacto.titulo);
    case 'calendar':
      return mdCalendario(artefacto.dato, artefacto.titulo);
    default:
      return assertNeverMd(artefacto);
  }
}

function assertNeverMd(artefacto: never): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.EXPORT_TIPO_NO_SOPORTADO,
    mensaje: `Tipo de artefacto no soportado para exportación MD.`,
    metadatos: { tipoRecibido: (artefacto as { tipo?: unknown }).tipo },
  });
}

// =====================================================================
// Ejercicio individual
// =====================================================================

function mdEjercicioSolo(e: Ejercicio): string {
  const lineas: string[] = [];
  lineas.push('# Ejercicio');
  lineas.push('');
  lineas.push(seccionEjercicio(e, 1).trim());
  lineas.push('');
  return `${lineas.join('\n')}\n`;
}

function mdLoteEjercicios(es: ReadonlyArray<Ejercicio>, titulo?: string): string {
  const cab = titulo !== undefined ? escaparMd(titulo) : 'Ejercicios';
  const lineas: string[] = [];
  lineas.push(`# ${cab}`);
  lineas.push('');
  lineas.push(`${String(es.length)} ejercicios`);
  lineas.push('');
  lineas.push('---');
  lineas.push('');
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (e === undefined) continue;
    lineas.push(seccionEjercicio(e, i + 1).trim());
    lineas.push('');
  }
  return `${lineas.join('\n')}\n`;
}

function seccionEjercicio(e: Ejercicio, numero: number): string {
  const out: string[] = [];
  out.push(`## Ejercicio ${String(numero)}`);
  out.push('');
  out.push(`**Tipo:** ${etiquetaTipo(e.tipo)}.  **Dificultad:** ${String(e.dificultad)}/5.`);
  out.push('');
  out.push('## Enunciado');
  out.push('');
  out.push(escaparMd(e.enunciado));
  out.push('');
  if (e.tipo === 'test_opcion_multiple') {
    for (const op of e.opciones) {
      out.push(`- ${op.id}) ${escaparMd(op.texto)}`);
    }
    out.push('');
    out.push('<details>');
    out.push('<summary>Respuesta correcta</summary>');
    out.push('');
    const correcta = e.opciones.find((op) => op.correcta);
    if (correcta !== undefined) {
      out.push(`**${correcta.id}**: ${escaparMd(correcta.texto)}`);
    }
    out.push('</details>');
    out.push('');
  } else if (e.tipo === 'pregunta_abierta') {
    out.push('<details>');
    out.push('<summary>Respuesta modelo y puntos clave</summary>');
    out.push('');
    out.push(escaparMd(e.respuestaModelo));
    out.push('');
    out.push('**Puntos clave:**');
    for (const pk of e.puntosClave) {
      out.push(`- ${escaparMd(pk)}`);
    }
    out.push('</details>');
    out.push('');
  } else if (e.tipo === 'problema_calculo') {
    out.push(`**Enunciado formal:** ${escaparMd(e.enunciadoFormal)}`);
    out.push('');
    out.push('<details>');
    out.push('<summary>Solución y pasos</summary>');
    out.push('');
    out.push(`**Resultado:** ${escaparMd(e.solucion)}`);
    out.push('');
    for (const paso of e.pasos) {
      out.push(`- ${escaparMd(paso)}`);
    }
    out.push('</details>');
    out.push('');
  } else {
    // ejercicio_codigo
    out.push(`**Lenguaje:** ${e.lenguaje}`);
    out.push('');
    out.push('<details>');
    out.push('<summary>Solución</summary>');
    out.push('');
    out.push(`\`\`\`${e.lenguaje}`);
    out.push(e.solucion);
    out.push('```');
    out.push('</details>');
    out.push('');
    out.push('**Casos de prueba:**');
    out.push('');
    for (const cp of e.casosPrueba) {
      out.push(`- entrada: \`${cp.entrada}\` → salida: \`${cp.salida}\``);
    }
    out.push('');
  }
  out.push(
    `> **Basado en:** ${escaparMd(e.cita.fuente)} (chunk \`${e.cita.chunkId}\`). ` +
      `"${escaparMd(e.cita.fragmentoLiteral)}"`,
  );
  return out.join('\n');
}

function etiquetaTipo(t: Ejercicio['tipo']): string {
  const map: Record<Ejercicio['tipo'], string> = {
    test_opcion_multiple: 'test de opción única',
    pregunta_abierta: 'pregunta abierta',
    problema_calculo: 'problema de cálculo',
    ejercicio_codigo: 'ejercicio aplicado',
  };
  return map[t];
}

// =====================================================================
// Rúbrica
// =====================================================================

function mdRubrica(r: Rubric): string {
  const out: string[] = [];
  out.push(`# Rúbrica: ${escaparMd(r.nombre)}`);
  out.push('');
  out.push(`Nota máxima: **${String(r.notaMaxima)}**`);
  if (r.artefactoEvaluado !== undefined) {
    out.push('');
    out.push('## Artefacto evaluado');
    out.push('');
    out.push(`- Tipo: ${escaparMd(etiquetaTipoArtefacto(r.artefactoEvaluado.tipo))}`);
    if (r.artefactoEvaluado.id !== undefined) {
      out.push(`- ID: ${escaparMd(r.artefactoEvaluado.id)}`);
    }
    if (r.artefactoEvaluado.titulo !== undefined) {
      out.push(`- Título: ${escaparMd(r.artefactoEvaluado.titulo)}`);
    }
    if (r.artefactoEvaluado.entregablesEsperados !== undefined) {
      out.push('- Entregables esperados:');
      for (const item of r.artefactoEvaluado.entregablesEsperados) {
        out.push(`  - ${escaparMd(item)}`);
      }
    }
  }
  out.push('');
  out.push('## Resumen de criterios');
  out.push('');
  out.push('| Criterio | Categoría | Entregable | Peso |');
  out.push('|---|---|---|---:|');
  for (const c of r.criterios) {
    out.push(
      `| ${escaparMd(c.nombre)} | ${escaparMd(c.categoria !== undefined ? etiquetaCategoria(c.categoria) : '')} | ${escaparMd(c.entregableAsociado ?? '')} | ${formatearPesoPorcentaje(c.peso)} |`,
    );
  }
  out.push('');
  out.push('---');
  out.push('');
  for (const c of r.criterios) {
    out.push(`## Criterio: ${escaparMd(c.nombre)}`);
    out.push('');
    out.push(`Peso: ${formatearPesoPorcentaje(c.peso)}`);
    if (c.categoria !== undefined)
      out.push(`Categoría: ${escaparMd(etiquetaCategoria(c.categoria))}`);
    if (c.entregableAsociado !== undefined) {
      out.push(`Entregable asociado: ${escaparMd(c.entregableAsociado)}`);
    }
    out.push('');
    out.push(escaparMd(c.descripcion));
    out.push('');
    listaMd(out, 'Evidencias observables', c.evidencias);
    listaMd(out, 'Condiciones de cumplimiento', c.condicionesCumplimiento);
    listaMd(out, 'Penalizaciones críticas', c.penalizacionesCriticas);
    if (c.metodoEvaluacion !== undefined) {
      out.push(`**Método de evaluación:** ${escaparMd(c.metodoEvaluacion)}`);
      out.push('');
    }
    out.push('**Descriptores:**');
    out.push('');
    out.push('| Nivel | Etiqueta | Puntuación | Descripción |');
    out.push('|---|---|---|---|');
    for (const d of c.descriptores) {
      out.push(
        `| ${String(d.nivel)} | ${escaparMd(d.etiqueta)} | ${d.puntuacion.toFixed(2)} | ${escaparMd(d.descripcion)} |`,
      );
    }
    out.push('');
  }
  return `${out.join('\n')}\n`;
}

function listaMd(out: string[], titulo: string, items: ReadonlyArray<string> | undefined): void {
  if (items === undefined || items.length === 0) return;
  out.push(`**${titulo}:**`);
  for (const item of items) {
    out.push(`- ${escaparMd(item)}`);
  }
  out.push('');
}

function formatearPesoPorcentaje(peso: number): string {
  const porcentaje = peso * 100;
  const redondeado = Math.round(porcentaje);
  if (Math.abs(porcentaje - redondeado) < 0.01) return `${String(redondeado)}%`;
  return `${porcentaje.toFixed(1)}%`;
}

function etiquetaCategoria(categoria: string): string {
  const etiquetas: Record<string, string> = {
    tecnico: 'Técnico',
    realizacion_entrega: 'Realización y entrega',
    comunicacion_exposicion: 'Comunicación y exposición',
    habilidades_transversales: 'Habilidades transversales',
  };
  return etiquetas[categoria] ?? categoria;
}

function etiquetaTipoArtefacto(tipo: string): string {
  const etiquetas: Record<string, string> = {
    laboratorio: 'Laboratorio',
    practica: 'Práctica',
    ejercicio: 'Ejercicio',
    pack_ejercicios: 'Pack de ejercicios',
    otro: 'Otro',
  };
  return etiquetas[tipo] ?? tipo;
}

// =====================================================================
// Corrección
// =====================================================================

function mdCorreccion(informe: InformeCorreccion): string {
  const out: string[] = [];
  out.push(`# Informe de corrección`);
  out.push('');
  out.push(`**Entrega:** ${escaparMd(informe.entregaId)}`);
  out.push(`**Alumno:** ${escaparMd(informe.alumnoId)}`);
  out.push(`**Ejercicio:** ${escaparMd(informe.ejercicioId)}`);
  out.push('');
  out.push(`Nota final: **${informe.notaFinal.toFixed(2)} / 10**`);
  out.push('');
  out.push('---');
  out.push('');
  for (const p of informe.puntuaciones) {
    out.push(`## Criterio: ${escaparMd(p.criterioId)}`);
    out.push('');
    out.push(`Nivel ${String(p.nivel)} — Puntuación ${p.puntuacion.toFixed(2)}`);
    out.push('');
    out.push(`**Justificación:** ${escaparMd(p.justificacion)}`);
    out.push('');
    out.push(`> "${escaparMd(p.cita.fragmentoLiteral)}"`);
    out.push('');
    out.push(`**Feedback:** ${escaparMd(p.feedbackFormativo)}`);
    out.push('');
  }
  out.push('## Resumen global');
  out.push('');
  out.push(escaparMd(informe.resumenGlobal));
  out.push('');
  return `${out.join('\n')}\n`;
}

// =====================================================================
// Bibliografía
// =====================================================================

function mdBibliografia(refs: ReadonlyArray<MetadataReferencia>, titulo?: string): string {
  const cab = titulo !== undefined ? escaparMd(titulo) : 'Bibliografía';
  const out: string[] = [];
  out.push(`# ${cab}`);
  out.push('');
  out.push(`${String(refs.length)} referencias`);
  out.push('');
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i];
    if (r === undefined) continue;
    out.push(`${String(i + 1)}. ${citaApaPlana(r)}`);
  }
  out.push('');
  return `${out.join('\n')}\n`;
}

/**
 * Cita APA aproximada. No persigue cumplimiento estricto del manual
 * APA (eso es trabajo del paquete `teacher-bibliography`); aquí solo
 * componemos los campos disponibles en el orden estándar.
 */
function citaApaPlana(r: MetadataReferencia): string {
  const autores = r.autores
    .map((a) => `${escaparMd(a.apellido)}, ${escaparMd(a.iniciales)}`)
    .join('; ');
  const partes: string[] = [];
  partes.push(`${autores} (${String(r.anio)}).`);
  partes.push(`*${escaparMd(r.titulo)}*.`);
  if (r.revista !== undefined) {
    const vol = r.volumen !== undefined ? `, ${escaparMd(r.volumen)}` : '';
    const num = r.numero !== undefined ? `(${escaparMd(r.numero)})` : '';
    const pags = r.paginas !== undefined ? `, ${escaparMd(r.paginas)}` : '';
    partes.push(`${escaparMd(r.revista)}${vol}${num}${pags}.`);
  }
  if (r.editorial !== undefined) partes.push(`${escaparMd(r.editorial)}.`);
  if (r.doi !== undefined) partes.push(`https://doi.org/${escaparMd(r.doi)}`);
  return partes.join(' ');
}

// =====================================================================
// Grafo
// =====================================================================

function mdGrafo(g: GrafoExportable, titulo?: string): string {
  const cab = titulo !== undefined ? escaparMd(titulo) : 'Grafo conceptual';
  const out: string[] = [];
  out.push(`# ${cab}`);
  out.push('');
  out.push(`${String(g.nodos.length)} nodos, ${String(g.aristas.length)} aristas`);
  out.push('');
  out.push('```mermaid');
  out.push('graph TD');
  for (const n of g.nodos) {
    // Etiqueta entre comillas: sanitizamos comillas dobles.
    const label = n.label.replace(/"/g, "'");
    out.push(`  ${idMermaid(n.id)}["${label}"]`);
  }
  for (const a of g.aristas) {
    out.push(`  ${idMermaid(a.source)} -->|${a.kind}| ${idMermaid(a.target)}`);
  }
  out.push('```');
  out.push('');
  return `${out.join('\n')}\n`;
}

/**
 * Normaliza un id de concepto para mermaid (admite solo
 * `[A-Za-z0-9_]`). Reemplaza guiones y otros caracteres por `_`.
 */
function idMermaid(id: string): string {
  return id.replace(/[^A-Za-z0-9_]/g, '_');
}

// =====================================================================
// Calendario
// =====================================================================

function mdCalendario(c: CalendarioExportable, titulo?: string): string {
  const cab = titulo !== undefined ? escaparMd(titulo) : 'Calendario';
  const out: string[] = [];
  out.push(`# ${cab}`);
  out.push('');
  out.push(`${String(c.sesiones.length)} sesiones`);
  out.push('');
  out.push('| Fecha | Tipo | Temas | Duración (min) | Resumen |');
  out.push('|---|---|---|---|---|');
  for (const s of c.sesiones) {
    const temas = s.tema_ids.map((t) => escaparMd(t)).join(', ');
    const dur = s.duracion_min !== undefined ? String(s.duracion_min) : '';
    const sum = s.summary !== undefined ? escaparMd(s.summary) : '';
    out.push(`| ${s.fecha} | ${escaparMd(s.kind)} | ${temas} | ${dur} | ${sum} |`);
  }
  out.push('');
  out.push('## YAML exportable');
  out.push('');
  out.push('```yaml');
  // YAML estable (sin floats inesperados, sin alias).
  out.push(YAML.stringify(c, { sortMapEntries: true, lineWidth: 120 }).trimEnd());
  out.push('```');
  out.push('');
  return `${out.join('\n')}\n`;
}
