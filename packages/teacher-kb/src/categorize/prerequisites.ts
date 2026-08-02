/**
 * @module @uni-686f6c61/teacher-kb/categorize/prerequisites
 *
 * Detección de prerrequisitos entre temas. 100% determinista, sin LLM,
 * sin aleatoriedad.
 *
 * Pipeline por par (a, b):
 *   1. Tokenización: minúsculas, sin puntuación, sin stopwords ES/EN/CA,
 *      tokens de longitud >= 3.
 *   2. TF-IDF sobre el corpus de todos los temas.
 *   3. Términos clave de cada tema: top-K por TF-IDF (K = 20).
 *   4. Overlap = |claves(a) ∩ claves(b)| / |claves(a) ∪ claves(b)|.
 *   5. Retrieval cruzado = fracción de chunks de b que contienen ≥ 1
 *      término clave de a.
 *   6. score = 0.6 * overlap + 0.4 * retrieval_cruzado.
 *   7. kind = score >= 0.7 ? 'hard' : score >= 0.5 ? 'soft' : 'related'.
 *   8. Sólo se emite la arista si score >= umbral.
 *   9. Tras detección, romper ciclos eliminando la arista de menor score
 *      en cada ciclo detectado (DFS).
 *
 */

/** Arista de prerrequisito detectada entre dos temas. */
export interface PrerequisitoDetectado {
  readonly origenTemaId: string;
  readonly prerequisitoTemaId: string;
  readonly kind: 'hard' | 'soft' | 'related';
  readonly score: number;
}

export interface OpcionesDeteccionPrerequisitos {
  readonly temas: ReadonlyArray<{
    readonly id: string;
    readonly textosChunks: ReadonlyArray<string>;
  }>;
  /** Umbral mínimo de score. Defecto 0.4. */
  readonly umbral?: number;
}

const STOPWORDS = new Set<string>([
  // Español
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'de',
  'del',
  'al',
  'a',
  'en',
  'por',
  'para',
  'con',
  'sin',
  'que',
  'qué',
  'cual',
  'cuales',
  'se',
  'es',
  'son',
  'ser',
  'sea',
  'fue',
  'ser',
  'esta',
  'este',
  'estas',
  'estos',
  'esto',
  'eso',
  'aquí',
  'allí',
  'sobre',
  'entre',
  'cuando',
  'donde',
  'como',
  'más',
  'menos',
  'pero',
  'sino',
  'aunque',
  'porque',
  'también',
  'tambien',
  'muy',
  'tan',
  'tanto',
  'cada',
  'todo',
  'toda',
  'todos',
  'todas',
  'otro',
  'otra',
  'otros',
  'otras',
  'mismo',
  'misma',
  'su',
  'sus',
  'mi',
  'mis',
  'tu',
  'tus',
  'nuestro',
  'nuestra',
  // Inglés
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'in',
  'on',
  'at',
  'by',
  'for',
  'with',
  'about',
  'as',
  'to',
  'from',
  'this',
  'that',
  'these',
  'those',
  'and',
  'or',
  'but',
  'not',
  'no',
  // Catalán
  'el',
  'la',
  'els',
  'les',
  'un',
  'una',
  'uns',
  'unes',
  'de',
  'del',
  'al',
  'amb',
  'per',
  'que',
  'i',
  'o',
  'no',
  'sí',
  'es',
  'la',
]);

const REGEX_TOKEN = /[a-záéíóúüñç0-9]+/giu;

function tokenizar(texto: string): ReadonlyArray<string> {
  const tokens: string[] = [];
  const matches = texto.toLowerCase().match(REGEX_TOKEN);
  if (matches === null) return tokens;
  for (const m of matches) {
    if (m.length < 3) continue;
    if (STOPWORDS.has(m)) continue;
    tokens.push(m);
  }
  return tokens;
}

function tfidfCorpus(
  temas: ReadonlyArray<{ id: string; tokens: ReadonlyArray<string> }>,
): Map<string, Map<string, number>> {
  const N = temas.length;
  // Document frequency.
  const df = new Map<string, number>();
  for (const t of temas) {
    const setUnico = new Set(t.tokens);
    for (const tok of setUnico) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  // TF-IDF por tema.
  const out = new Map<string, Map<string, number>>();
  for (const t of temas) {
    const tf = new Map<string, number>();
    for (const tok of t.tokens) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    const totalTokens = t.tokens.length || 1;
    const m = new Map<string, number>();
    for (const [tok, cuenta] of tf.entries()) {
      const idf = Math.log((N + 1) / ((df.get(tok) ?? 0) + 1)) + 1;
      m.set(tok, (cuenta / totalTokens) * idf);
    }
    out.set(t.id, m);
  }
  return out;
}

function topKTerminosClave(tfidf: ReadonlyMap<string, number>, k: number): ReadonlySet<string> {
  const entries = Array.from(tfidf.entries());
  entries.sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  return new Set(entries.slice(0, k).map(([tok]) => tok));
}

function overlapJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  if (union === 0) return 0;
  return inter / union;
}

function retrievalCruzado(chunksB: ReadonlyArray<string>, clavesA: ReadonlySet<string>): number {
  if (chunksB.length === 0 || clavesA.size === 0) return 0;
  let aciertos = 0;
  for (const c of chunksB) {
    const cLow = c.toLowerCase();
    for (const k of clavesA) {
      if (cLow.includes(k)) {
        aciertos += 1;
        break;
      }
    }
  }
  return aciertos / chunksB.length;
}

function clasificarKind(score: number): 'hard' | 'soft' | 'related' {
  if (score >= 0.7) return 'hard';
  if (score >= 0.5) return 'soft';
  return 'related';
}

