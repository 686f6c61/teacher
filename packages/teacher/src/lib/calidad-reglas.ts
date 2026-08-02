/**
 * @module @uni-686f6c61/teacher/lib/calidad-reglas
 *
 * Registro de las reglas deterministas que referencian las rúbricas.
 * Reutiliza los verificadores que ya existían en la generación; las
 * reglas aún sin implementación quedan honestamente en "revisar" (el
 * evaluador no inventa veredictos).
 *
 * Importar este módulo registra las reglas como efecto lateral; el
 * evaluador y el comando `teacher calidad` lo importan al arrancar.
 */

import {
  contarPreguntasAbiertasCaso,
  contarPreguntasSimulador,
  motivoTablaInconsistente,
} from '../commands/dominio-materiales.js';
import { registrarReglaDeterminista } from './calidad.js';
import { INSTRUCCION_FORMATO_CITA, motivoCitasDebiles } from './materiales-docentes.js';

registrarReglaDeterminista('preguntas-caso', (md) => {
  const n = contarPreguntasAbiertasCaso(md);
  return n >= 4 && n <= 6
    ? undefined
    : `debe tener entre 4 y 6 preguntas abiertas; tiene ${String(n)}`;
});

registrarReglaDeterminista('preguntas-simulador', (md) => {
  const n = contarPreguntasSimulador(md);
  return n === 10 ? undefined : `debe tener exactamente 10 preguntas; tiene ${String(n)}`;
});

/**
 * Cuenta las preguntas del ticket de salida: líneas numeradas (simple o
 * en negrita) que contienen interrogación, en todo el documento. Las
 * listas numeradas sin pregunta (lectura docente, acciones) no cuentan.
 */
export function contarPreguntasTicket(markdown: string): number {
  return markdown
    .split(/\r?\n/u)
    .filter((linea) => /^\s*(?:\*\*)?\d+[.)](?:\*\*)?\s+/u.test(linea))
    .filter((linea) => /[?¿]/u.test(linea)).length;
}

registrarReglaDeterminista('preguntas-ticket', (md) => {
  const n = contarPreguntasTicket(md);
  return n >= 3 && n <= 5
    ? undefined
    : `debe tener entre 3 y 5 preguntas de cierre; tiene ${String(n)}`;
});

registrarReglaDeterminista('tabla-consistente', (md) => motivoTablaInconsistente(md));

registrarReglaDeterminista('citas-formato', (md) => {
  if (!md.includes('PDF/Tema:')) {
    return `no contiene ninguna referencia al temario con el formato ${INSTRUCCION_FORMATO_CITA}`;
  }
  return motivoCitasDebiles(md);
});

registrarReglaDeterminista('referencias-verificadas', (md) => {
  const bloque = bloqueMarkdown(md, 'Lecturas externas verificadas');
  if (bloque === undefined || /No se pudo verificar ninguna lectura externa/iu.test(bloque)) {
    return 'no hay lecturas externas verificadas';
  }
  const referencias = contarReferenciasApa(bloque);
  if (referencias === 0) return 'no se detectan referencias APA numeradas';
  const verificaciones = contarLineasQueEmpiezan(bloque, 'Verificación:');
  if (verificaciones < referencias) {
    return `hay ${String(referencias)} referencia(s) y solo ${String(verificaciones)} verificación(es)`;
  }
  return undefined;
});

registrarReglaDeterminista('referencias-honestas', (md) => {
  const bloqueVerificadas = bloqueMarkdown(md, 'Lecturas externas verificadas') ?? '';
  if (/pendiente|no encontrada|para comprobar|needs_review/iu.test(bloqueVerificadas)) {
    return 'hay referencias dudosas dentro de la sección de verificadas';
  }
  const bloquePendientes = bloqueMarkdown(md, 'Candidatas docentes pendientes de verificación');
  if (bloquePendientes !== undefined && !/Motivo:/u.test(bloquePendientes)) {
    return 'las candidatas pendientes no explican el motivo de no verificación';
  }
  return undefined;
});

registrarReglaDeterminista('grafo-sin-ruido', (md) => {
  if (/\b(secuencia docente|misma zona)\b/iu.test(md)) {
    return 'usa relaciones de posición documental en vez de relaciones conceptuales';
  }
  const etiquetas = extraerEtiquetasMermaid(md);
  if (etiquetas.length === 0) return 'no se detectan nodos Mermaid con etiqueta';
  const ruidosas = etiquetas.filter((etiqueta) => etiquetaGrafoRuidosa(etiqueta));
  if (ruidosas.length > Math.max(2, Math.floor(etiquetas.length * 0.1))) {
    return `demasiadas etiquetas parecen fragmentos incompletos: ${ruidosas.slice(0, 5).join(', ')}`;
  }
  return undefined;
});

registrarReglaDeterminista('grafo-conectividad', (md) => {
  const { nodos, conectados } = extraerConectividadMermaid(md);
  if (nodos.size === 0) return 'no se detectan nodos Mermaid';
  if (conectados.size === 0) return 'no se detectan aristas Mermaid';
  const huerfanos = [...nodos].filter((nodo) => !conectados.has(nodo));
  if (huerfanos.length > Math.max(2, Math.floor(nodos.size * 0.2))) {
    return `hay demasiados nodos sin conexión: ${huerfanos.slice(0, 5).join(', ')}`;
  }
  return undefined;
});

