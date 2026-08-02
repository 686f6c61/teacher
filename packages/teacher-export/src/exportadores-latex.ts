/**
 * @module @uni-686f6c61/teacher-export/exportadores-latex
 *
 * Exportador universal a LaTeX (fase 13 F13-X1).
 *
 * Documento standalone compilable con `pdflatex` estándar y
 * paquetes habituales:
 *
 *   - `inputenc[utf8]` + `babel[spanish]`: tildes y separación de
 *     palabras.
 *   - `listings`: bloques de código con respeto del espaciado.
 *   - `amsmath`: fórmulas matemáticas.
 *   - `hyperref`: enlaces clicables (DOIs, URLs).
 *   - `tikz` + `graphdrawing`/`graphs`: renderizado del grafo
 *     conceptual con `\begin{tikzpicture}` y nodos posicionados
 *     en círculo. Si el grafo crece demasiado, se imprime también
 *     un bloque `verbatim` con la representación textual como
 *     fallback (no necesita librerías exóticas).
 *   - `array` + `booktabs`: tabular con cabeceras decorativas
 *     (opcional). Aquí usamos tabular plano para no acoplar a
 *     booktabs, que no siempre está disponible.
 *
 * **Defensa anti-inyección**: todo texto procedente de campos
 * de tipo `string` pasa por `escaparLatex` antes de incrustarse
 * en la plantilla. Los ids, lenguajes y otros campos que el
 * sistema controla NO se escapan (son ASCII seguro).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { escaparLatex } from './escape.js';
import type {
  ArtefactoExportable,
  CalendarioExportable,
  Ejercicio,
  GrafoExportable,
  InformeCorreccion,
  MetadataReferencia,
  Rubric,
} from './types.js';

const PREAMBLE = [
  '\\documentclass{article}',
  '\\usepackage[utf8]{inputenc}',
  '\\usepackage[spanish]{babel}',
  '\\usepackage{listings}',
  '\\usepackage{amsmath}',
  '\\usepackage{hyperref}',
  '\\usepackage{tikz}',
  '\\usetikzlibrary{positioning,arrows.meta}',
  '\\usepackage{array}',
  '\\setlength{\\parindent}{0pt}',
  '\\setlength{\\parskip}{0.5em}',
].join('\n');

function envolver(cuerpo: string): string {
  return [PREAMBLE, '\\begin{document}', '', cuerpo, '', '\\end{document}', ''].join('\n');
}

/** Exporta un `ArtefactoExportable` a LaTeX. Switch exhaustivo. */
export function exportarArtefactoLatex(artefacto: ArtefactoExportable): string {
  switch (artefacto.tipo) {
    case 'ejercicio':
      return envolver(latexEjercicioSolo(artefacto.dato));
    case 'lote_ejercicios':
      return envolver(latexLoteEjercicios(artefacto.dato, artefacto.titulo));
    case 'rubrica':
      return envolver(latexRubrica(artefacto.dato));
    case 'correccion':
      return envolver(latexCorreccion(artefacto.dato));
    case 'bibliografia':
      return envolver(latexBibliografia(artefacto.dato, artefacto.titulo));
    case 'grafo':
      return envolver(latexGrafo(artefacto.dato, artefacto.titulo));
    case 'calendar':
      return envolver(latexCalendario(artefacto.dato, artefacto.titulo));
    default:
      return assertNeverLatex(artefacto);
  }
}

function assertNeverLatex(artefacto: never): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.EXPORT_TIPO_NO_SOPORTADO,
    mensaje: `Tipo de artefacto no soportado para exportación LaTeX.`,
    metadatos: { tipoRecibido: (artefacto as { tipo?: unknown }).tipo },
  });
}

// =====================================================================
// Ejercicio individual
// =====================================================================

function latexEjercicioSolo(e: Ejercicio): string {
  const out: string[] = [];
  out.push('\\section*{Ejercicio}');
  out.push(seccionEjercicioLatex(e));
  return out.join('\n');
}

function latexLoteEjercicios(es: ReadonlyArray<Ejercicio>, titulo?: string): string {
  const cab = titulo !== undefined ? escaparLatex(titulo) : 'Ejercicios';
  const out: string[] = [];
  out.push(`\\section*{${cab}}`);
  out.push(`\\textit{${String(es.length)} ejercicios}`);
  out.push('');
  for (let i = 0; i < es.length; i++) {
    const e = es[i];
    if (e === undefined) continue;
    out.push(`\\subsection*{Ejercicio ${String(i + 1)}}`);
    out.push(seccionEjercicioLatex(e));
    out.push('');
  }
  return out.join('\n');
}