interface AristaInterna {
  origen: string;
  prereq: string;
  score: number;
}

function romperCiclos(aristas: ReadonlyArray<AristaInterna>): ReadonlyArray<AristaInterna> {
  // Convertir en DAG eliminando la arista de menor score de cada ciclo.
  let aristasActuales = [...aristas];
  let cambios = true;
  while (cambios) {
    cambios = false;
    const adyacencia = new Map<string, Array<{ destino: string; arista: AristaInterna }>>();
    for (const a of aristasActuales) {
      if (!adyacencia.has(a.origen)) adyacencia.set(a.origen, []);
      adyacencia.get(a.origen)?.push({ destino: a.prereq, arista: a });
    }
    // DFS para encontrar un ciclo.
    const visitando = new Set<string>();
    const visitado = new Set<string>();
    const stack: Array<{ nodo: string; aristas: AristaInterna[] }> = [];
    function dfs(n: string, pila: AristaInterna[]): AristaInterna[] | null {
      visitando.add(n);
      const vecinos = adyacencia.get(n) ?? [];
      for (const v of vecinos) {
        const nuevaPila = [...pila, v.arista];
        if (visitando.has(v.destino)) {
          // Ciclo detectado: encontrar las aristas del ciclo (las que cierran el bucle).
          const idxCierre = nuevaPila.findIndex((a) => a.origen === v.destino);
          if (idxCierre !== -1) {
            return nuevaPila.slice(idxCierre);
          }
          return nuevaPila;
        }
        if (!visitado.has(v.destino)) {
          const cic = dfs(v.destino, nuevaPila);
          if (cic !== null) return cic;
        }
      }
      visitando.delete(n);
      visitado.add(n);
      return null;
    }
    for (const inicio of adyacencia.keys()) {
      if (visitado.has(inicio)) continue;
      const ciclo = dfs(inicio, []);
      if (ciclo !== null && ciclo.length > 0) {
        // Eliminar la arista de menor score (tie-break por id).
        let menor = ciclo[0];
        for (const a of ciclo) {
          if (menor === undefined) {
            menor = a;
            continue;
          }
          if (
            a.score < menor.score ||
            (a.score === menor.score && a.origen + a.prereq < menor.origen + menor.prereq)
          ) {
            menor = a;
          }
        }
        aristasActuales = aristasActuales.filter(
          (a) => !(a.origen === menor?.origen && a.prereq === menor.prereq),
        );
        cambios = true;
        break;
      }
    }
    void stack;
  }
  return aristasActuales;
}

/**
 * Detecta prerrequisitos entre temas. Devuelve aristas ordenadas por
 * `(origenTemaId, prerequisitoTemaId)` para determinismo.
 *
 * @param opciones - Temas con sus chunks textuales y umbral opcional.
 * @returns Aristas detectadas (DAG, sin ciclos).
 */
export function detectarPrerequisitos(
  opciones: OpcionesDeteccionPrerequisitos,
): ReadonlyArray<PrerequisitoDetectado> {
  const umbral = opciones.umbral ?? 0.4;
  const temas = opciones.temas;
  if (temas.length < 2) return [];

  const temasTokenizados = temas.map((t) => ({
    id: t.id,
    tokens: t.textosChunks.flatMap((c) => tokenizar(c)),
    chunks: t.textosChunks,
  }));
  const tfidf = tfidfCorpus(temasTokenizados);

  const clavesPorTema = new Map<string, ReadonlySet<string>>();
  for (const t of temasTokenizados) {
    const m = tfidf.get(t.id);
    if (m !== undefined) clavesPorTema.set(t.id, topKTerminosClave(m, 20));
  }

  // Computar pares ordenados (i < j) y emitir una sola arista por par
  // orientada por convención: el tema con más términos compartidos hacia
  // el otro es el origen; si empata, orden lexicográfico para determinismo.
  const aristas: AristaInterna[] = [];
  for (let i = 0; i < temasTokenizados.length; i++) {
    for (let j = i + 1; j < temasTokenizados.length; j++) {
      const ti = temasTokenizados[i];
      const tj = temasTokenizados[j];
      if (ti === undefined || tj === undefined) continue;
      const clavesI = clavesPorTema.get(ti.id) ?? new Set<string>();
      const clavesJ = clavesPorTema.get(tj.id) ?? new Set<string>();
      const overlap = overlapJaccard(clavesI, clavesJ);
      const retIJ = retrievalCruzado(tj.chunks, clavesI);
      const retJI = retrievalCruzado(ti.chunks, clavesJ);
      const retMax = Math.max(retIJ, retJI);
      const score = 0.6 * overlap + 0.4 * retMax;
      if (score < umbral) continue;
      // Orientación: el origen es el tema más específico (menos términos
      // compartidos con el corpus general). Por determinismo y ausencia
      // de mejor heurística, usamos orden lexicográfico ascendente.
      const [origen, prereq] = ti.id < tj.id ? [ti.id, tj.id] : [tj.id, ti.id];
      aristas.push({ origen, prereq, score });
    }
  }

  const sinCiclos = romperCiclos(aristas);
  const ordenadas = [...sinCiclos].sort((a, b) => {
    if (a.origen !== b.origen) return a.origen < b.origen ? -1 : 1;
    return a.prereq < b.prereq ? -1 : 1;
  });

  return ordenadas.map((a) => ({
    origenTemaId: a.origen,
    prerequisitoTemaId: a.prereq,
    kind: clasificarKind(a.score),
    score: a.score,
  }));
}
