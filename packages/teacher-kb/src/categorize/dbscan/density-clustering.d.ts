/**
 * Declaración de tipos para `density-clustering@1.3.0` (dep opcional,
 * ADR-016 v2). El paquete no incluye .d.ts oficial.
 *
 * Solo se exporta el subconjunto que `dbscan.ts` consume.
 */

declare module 'density-clustering' {
  type Punto = ReadonlyArray<number>;
  type DistFn = (a: Punto, b: Punto) => number;

  export class DBSCAN {
    constructor();
    run(
      dataset: ReadonlyArray<Punto>,
      eps: number,
      minPts: number,
      distFn?: DistFn,
    ): ReadonlyArray<ReadonlyArray<number>>;
  }

  export class OPTICS {
    constructor();
    run(dataset: ReadonlyArray<Punto>, eps: number, minPts: number, distFn?: DistFn): unknown;
  }

  export class KMEANS {
    constructor();
    run(dataset: ReadonlyArray<Punto>, k: number): unknown;
  }
}
