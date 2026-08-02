/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/extract
 *
 * Extracción de clusters estables del árbol condensado por EOM.
 *
 * Algoritmo:
 *   1. Calcular estabilidad de cada nodo (`estabilidadClusters`).
 *   2. Para cada nodo, decidir si "seleccionarlo" como cluster final o si
 *      conviene más seleccionar a sus hijos: regla EOM clásica.
 *   3. Si un punto no cae en ningún cluster seleccionado, se etiqueta como
 *      ruido (-1).
 *
 * Determinismo: el árbol viene determinista del MST. Los empates en
 * estabilidad se resuelven eligiendo el sub-árbol con menor id de miembro
 * de menor índice.
 *
 */

import { estabilidadClusters, type NodoArbolCondensado } from './tree.js';

interface NodoExtra {
  readonly hijos: ReadonlyArray<number>;
  readonly minMiembro: number;
}

/**
 * Extrae los clusters estables del árbol y asigna una etiqueta a cada
 * punto.
 *
 * @param arbol - Árbol condensado.
 * @param n - Número total de puntos.
 * @param minClusterSize - Tamaño mínimo de cluster válido.
 * @returns Array de longitud N con la etiqueta de cada punto (-1 = ruido).
 */
export function extraerClustersEstables(
  arbol: ReadonlyArray<NodoArbolCondensado>,
  n: number,
  minClusterSize: number,
): ReadonlyArray<number> {
  if (n === 0) return [];

  const labels = new Array<number>(n).fill(-1);
  if (arbol.length === 0) {
    return labels;
  }

  const idMap = new Map<number, NodoArbolCondensado>();
  for (const nd of arbol) idMap.set(nd.id, nd);

  // Hijos por nodo + mínimo miembro (tie-break por orden).
  const extra = new Map<number, NodoExtra>();
  for (const nd of arbol) {
    const hijos: number[] = [];
    for (const otro of arbol) {
      if (otro.padreId === nd.id) hijos.push(otro.id);
    }
    hijos.sort((a, b) => {
      const ma = idMap.get(a)?.miembros[0] ?? 0;
      const mb = idMap.get(b)?.miembros[0] ?? 0;
      return ma - mb;
    });
    const minM = Math.min(...nd.miembros.map((m) => m));
    extra.set(nd.id, { hijos, minMiembro: minM });
  }

  const estabilidades = estabilidadClusters(arbol);

  // Decisión EOM: post-orden DFS. Para cada nodo:
  //   suma_hijos = sum(decision(hijo))
  //   si estabilidad(nodo) > suma_hijos: seleccionar nodo, descartar hijos
  //   si no: seleccionar hijos (propagar)
  // La raíz nunca se selecciona (es todo el dataset).
  const decisionEstabilidad = new Map<number, number>();
  const seleccionado = new Set<number>();

  function dfs(nodoId: number): number {
    const nd = idMap.get(nodoId);
    if (nd === undefined) return 0;
    const ex = extra.get(nodoId);
    if (ex === undefined) return 0;
    if (ex.hijos.length === 0) {
      // Hoja: candidata si miembros >= minClusterSize.
      if (nd.miembros.length < minClusterSize) {
        decisionEstabilidad.set(nodoId, 0);
        return 0;
      }
      const stab = estabilidades.get(nodoId) ?? 0;
      decisionEstabilidad.set(nodoId, stab);
      seleccionado.add(nodoId);
      return stab;
    }
    let sumaHijos = 0;
    for (const h of ex.hijos) sumaHijos += dfs(h);
    const stab = estabilidades.get(nodoId) ?? 0;
    const esRaiz = nd.padreId === undefined;
    if (!esRaiz && stab >= sumaHijos && nd.miembros.length >= minClusterSize) {
      // Seleccionar este nodo, deseleccionar descendientes.
      function deseleccionarDescendientes(id: number): void {
        seleccionado.delete(id);
        const e = extra.get(id);
        if (e === undefined) return;
        for (const h of e.hijos) deseleccionarDescendientes(h);
      }
      for (const h of ex.hijos) deseleccionarDescendientes(h);
      seleccionado.add(nodoId);
      decisionEstabilidad.set(nodoId, stab);
      return stab;
    }
    decisionEstabilidad.set(nodoId, sumaHijos);
    return sumaHijos;
  }

  // Raíz = primer nodo (id=0).
  const raiz = arbol.find((nd) => nd.padreId === undefined);
  if (raiz !== undefined) {
    dfs(raiz.id);
  }

  // Asignar etiquetas. Cada cluster seleccionado obtiene una etiqueta
  // entera consecutiva, ordenada por minMiembro (determinismo).
  const sel = Array.from(seleccionado);
  sel.sort((a, b) => {
    const ma = extra.get(a)?.minMiembro ?? 0;
    const mb = extra.get(b)?.minMiembro ?? 0;
    return ma - mb;
  });
  for (let etiqueta = 0; etiqueta < sel.length; etiqueta++) {
    const id = sel[etiqueta];
    if (id === undefined) continue;
    const nd = idMap.get(id);
    if (nd === undefined) continue;
    for (const m of nd.miembros) {
      labels[m] = etiqueta;
    }
  }

  return labels;
}