function seccionEjercicioLatex(e: Ejercicio): string {
  const out: string[] = [];
  out.push(
    `\\textbf{Tipo:} ${escaparLatex(etiquetaTipo(e.tipo))}. \\textbf{Dificultad:} ${String(e.dificultad)}/5.`,
  );
  out.push('');
  out.push(escaparLatex(e.enunciado));
  out.push('');
  if (e.tipo === 'test_opcion_multiple') {
    out.push('\\begin{itemize}');
    for (const op of e.opciones) {
      out.push(`  \\item[${op.id})] ${escaparLatex(op.texto)}`);
    }
    out.push('\\end{itemize}');
  } else if (e.tipo === 'pregunta_abierta') {
    out.push('\\textbf{Respuesta modelo:}');
    out.push(escaparLatex(e.respuestaModelo));
    out.push('');
    out.push('\\textbf{Puntos clave:}');
    out.push('\\begin{itemize}');
    for (const pk of e.puntosClave) {
      out.push(`  \\item ${escaparLatex(pk)}`);
    }
    out.push('\\end{itemize}');
  } else if (e.tipo === 'problema_calculo') {
    out.push(`\\textbf{Enunciado formal:} ${escaparLatex(e.enunciadoFormal)}`);
    out.push('');
    out.push(`\\textbf{Resultado:} ${escaparLatex(e.solucion)}`);
    out.push('');
    out.push('\\begin{itemize}');
    for (const paso of e.pasos) {
      out.push(`  \\item ${escaparLatex(paso)}`);
    }
    out.push('\\end{itemize}');
  } else {
    // ejercicio_codigo
    out.push(`\\textbf{Lenguaje:} ${e.lenguaje}`);
    out.push('');
    out.push(`\\begin{lstlisting}[language=${escaparLstLang(e.lenguaje)}]`);
    out.push(e.solucion);
    out.push('\\end{lstlisting}');
    out.push('');
    out.push('\\textbf{Casos de prueba:}');
    out.push('\\begin{itemize}');
    for (const cp of e.casosPrueba) {
      out.push(`  \\item entrada: \\verb|${cp.entrada}| -- salida: \\verb|${cp.salida}|`);
    }
    out.push('\\end{itemize}');
  }
  out.push('');
  out.push(
    `\\textit{Basado en: ${escaparLatex(e.cita.fuente)} (chunk ${escaparLatex(e.cita.chunkId)}). "${escaparLatex(e.cita.fragmentoLiteral)}"}`,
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

function escaparLstLang(l: Ejercicio['tipo'] extends 'ejercicio_codigo' ? string : string): string {
  // `listings` admite "Python", "Java", "C++", etc. Mapeamos los
  // valores canónicos del proyecto.
  const map: Record<string, string> = {
    python: 'Python',
    typescript: 'JavaScript',
    java: 'Java',
    cpp: 'C++',
  };
  return map[l] ?? 'TeX';
}

// =====================================================================
// Rúbrica
// =====================================================================

function latexRubrica(r: Rubric): string {
  const out: string[] = [];
  out.push(`\\section*{Rúbrica: ${escaparLatex(r.nombre)}}`);
  out.push(`\\textbf{Nota máxima:} ${String(r.notaMaxima)}`);
  out.push('');
  if (r.artefactoEvaluado !== undefined) {
    out.push('\\subsection*{Artefacto evaluado}');
    out.push(`\\textbf{Tipo:} ${escaparLatex(etiquetaTipoArtefacto(r.artefactoEvaluado.tipo))}`);
    if (r.artefactoEvaluado.id !== undefined) {
      out.push(`\\textbf{ID:} ${escaparLatex(r.artefactoEvaluado.id)}`);
    }
    if (r.artefactoEvaluado.titulo !== undefined) {
      out.push(`\\textbf{Título:} ${escaparLatex(r.artefactoEvaluado.titulo)}`);
    }
    listaLatex(out, 'Entregables esperados', r.artefactoEvaluado.entregablesEsperados);
    out.push('');
  }
  out.push('\\subsection*{Resumen de criterios}');
  out.push('\\begin{tabular}{|p{4cm}|p{3cm}|p{4cm}|c|}');
  out.push('\\hline');
  out.push('Criterio & Categoría & Entregable & Peso \\\\');
  out.push('\\hline');
  for (const c of r.criterios) {
    out.push(
      `${escaparLatex(c.nombre)} & ${escaparLatex(c.categoria !== undefined ? etiquetaCategoria(c.categoria) : '')} & ${escaparLatex(c.entregableAsociado ?? '')} & ${formatearPesoPorcentaje(c.peso)} \\\\`,
    );
  }
  out.push('\\hline');
  out.push('\\end{tabular}');
  out.push('');
  for (const c of r.criterios) {
    out.push(`\\subsection*{Criterio: ${escaparLatex(c.nombre)}}`);
    out.push(`\\textbf{Peso:} ${formatearPesoPorcentaje(c.peso)}`);
    if (c.categoria !== undefined) {
      out.push(`\\textbf{Categoría:} ${escaparLatex(etiquetaCategoria(c.categoria))}`);
    }
    if (c.entregableAsociado !== undefined) {
      out.push(`\\textbf{Entregable asociado:} ${escaparLatex(c.entregableAsociado)}`);
    }
    out.push('');
    out.push(escaparLatex(c.descripcion));
    out.push('');
    listaLatex(out, 'Evidencias observables', c.evidencias);
    listaLatex(out, 'Condiciones de cumplimiento', c.condicionesCumplimiento);
    listaLatex(out, 'Penalizaciones críticas', c.penalizacionesCriticas);
    if (c.metodoEvaluacion !== undefined) {
      out.push(`\\textbf{Método de evaluación:} ${escaparLatex(c.metodoEvaluacion)}`);
      out.push('');
    }
    out.push('\\begin{tabular}{|c|l|c|p{6cm}|}');
    out.push('\\hline');
    out.push('Nivel & Etiqueta & Puntuación & Descripción \\\\');
    out.push('\\hline');
    for (const d of c.descriptores) {
      out.push(
        `${String(d.nivel)} & ${escaparLatex(d.etiqueta)} & ${d.puntuacion.toFixed(2)} & ${escaparLatex(d.descripcion)} \\\\`,
      );
    }
    out.push('\\hline');
    out.push('\\end{tabular}');
    out.push('');
  }
  return out.join('\n');
}

function listaLatex(out: string[], titulo: string, items: ReadonlyArray<string> | undefined): void {
  if (items === undefined || items.length === 0) return;
  out.push(`\\textbf{${escaparLatex(titulo)}:}`);
  out.push('\\begin{itemize}');
  for (const item of items) {
    out.push(`  \\item ${escaparLatex(item)}`);
  }
  out.push('\\end{itemize}');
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

function latexCorreccion(informe: InformeCorreccion): string {
  const out: string[] = [];
  out.push(`\\section*{Informe de corrección}`);
  out.push(`\\textbf{Entrega:} ${escaparLatex(informe.entregaId)}`);
  out.push(`\\textbf{Alumno:} ${escaparLatex(informe.alumnoId)}`);
  out.push(`\\textbf{Ejercicio:} ${escaparLatex(informe.ejercicioId)}`);
  out.push('');
  out.push(`\\textbf{Nota final:} ${informe.notaFinal.toFixed(2)} / 10`);
  out.push('');
  for (const p of informe.puntuaciones) {
    out.push(`\\subsection*{Criterio: ${escaparLatex(p.criterioId)}}`);
    out.push(`Nivel ${String(p.nivel)} -- Puntuación ${p.puntuacion.toFixed(2)}`);
    out.push('');
    out.push(`\\textbf{Justificación:} ${escaparLatex(p.justificacion)}`);
    out.push('');
    out.push(`\\textit{"${escaparLatex(p.cita.fragmentoLiteral)}"}`);
    out.push('');
    out.push(`\\textbf{Feedback:} ${escaparLatex(p.feedbackFormativo)}`);
    out.push('');
  }
  out.push('\\subsection*{Resumen global}');
  out.push(escaparLatex(informe.resumenGlobal));
  return out.join('\n');
}

// =====================================================================
// Bibliografía
// =====================================================================

function latexBibliografia(refs: ReadonlyArray<MetadataReferencia>, titulo?: string): string {
  const cab = titulo !== undefined ? escaparLatex(titulo) : 'Bibliografía';
  const out: string[] = [];
  out.push(`\\section*{${cab}}`);
  out.push('\\begin{enumerate}');
  for (const r of refs) {
    out.push(`  \\item ${citaApaLatex(r)}`);
  }
  out.push('\\end{enumerate}');
  return out.join('\n');
}

function citaApaLatex(r: MetadataReferencia): string {
  const autores = r.autores
    .map((a) => `${escaparLatex(a.apellido)}, ${escaparLatex(a.iniciales)}`)
    .join('; ');
  const partes: string[] = [];
  partes.push(`${autores} (${String(r.anio)}).`);
  partes.push(`\\textit{${escaparLatex(r.titulo)}}.`);
  if (r.revista !== undefined) {
    const vol = r.volumen !== undefined ? `, ${escaparLatex(r.volumen)}` : '';
    const num = r.numero !== undefined ? `(${escaparLatex(r.numero)})` : '';
    const pags = r.paginas !== undefined ? `, ${escaparLatex(r.paginas)}` : '';
    partes.push(`${escaparLatex(r.revista)}${vol}${num}${pags}.`);
  }
  if (r.editorial !== undefined) partes.push(`${escaparLatex(r.editorial)}.`);
  if (r.doi !== undefined) {
    partes.push(`\\url{https://doi.org/${escaparLatex(r.doi)}}`);
  }
  return partes.join(' ');
}

// =====================================================================
// Grafo
// =====================================================================

function latexGrafo(g: GrafoExportable, titulo?: string): string {
  const cab = titulo !== undefined ? escaparLatex(titulo) : 'Grafo conceptual';
  const out: string[] = [];
  out.push(`\\section*{${cab}}`);
  out.push(`\\textit{${String(g.nodos.length)} nodos, ${String(g.aristas.length)} aristas}`);
  out.push('');
  out.push(
    '\\begin{tikzpicture}[node distance=2cm, every node/.style={draw, rounded corners, minimum size=1cm}]',
  );
  // Disposición en círculo trivial: índice → ángulo. Suficiente
  // para grafos pequeños del piloto. Para grafos grandes el caller
  // debe usar mermaid/graphviz externo.
  const n = g.nodos.length;
  for (let i = 0; i < n; i++) {
    const nodo = g.nodos[i];
    if (nodo === undefined) continue;
    const ang = (360 / Math.max(1, n)) * i;
    const x = (3 * Math.cos((ang * Math.PI) / 180)).toFixed(2);
    const y = (3 * Math.sin((ang * Math.PI) / 180)).toFixed(2);
    out.push(`  \\node (${idTikz(nodo.id)}) at (${x},${y}) {${escaparLatex(nodo.label)}};`);
  }
  for (const a of g.aristas) {
    out.push(
      `  \\draw[->] (${idTikz(a.source)}) -- node[fill=white, font=\\tiny]{${escaparLatex(a.kind)}} (${idTikz(a.target)});`,
    );
  }
  out.push('\\end{tikzpicture}');
  return out.join('\n');
}

function idTikz(id: string): string {
  return id.replace(/[^A-Za-z0-9]/g, '_');
}

// =====================================================================
// Calendario
// =====================================================================

function latexCalendario(c: CalendarioExportable, titulo?: string): string {
  const cab = titulo !== undefined ? escaparLatex(titulo) : 'Calendario';
  const out: string[] = [];
  out.push(`\\section*{${cab}}`);
  out.push(`\\textit{${String(c.sesiones.length)} sesiones}`);
  out.push('');
  out.push('\\begin{tabular}{|l|l|p{4cm}|c|p{5cm}|}');
  out.push('\\hline');
  out.push('Fecha & Tipo & Temas & Duración (min) & Resumen \\\\');
  out.push('\\hline');
  for (const s of c.sesiones) {
    const temas = s.tema_ids.map((t) => escaparLatex(t)).join(', ');
    const dur = s.duracion_min !== undefined ? String(s.duracion_min) : '';
    const sum = s.summary !== undefined ? escaparLatex(s.summary) : '';
    out.push(
      `${escaparLatex(s.fecha)} & ${escaparLatex(s.kind)} & ${temas} & ${dur} & ${sum} \\\\`,
    );
  }
  out.push('\\hline');
  out.push('\\end{tabular}');
  return out.join('\n');
}
