/**
 * @module @uni-686f6c61/teacher-generation/exportador-md
 *
 * Exporta una lista de `Ejercicio` a Markdown imprimible (fase 11
 * F11-G1). Salida apta para PDF (pandoc), preview en VSCode o
 * impresión directa.
 *
 * Formato:
 *   - `# Ejercicios — <asignatura>` (cabecera opcional).
 *   - `N ejercicios` (conteo).
 *   - Por cada ejercicio: `## Ejercicio K`, tipo, dificultad,
 *     enunciado, contenido específico, **cita verificable al pie**.
 *   - Respuesta oculta tras `<details>` para no estropear el formato
 *     impreso del enunciado.
 */

import type {
  CasoPrueba,
  Ejercicio,
  EjercicioCodigo,
  EjercicioOpcionMultiple,
  EjercicioPreguntaAbierta,
  EjercicioProblemaCalculo,
  TipoEjercicio,
} from './types.js';

const ETIQUETA_TIPO: Readonly<Record<TipoEjercicio, string>> = {
  test_opcion_multiple: 'test de opción única',
  pregunta_abierta: 'pregunta abierta',
  problema_calculo: 'problema de cálculo',
  ejercicio_codigo: 'ejercicio aplicado',
};

export interface OpcionesExportador {
  /** Si se pasa, va en la cabecera como "# Ejercicios — <titulo>". */
  readonly tituloAsignatura?: string;
}

export function exportarEjerciciosMd(
  ejercicios: ReadonlyArray<Ejercicio>,
  opciones: OpcionesExportador = {},
): string {
  const partes: string[] = [];
  const titulo = opciones.tituloAsignatura ?? '';
  partes.push(`# Ejercicios${titulo !== '' ? ` — ${titulo}` : ''}`);
  partes.push('');
  const total = ejercicios.length;
  const palabra = total === 1 ? '1 ejercicio' : `${String(total)} ejercicios`;
  partes.push(`_${palabra}._`);
  partes.push('');
  for (let i = 0; i < ejercicios.length; i++) {
    const e = ejercicios[i];
    if (e === undefined) continue;
    partes.push(seccionEjercicio(e, i + 1));
    partes.push('');
  }
  return partes.join('\n');
}

function seccionEjercicio(e: Ejercicio, numero: number): string {
  const lineas: string[] = [];
  lineas.push(`## Ejercicio ${String(numero)}`);
  lineas.push('');
  lineas.push(
    `**Tipo:** ${ETIQUETA_TIPO[e.tipo]}.  **Dificultad:** ${etiquetaDificultad(e.dificultad)} (${String(e.dificultad)}/5).`,
  );
  lineas.push('');
  lineas.push(textoDocente(e.enunciado));
  lineas.push('');
  switch (e.tipo) {
    case 'test_opcion_multiple':
      lineas.push(seccionOpcionMultiple(e));
      break;
    case 'pregunta_abierta':
      lineas.push(seccionPreguntaAbierta(e));
      break;
    case 'problema_calculo':
      lineas.push(seccionProblemaCalculo(e));
      break;
    case 'ejercicio_codigo':
      lineas.push(seccionCodigo(e));
      break;
  }
  lineas.push('');
  lineas.push(`> **Referencia del temario:** ${e.cita.fuente}.`);
  lineas.push(`> Fragmento literal: ${citaLiteralCompleta(textoDocente(e.cita.fragmentoLiteral))}`);
  return lineas.join('\n');
}

function etiquetaDificultad(dificultad: Ejercicio['dificultad']): string {
  if (dificultad <= 2) return 'Fácil universitario';
  if (dificultad === 3) return 'Medio universitario';
  return 'Difícil universitario';
}

function seccionOpcionMultiple(e: EjercicioOpcionMultiple): string {
  const out: string[] = [];
  for (const op of e.opciones) {
    out.push(`- ${op.id}) ${textoDocente(op.texto)}`);
  }
  out.push('');
  const correcta = e.opciones.find((o) => o.correcta);
  if (correcta !== undefined) {
    out.push('<details>');
    out.push('<summary>Respuesta correcta</summary>');
    out.push('');
    const explicacion =
      correcta.explicacion !== undefined ? ` — ${textoDocente(correcta.explicacion)}` : '';
    out.push(`**${correcta.id}**: ${textoDocente(correcta.texto)}${explicacion}`);
    out.push('');
    out.push(`**Localización en el temario:** ${textoDocente(e.cita.fuente)}.`);
    out.push('</details>');
  }
  return out.join('\n');
}

