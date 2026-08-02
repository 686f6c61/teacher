/**
 * @module @uni-686f6c61/teacher-export/types
 *
 * Discriminated union de artefactos exportables (fase 13 F13-X1).
 *
 * Importes `import type` puros: los 6 paquetes hermanos están en
 * `devDependencies` solo para los tipos. **NO se introduce ninguna
 * dependencia runtime nueva más allá de `yaml` y `zod`** (cierre del
 * patrón anti-acoplamiento iniciado en F11 con TD-WEB-01 y
 * consolidado en F13-F1).
 *
 * `FormatoExport` es lista cerrada `{md, latex}`. PDF y DOCX
 * quedan fuera por ahora: la conversión MD→PDF se hace fuera del
 * paquete (pandoc o equivalente) y DOCX se delega al consumidor.
 */

import type { MetadataReferencia } from '@uni-686f6c61/teacher-bibliography';
import type { InformeCorreccion } from '@uni-686f6c61/teacher-correction';
import type { Ejercicio } from '@uni-686f6c61/teacher-generation';
import type { AristaConcepto, Concepto } from '@uni-686f6c61/teacher-graph';
import type { Rubric } from '@uni-686f6c61/teacher-rubrics';

/** Tipos de artefacto exportables admitidos. Lista cerrada. */
export type TipoArtefacto =
  | 'ejercicio'
  | 'lote_ejercicios'
  | 'rubrica'
  | 'correccion'
  | 'bibliografia'
  | 'grafo'
  | 'calendar';

/**
 * Sesión de calendario tal como la consume el exportador. Forma
 * mínima desacoplada del schema interno de `teacher-kb`: solo
 * preservamos los campos visibles en la salida MD/LaTeX.
 *
 * Coincide subset con `CalendarYaml.sesiones` de `teacher-kb`.
 */
export interface SesionExportable {
  readonly fecha: string;
  readonly kind: string;
  readonly tema_ids: ReadonlyArray<string>;
  readonly summary?: string;
  readonly duracion_min?: number;
}

/**
 * Calendario tal como lo consume el exportador. Una lista de
 * sesiones. Subset de `CalendarYaml` para no acoplar al schema zod.
 */
export interface CalendarioExportable {
  readonly sesiones: ReadonlyArray<SesionExportable>;
}

/**
 * Grafo conceptual tal como lo consume el exportador. Coincide
 * subset con `Grafo` de `teacher-graph` pero relaja los campos
 * `topicId` y otros que el exportador no necesita.
 */
export interface GrafoExportable {
  readonly nodos: ReadonlyArray<Concepto>;
  readonly aristas: ReadonlyArray<AristaConcepto>;
}

/**
 * Discriminated union de artefactos. El campo `tipo` permite al
 * compilador inferir la forma de `dato` exhaustivamente.
 */
export type ArtefactoExportable =
  | { readonly tipo: 'ejercicio'; readonly dato: Ejercicio }
  | {
      readonly tipo: 'lote_ejercicios';
      readonly dato: ReadonlyArray<Ejercicio>;
      readonly titulo?: string;
    }
  | { readonly tipo: 'rubrica'; readonly dato: Rubric }
  | { readonly tipo: 'correccion'; readonly dato: InformeCorreccion }
  | {
      readonly tipo: 'bibliografia';
      readonly dato: ReadonlyArray<MetadataReferencia>;
      readonly titulo?: string;
    }
  | { readonly tipo: 'grafo'; readonly dato: GrafoExportable; readonly titulo?: string }
  | { readonly tipo: 'calendar'; readonly dato: CalendarioExportable; readonly titulo?: string };

/** Formato de salida. Lista cerrada. */
export type FormatoExport = 'md' | 'latex';

/** Re-export por comodidad: el caller puede importar tipos comunes desde aquí. */
export type { AristaConcepto, Concepto, Ejercicio, InformeCorreccion, MetadataReferencia, Rubric };
