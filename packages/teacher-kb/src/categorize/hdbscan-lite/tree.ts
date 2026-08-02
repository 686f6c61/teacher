/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/tree
 *
 * Árbol condensado + estabilidad (EOM, Excess of Mass) para HDBSCAN-lite.
 *
 * El árbol jerárquico se construye eliminando aristas del MST de mayor
 * mutualReach hacia menor: cada eliminación divide un componente en dos.
 * Si el sub-componente resultante tiene `< minClusterSize` puntos, no es
 * un cluster verdadero; se considera "ruido" y los miembros se descartan
 * en esa rama (semántica HDBSCAN clásica).
 *
 * Estabilidad EOM de un cluster C: suma sobre sus puntos p de
 *   (lambda_p_se_va - lambda_C_nace)
 * donde lambda = 1/mutualReach y "se va" significa el momento (inverso de
 * distancia) en que el punto deja de pertenecer al cluster (porque cae a
 * ruido o el cluster se divide).
 *
 * Para clusters pequeños y deterministas, esta implementación pragmática
 * cubre los requisitos del PRD: clusters extraídos por EOM con
 * minClusterSize, determinismo bit a bit con seed=42.
 *
 * @see Campello, Moulavi, Sander (2013), HDBSCAN paper.
 */

import type { AristaMst } from './mst.js';

/** Nodo del árbol condensado: un cluster que existió durante un rango de lambda. */
export interface NodoArbolCondensado {
  /** Identificador único del nodo (0 = raíz). */
  readonly id: number;
  /** Identificador del nodo padre, o undefined si es la raíz. */
  readonly padreId: number | undefined;
  /** Índices de los puntos que pertenecen a este cluster. */
  readonly miembros: ReadonlyArray<number>;
  /** Valor lambda en el que nace este cluster (al separarse del padre). */
  readonly lambdaNacimiento: number;
  /** Valor lambda en el que el cluster muere (se divide o se queda en ruido). */
  readonly lambdaMuerte: number;
}

interface ComponenteActivo {
  readonly nodoId: number;
  readonly miembros: ReadonlyArray<number>;
  readonly lambdaNacimiento: number;
}

/**
 * Construye el árbol condensado a partir del MST.
 *
 * Procesa las aristas del MST en orden descendente de mutualReach (de la
 * más débil a la más fuerte). Cada eliminación divide un componente en
 * dos: si el sub-componente tiene `>= minClusterSize`, se promociona a
 * nodo hijo; si no, sus miembros se contabilizan como "ruido" en la
 * estabilidad del padre.
 *
 * @param mst - MST devuelto por `kruskalMst`.
 * @param n - Número total de puntos.
 * @param minClusterSize - Tamaño mínimo de cluster válido.
 * @returns Lista de nodos del árbol condensado.
 */