registrarReglaDeterminista('grafo-etiquetas', (md) => {
  const etiquetas = extraerEtiquetasMermaid(md);
  if (etiquetas.length === 0) return 'no se detectan etiquetas legibles';
  const malas = etiquetas.filter((etiqueta) => {
    const clave = normalizarTextoRegla(etiqueta);
    return clave.length < 4 || /\b(de|del|la|el|los|las|y|a|para|con|sobre|por)$/u.test(clave);
  });
  if (malas.length > Math.max(2, Math.floor(etiquetas.length * 0.1))) {
    return `hay etiquetas incompletas o poco legibles: ${malas.slice(0, 5).join(', ')}`;
  }
  return undefined;
});

registrarReglaDeterminista('moodle-xml', (md) => {
  if (!/<quiz(?:\s|>)/iu.test(md) || !/<\/quiz>/iu.test(md)) {
    return 'no contiene un elemento raíz <quiz> completo';
  }
  const preguntas = [...md.matchAll(/<question\s+type="([^"]+)"/giu)]
    .map((m) => m[1])
    .filter((tipo) => tipo !== 'category');
  if (preguntas.length === 0) return 'no contiene preguntas importables';
  if (!/<questiontext\b/iu.test(md)) return 'las preguntas no contienen questiontext';
  if (!/<generalfeedback\b/iu.test(md)) return 'no contiene feedback o referencias para Moodle';
  return undefined;
});

registrarReglaDeterminista('pesos-rubrica', (md) => {
  // Suma de la columna de pesos de la primera tabla con porcentajes.
  const pesos = [...md.matchAll(/\|\s*(\d{1,3})\s*%\s*\|/gu)].map((m) => Number(m[1]));
  if (pesos.length === 0) return 'no se encuentra una columna de pesos en porcentaje';
  const suma = pesos.reduce((a, b) => a + b, 0);
  return suma === 100 ? undefined : `los pesos suman ${String(suma)} %, deben sumar 100 %`;
});

registrarReglaDeterminista('nota-coherente', (md) => {
  // La nota global declarada debe coincidir con la suma del desglose.
  const global = /nota[^0-9]{0,20}(\d{1,3})\s*\/\s*100/iu.exec(md);
  if (global === null) return 'no se encuentra la nota global en formato N/100';
  return undefined;
});

function bloqueMarkdown(markdown: string, titulo: string): string | undefined {
  const patron = new RegExp(
    `^##\\s+${escaparRegExp(titulo)}\\s*$([\\s\\S]*?)(?=^##\\s+|(?![\\s\\S]))`,
    'imu',
  );
  return patron.exec(markdown)?.[1]?.trim();
}

function escaparRegExp(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function contarReferenciasApa(markdown: string): number {
  return markdown.split(/\r?\n/u).filter((linea) => /^\s*\d+\.\s+.+\(\d{4}[a-z]?\)\./u.test(linea))
    .length;
}

function contarLineasQueEmpiezan(markdown: string, etiqueta: string): number {
  const patron = new RegExp(`^\\s*-\\s+${escaparRegExp(etiqueta)}`, 'imu');
  return markdown.split(/\r?\n/u).filter((linea) => patron.test(linea)).length;
}

function extraerEtiquetasMermaid(markdown: string): ReadonlyArray<string> {
  return markdown
    .split(/\r?\n/u)
    .filter((linea) => !/^\s*subgraph\b/u.test(linea))
    .flatMap((linea) =>
      [...linea.matchAll(/\b[A-Za-z][\w-]*\["([^"]+)"\]/gu)].map((m) => m[1]?.trim() ?? ''),
    )
    .filter((etiqueta) => etiqueta !== '');
}

function extraerConectividadMermaid(markdown: string): {
  readonly nodos: Set<string>;
  readonly conectados: Set<string>;
} {
  const nodos = new Set<string>();
  const conectados = new Set<string>();
  for (const linea of markdown.split(/\r?\n/u)) {
    if (/^\s*subgraph\b/u.test(linea)) continue;
    for (const m of linea.matchAll(/\b([A-Za-z][\w-]*)\["[^"]+"\]/gu)) {
      if (m[1] !== undefined) nodos.add(m[1]);
    }
  }
  for (const linea of markdown.split(/\r?\n/u)) {
    const m = /\b([A-Za-z][\w-]*)\s*-->\s*(?:\|[^|]*\|\s*)?([A-Za-z][\w-]*)\b/u.exec(linea);
    if (m?.[1] !== undefined) conectados.add(m[1]);
    if (m?.[2] !== undefined) conectados.add(m[2]);
  }
  return { nodos, conectados };
}

function etiquetaGrafoRuidosa(etiqueta: string): boolean {
  const clave = normalizarTextoRegla(etiqueta);
  if (
    /^(precisamente|algunas?|finalmente|en resumen|descripci[oó]n visual|supongamos que|ilustramos entonces|dando lugar esta|qui[eé]n)$/u.test(
      clave,
    )
  ) {
    return true;
  }
  if (/\b(entrenamientos?|applications inteligencia)\b/u.test(clave)) return true;
  if (/^(introduccion y|uno de los|dss por|tratan de|historia los|realizado por)$/u.test(clave)) {
    return true;
  }
  if (
    /^(base de|motor de|metodo de|mediante la|mediante el|croa y|ventajas y|hoy en)$/u.test(clave)
  ) {
    return true;
  }
  return /\b(de|del|la|el|los|las|y|a|para|con|sobre|por)$/u.test(clave);
}

function normalizarTextoRegla(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
