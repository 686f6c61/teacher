/**
 * @module @uni-686f6c61/teacher-kb/categorize/reordenado-estructural
 *
 * Regla del 60% sobre `section_path` (HU-39, criterio de aceptación
 * "reordenadoEstructural()"). Determinista, sin LLM, una sola pasada.
 *
 * Cuando ≥`umbral` (defecto 0.6) de los chunks de un cluster comparten el
 * mismo prefix de `section_path`, ese cluster se considera "propietario"
 * de ese prefix. Los chunks dispersos en otros clusters que también
 * comparten ese prefix se reasignan al cluster propietario para
 * consolidar la coherencia estructural del corpus.
 *
 * Definición de prefix: primer segmento del `section_path` cuando se
 * separa por `/`. Por ejemplo, `'1/1.1'` y `'1/1.2'` comparten prefix `'1'`.
 *
 * Reglas de desempate y estabilidad:
 *   - Si dos clusters reclaman el mismo prefix (ambos ≥umbral), gana el
 *     que aparece primero por `clusterId` ascendente.
 *   - Los chunks migrados conservan el orden relativo del cluster de
 *     destino: primero los originales, luego los migrados.
 *   - Los chunks sin `section_path` son ignorados (no se cuentan ni se
 *     reasignan).
 *
 */

export interface ChunkConPath {
  readonly chunkId: string;
  readonly sectionPath: string | undefined;
}

export interface ClusterReordenable {
  readonly clusterId: number;
  readonly chunkIds: ReadonlyArray<string>;
}

export interface OpcionesReordenado {
  /** Umbral mínimo de fracción de chunks con el prefix dominante. Defecto 0.6. */
  readonly umbral?: number;
}

const UMBRAL_DEFECTO = 0.6;

/**
 * Devuelve el primer segmento de un `section_path` separado por `/`.
 * Cadenas vacías o `undefined` devuelven `undefined`.
 *
 * @param path - section_path del chunk (puede ser undefined).
 * @returns Primer segmento o undefined.
 */
function prefixDe(path: string | undefined): string | undefined {
  if (path === undefined || path.length === 0) return undefined;
  const idx = path.indexOf('/');
  return idx === -1 ? path : path.slice(0, idx);
}

/**
 * Calcula el prefix dominante de un cluster y su fracción.
 *
 * @param chunkIds - chunkIds del cluster.
 * @param paths - Mapa chunkId -> prefix.
 * @returns Prefix dominante y fracción, o `undefined` si el cluster está vacío
 *          o ningún chunk tiene prefix.
 */
function prefixDominante(
  chunkIds: ReadonlyArray<string>,
  paths: ReadonlyMap<string, string | undefined>,
): { prefix: string; fraccion: number } | undefined {
  if (chunkIds.length === 0) return undefined;
  const conteos = new Map<string, number>();
  for (const cid of chunkIds) {
    const pre = paths.get(cid);
    if (pre === undefined) continue;
    conteos.set(pre, (conteos.get(pre) ?? 0) + 1);
  }
  if (conteos.size === 0) return undefined;
  // Determinismo: orden por (cuenta desc, prefix lex asc).
  let mejor: { prefix: string; cuenta: number } | undefined;
  for (const [prefix, cuenta] of Array.from(conteos.entries()).sort((a, b) => {
    if (a[1] !== b[1]) return b[1] - a[1];
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  })) {
    if (mejor === undefined) mejor = { prefix, cuenta };
  }
  if (mejor === undefined) return undefined;
  return { prefix: mejor.prefix, fraccion: mejor.cuenta / chunkIds.length };
}

/**
 * Aplica la regla del 60% sobre `section_path`: si ≥`umbral` de los chunks
 * de un cluster comparten un mismo prefix, los chunks dispersos en otros
 * clusters con ese mismo prefix se reasignan al cluster propietario.
 *
 * @param clusters - Clusters actuales (lectura). El orden se preserva en la salida.
 * @param chunks - Lista de chunks con `section_path` (lectura).
 * @param opciones - `umbral` opcional (defecto 0.6).
 * @returns Clusters reordenados con la misma forma. Sin mutación de la entrada.
 */
export function reordenadoEstructural(
  clusters: ReadonlyArray<ClusterReordenable>,
  chunks: ReadonlyArray<ChunkConPath>,
  opciones: OpcionesReordenado = {},
): ReadonlyArray<ClusterReordenable> {
  const umbral = opciones.umbral ?? UMBRAL_DEFECTO;

  // Mapa chunkId -> prefix (undefined si no tiene section_path).
  const paths = new Map<string, string | undefined>();
  for (const c of chunks) {
    paths.set(c.chunkId, prefixDe(c.sectionPath));
  }

  // Calcular propietario por prefix. Orden por clusterId ASC para desempate.
  const propietarioPorPrefix = new Map<string, number>();
  const clustersOrdenadosPorId = [...clusters].sort((a, b) => a.clusterId - b.clusterId);
  for (const cl of clustersOrdenadosPorId) {
    const dom = prefixDominante(cl.chunkIds, paths);
    if (dom === undefined) continue;
    if (dom.fraccion + 1e-9 >= umbral && !propietarioPorPrefix.has(dom.prefix)) {
      propietarioPorPrefix.set(dom.prefix, cl.clusterId);
    }
  }

  if (propietarioPorPrefix.size === 0) {
    // Nada que reordenar: devolvemos la entrada con la misma forma estructural.
    return clusters.map((c) => ({ clusterId: c.clusterId, chunkIds: [...c.chunkIds] }));
  }

  // Una sola pasada: para cada chunk, decidir si migra.
  // Conservamos el orden estable: en cada cluster destino, primero los originales,
  // luego los migrados (en el orden de aparición dentro del cluster origen).
  const originales = new Map<number, string[]>();
  const migrados = new Map<number, string[]>();
  for (const cl of clusters) {
    originales.set(cl.clusterId, []);
    migrados.set(cl.clusterId, []);
  }

  for (const cl of clusters) {
    for (const cid of cl.chunkIds) {
      const pre = paths.get(cid);
      const destino = pre === undefined ? undefined : propietarioPorPrefix.get(pre);
      if (destino === undefined || destino === cl.clusterId) {
        originales.get(cl.clusterId)?.push(cid);
      } else {
        migrados.get(destino)?.push(cid);
      }
    }
  }

  return clusters.map((cl) => ({
    clusterId: cl.clusterId,
    chunkIds: [...(originales.get(cl.clusterId) ?? []), ...(migrados.get(cl.clusterId) ?? [])],
  }));
}
