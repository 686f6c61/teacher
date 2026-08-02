/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/citation-verify
 *
 * Verificador de citas internas (referencias entre temas/secciones).
 *
 *   - Parser regex de los formatos clasicos:
 *       (ver tema-XX), (vease tema-XX), (vease seccion X.Y),
 *       [tema-XX], (cf. tema-XX), (figura N).
 *   - Lookup contra `StoreCitas` (interface estructural inyectable).
 *   - Reporta tres categorias: resueltas (no devueltas, solo cuenta para
 *     `ok`), no resueltas (la referencia no existe), ambiguas (multiples
 *     matches potenciales para una seccion).
 *
 */

export type TipoCita = 'tema' | 'seccion' | 'figura';

export interface CitaDetectada {
  readonly tipo: TipoCita;
  readonly ref: string;
  /** Posicion 0-based en el texto original donde empieza la cita. */
  readonly posicion: number;
}

export interface CitaAmbigua extends CitaDetectada {
  readonly candidatos: ReadonlyArray<string>;
}

export interface StoreCitas {
  readonly topics: {
    /** `true` si el id existe en la tabla topics. */
    existe(id: string): boolean;
  };
  readonly chunks: {
    /** Devuelve los chunks cuya seccion coincide con el path dado. */
    buscarPorSeccion(path: string): ReadonlyArray<{ readonly id: string }>;
  };
}

export interface ResultadoCitas {
  readonly ok: boolean;
  readonly citasNoResueltas: ReadonlyArray<CitaDetectada>;
  readonly citasAmbiguas: ReadonlyArray<CitaAmbigua>;
}

interface PatronCita {
  readonly tipo: TipoCita;
  readonly regex: RegExp;
  /** Indice del grupo capturado que es la referencia. */
  readonly grupo: number;
}

/**
 * Patrones de busqueda. Cada uno produce capturas independientes para
 * `match.index` y para la referencia limpia. El orden importa: si dos
 * patrones podrian solapar, el mas especifico va primero.
 */
const PATRONES: ReadonlyArray<PatronCita> = [
  // [tema-01], [tema-02] ...
  { tipo: 'tema', regex: /\[(tema-\d+)\]/gi, grupo: 1 },
  // (ver tema-01), (vease tema-02), (cf. tema-03)
  {
    tipo: 'tema',
    regex: /(?:ver|vease|véase|cf\.?)\s+(tema-\d+)/gi,
    grupo: 1,
  },
  // tema-01 a secas (catch-all suave)
  {
    tipo: 'tema',
    regex: /(?<![\p{L}\p{N}_-])(tema-\d+)(?![\p{L}\p{N}_-])/giu,
    grupo: 1,
  },
  // seccion 3.2, sección 4.1.3
  {
    tipo: 'seccion',
    regex: /(?:seccion|sección)\s+(\d+(?:\.\d+){0,3})/gi,
    grupo: 1,
  },
  // figura 1, fig. 3
  { tipo: 'figura', regex: /(?:figura|fig\.?)\s+(\d+)/gi, grupo: 1 },
];

/**
 * Los artefactos pueden contener Mermaid, XML, JSON o ejemplos de consola.
 * En esos bloques aparecen ids internos como `tema-01-nodo`, que no son
 * citas docentes. Conservamos los saltos de linea para que las posiciones
 * sigan siendo razonables en mensajes de diagnóstico.
 */
function quitarBloquesCodigoFenced(texto: string): string {
  return texto.replace(/```[\s\S]*?```/gu, (bloque) => {
    const saltos = bloque.match(/\n/gu)?.length ?? 0;
    return '\n'.repeat(Math.max(1, saltos));
  });
}

/**
 * Recorre todos los patrones contra el texto y devuelve las citas
 * detectadas deduplicadas por (tipo, ref, posicion).
 */
function detectarCitas(texto: string): ReadonlyArray<CitaDetectada> {
  const vistos = new Map<string, CitaDetectada>();
  for (const patron of PATRONES) {
    // Reset lastIndex defensivo: las regex con flag /g comparten estado
    // entre llamadas si se reutiliza el objeto.
    patron.regex.lastIndex = 0;
    let coincidencia: RegExpExecArray | null = patron.regex.exec(texto);
    while (coincidencia !== null) {
      const ref = (coincidencia[patron.grupo] ?? '').toLowerCase();
      if (ref !== '') {
        const clave = `${patron.tipo}|${ref}|${coincidencia.index}`;
        if (!vistos.has(clave)) {
          vistos.set(clave, { tipo: patron.tipo, ref, posicion: coincidencia.index });
        }
      }
      coincidencia = patron.regex.exec(texto);
    }
  }
  // Tras la deduplicacion por posicion exacta, todavia podemos tener
  // dos patrones que capturen la misma cita en posiciones distintas
  // (p. ej. "ver tema-01" matchea tanto el patron `(ver|...) tema-XX`
  // como el catch-all `\btema-\d+\b`). Filtramos: si una cita esta
  // dentro del rango de otra ya existente del mismo tipo y misma ref,
  // descartamos la duplicada.
  const ordenadas = Array.from(vistos.values()).sort((a, b) => a.posicion - b.posicion);
  const final: CitaDetectada[] = [];
  for (const cita of ordenadas) {
    const yaCubierta = final.some(
      (c) =>
        c.tipo === cita.tipo && c.ref === cita.ref && Math.abs(c.posicion - cita.posicion) < 16,
    );
    if (!yaCubierta) final.push(cita);
  }
  return final;
}

/**
 * Verifica las citas internas presentes en un texto contra el `store`.
 *
 * @param texto - Texto del artefacto (Markdown o plano).
 * @param store - Interfaz tipada `StoreCitas` con `topics` y `chunks`.
 * @returns Resultado tipado con `ok`, `citasNoResueltas`, `citasAmbiguas`.
 * @throws TypeError si `texto` no es string.
 */
export function verificarCitas(texto: string, store: StoreCitas): ResultadoCitas {
  if (typeof texto !== 'string') {
    throw new TypeError(`verificarCitas: texto debe ser string, recibido ${typeof texto}`);
  }
  if (texto.length === 0) {
    return { ok: true, citasNoResueltas: [], citasAmbiguas: [] };
  }

  const citas = detectarCitas(quitarBloquesCodigoFenced(texto));
  const noResueltas: CitaDetectada[] = [];
  const ambiguas: CitaAmbigua[] = [];

  for (const cita of citas) {
    if (cita.tipo === 'tema') {
      if (!store.topics.existe(cita.ref)) {
        noResueltas.push(cita);
      }
      continue;
    }
    if (cita.tipo === 'seccion') {
      const chunks = store.chunks.buscarPorSeccion(cita.ref);
      if (chunks.length === 0) {
        noResueltas.push(cita);
      } else if (chunks.length > 4) {
        ambiguas.push({
          ...cita,
          candidatos: chunks.slice(0, 4).map((c) => c.id),
        });
      }
    }
    // Figura: no tenemos un store de figuras; no debe convertir una
    // cita textual válida en KO.
  }

  return {
    ok: noResueltas.length === 0 && ambiguas.length === 0,
    citasNoResueltas: noResueltas,
    citasAmbiguas: ambiguas,
  };
}