function seccionPreguntaAbierta(e: EjercicioPreguntaAbierta): string {
  const out: string[] = [];
  out.push('**Puntos clave para la corrección:**');
  out.push('');
  for (const p of e.puntosClave) {
    out.push(`- ${textoDocente(p)}`);
  }
  out.push('');
  out.push('<details>');
  out.push('<summary>Respuesta modelo</summary>');
  out.push('');
  out.push(textoDocente(e.respuestaModelo));
  out.push('</details>');
  return out.join('\n');
}

function seccionProblemaCalculo(e: EjercicioProblemaCalculo): string {
  const out: string[] = [];
  out.push('**Formalización:**');
  out.push('');
  out.push(textoDocente(e.enunciadoFormal));
  out.push('');
  out.push('<details>');
  out.push('<summary>Solución</summary>');
  out.push('');
  out.push(`**Resultado:** ${textoDocente(e.solucion)}`);
  out.push('');
  out.push('**Pasos:**');
  out.push('');
  for (let i = 0; i < e.pasos.length; i++) {
    out.push(`${String(i + 1)}. ${textoDocente(e.pasos[i] ?? '')}`);
  }
  out.push('</details>');
  return out.join('\n');
}

function seccionCodigo(e: EjercicioCodigo): string {
  const out: string[] = [];
  out.push(`**Lenguaje:** \`${e.lenguaje}\``);
  out.push('');
  if (e.codigoInicial !== undefined) {
    out.push('**Código inicial:**');
    out.push('');
    out.push(`\`\`\`${e.lenguaje}`);
    out.push(e.codigoInicial);
    out.push('```');
    out.push('');
  }
  out.push('**Casos de prueba:**');
  out.push('');
  out.push('| Entrada | Salida esperada |');
  out.push('|---|---|');
  for (const cp of e.casosPrueba) {
    out.push(`| \`${escapeTabla(cp.entrada)}\` | \`${escapeTabla(cp.salida)}\` |`);
  }
  out.push('');
  out.push('<details>');
  out.push('<summary>Solución</summary>');
  out.push('');
  out.push(`\`\`\`${e.lenguaje}`);
  out.push(e.solucion);
  out.push('```');
  out.push('</details>');
  return out.join('\n');
}

function escapeTabla(s: string): string {
  // Markdown: `|` rompe celdas; escapamos.
  return s.replace(/\|/g, '\\|');
}

function citaLiteralCompleta(s: string): string {
  return `"${s}"`;
}

function textoDocente(s: string): string {
  let out = s;
  for (let i = 0; i < 4; i++) {
    out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
    out = out.replace(/\\binom\{([^{}]+)\}\{([^{}]+)\}/g, 'C($1,$2)');
  }
  return out
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\log_2\\left\(([^)]*)\\right\)/g, 'log2($1)')
    .replace(/\\log_2/g, 'log₂')
    .replace(/\\text\{([^{}]+)\}/g, '$1')
    .replace(/\\prod_\{([^{}]+)\}\^\{([^{}]+)\}/g, 'Π[$1..$2]')
    .replace(/\\left\(/g, '(')
    .replace(/\\right\)/g, ')')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\sum_\{([^{}]+)\}\^\{([^{}]+)\}/g, 'Σ[$1..$2]')
    .replace(/\\arg\\max/g, 'arg max')
    .replace(/\\max/g, 'max')
    .replace(/\\min/g, 'min')
    .replace(/\\geq/g, '≥')
    .replace(/\\leq/g, '≤')
    .replace(/\\in/g, '∈')
    .replace(/\\pmod/g, 'mod')
    .replace(/\\,/g, ' ')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\/g, '')
    .replace(/\bchunk\s+fuente\b/giu, 'fragmento fuente')
    .replace(/\bchunk\s+citado\b/giu, 'fragmento citado')
    .replace(/\bchunks\b/giu, 'fragmentos del temario')
    .replace(/\bchunk\b/giu, 'fragmento del temario')
    .replace(/\bsrc_[a-z0-9_:-]+\b/giu, 'referencia técnica interna')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Re-export del tipo `CasoPrueba` por conveniencia para snapshots
// de tests que comparen estructuras (no se usa en la API pública).
export type { CasoPrueba };