export function arbolCondensado(
  mst: ReadonlyArray<AristaMst>,
  n: number,
  minClusterSize: number,
): ReadonlyArray<NodoArbolCondensado> {
  if (n === 0) return [];
  if (n === 1) {
    return [{ id: 0, padreId: undefined, miembros: [0], lambdaNacimiento: 0, lambdaMuerte: 0 }];
  }
  if (mst.length === 0) return [];

  // Construir el árbol de componentes procesando aristas del MST en orden
  // descendente de mutualReach. Empezamos con todos los puntos en un único
  // componente (la raíz) y dividimos progresivamente.
  const aristasOrdenadas = [...mst].sort((a, b) => b.mutualReach - a.mutualReach);

  // adyacencia del MST para reconstruir componentes tras eliminar una arista.
  const adyacencia = new Map<number, Set<number>>();
  for (let i = 0; i < n; i++) {
    adyacencia.set(i, new Set());
  }
  for (const a of mst) {
    adyacencia.get(a.from)?.add(a.to);
    adyacencia.get(a.to)?.add(a.from);
  }

  function componentesDe(nodos: ReadonlyArray<number>, excluir: AristaMst): Array<number[]> {
    // BFS sobre los nodos del subconjunto, excluyendo la arista 'excluir'.
    const setNodos = new Set(nodos);
    const visitados = new Set<number>();
    const componentes: Array<number[]> = [];
    for (const inicio of nodos) {
      if (visitados.has(inicio)) continue;
      const comp: number[] = [];
      const cola = [inicio];
      visitados.add(inicio);
      while (cola.length > 0) {
        const actual = cola.shift();
        if (actual === undefined) break;
        comp.push(actual);
        const vecinos = adyacencia.get(actual);
        if (vecinos === undefined) continue;
        for (const v of vecinos) {
          if (!setNodos.has(v)) continue;
          if (visitados.has(v)) continue;
          if (
            (actual === excluir.from && v === excluir.to) ||
            (actual === excluir.to && v === excluir.from)
          ) {
            continue;
          }
          visitados.add(v);
          cola.push(v);
        }
      }
      componentes.push(comp.sort((a, b) => a - b));
    }
    return componentes;
  }

  const nodos: NodoArbolCondensado[] = [];
  let proximoId = 0;
  const raiz: ComponenteActivo = {
    nodoId: proximoId++,
    miembros: Array.from({ length: n }, (_, i) => i),
    lambdaNacimiento: 0,
  };
  nodos.push({
    id: raiz.nodoId,
    padreId: undefined,
    miembros: raiz.miembros,
    lambdaNacimiento: raiz.lambdaNacimiento,
    // Se actualizará al final si la raíz nunca se "muere".
    lambdaMuerte: 0,
  });

  // Activos: componentes vivos. Se actualizan al procesar cada arista.
  const activos: ComponenteActivo[] = [raiz];

  for (const a of aristasOrdenadas) {
    const lambda = a.mutualReach > 0 ? 1 / a.mutualReach : Number.POSITIVE_INFINITY;
    // Localizar el componente que contiene la arista.
    const idx = activos.findIndex((c) => c.miembros.includes(a.from) && c.miembros.includes(a.to));
    if (idx === -1) continue;
    const comp = activos[idx];
    if (comp === undefined) continue;
    const subComps = componentesDe(comp.miembros, a);
    if (subComps.length < 2) continue;
    // Filtrar sub-componentes por minClusterSize.
    const validos = subComps.filter((sc) => sc.length >= minClusterSize);
    // Marcar muerte del componente padre.
    const nodoPadreIdx = nodos.findIndex((nd) => nd.id === comp.nodoId);
    if (nodoPadreIdx !== -1) {
      const nodoPadre = nodos[nodoPadreIdx];
      if (nodoPadre !== undefined) {
        nodos[nodoPadreIdx] = { ...nodoPadre, lambdaMuerte: lambda };
      }
    }
    // Quitar el padre de activos.
    activos.splice(idx, 1);
    // Cada sub-componente válido (>= minClusterSize) es un nuevo nodo hijo.
    for (const sc of validos) {
      const nuevoNodo: NodoArbolCondensado = {
        id: proximoId++,
        padreId: comp.nodoId,
        miembros: sc,
        lambdaNacimiento: lambda,
        lambdaMuerte: lambda, // se actualizará si se divide otra vez
      };
      nodos.push(nuevoNodo);
      activos.push({
        nodoId: nuevoNodo.id,
        miembros: sc,
        lambdaNacimiento: lambda,
      });
    }
  }

  // Los componentes que siguen activos al final mueren en lambda = infinito
  // (nunca se dividen). Para EOM con datos finitos lo aproximamos con el
  // valor lambda más alto observado.
  const lambdaMax = aristasOrdenadas[0]?.mutualReach ? 1 / aristasOrdenadas[0].mutualReach : 0;
  for (let i = 0; i < nodos.length; i++) {
    const nd = nodos[i];
    if (nd === undefined) continue;
    if (nd.lambdaMuerte === nd.lambdaNacimiento && activos.some((a) => a.nodoId === nd.id)) {
      // Componente terminal vivo.
      nodos[i] = { ...nd, lambdaMuerte: lambdaMax + 1 };
    }
  }

  return nodos;
}

/**
 * Calcula la estabilidad EOM (Excess of Mass) de cada nodo del árbol
 * condensado.
 *
 * Para un nodo C: stability = |miembros(C)| * (lambda_muerte - lambda_nacimiento).
 *
 * Es una aproximación funcional al EOM clásico (que suma por punto el
 * lambda en que cada punto deja el cluster); suficiente para extracción
 * determinista en el rango de tamaños del proyecto.
 *
 * @param arbol - Array de nodos del árbol condensado.
 * @returns Mapa nodoId → estabilidad.
 */
export function estabilidadClusters(
  arbol: ReadonlyArray<NodoArbolCondensado>,
): ReadonlyMap<number, number> {
  const m = new Map<number, number>();
  for (const nd of arbol) {
    const stab = Math.max(0, nd.miembros.length * (nd.lambdaMuerte - nd.lambdaNacimiento));
    m.set(nd.id, stab);
  }
  return m;
}
