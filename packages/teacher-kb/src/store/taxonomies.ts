/**
 * @module @uni-686f6c61/teacher-kb/store/taxonomies
 *
 * Repositorio de `taxonomies` (HU-39, HU-40). Stub.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from './db.js';

export type EstadoTaxonomy = 'proposed' | 'validated' | 'superseded' | 'rejected';

export interface RegistroTaxonomy {
  readonly id: string;
  readonly status: EstadoTaxonomy;
  readonly generatedAt: string;
  readonly validatedAt?: string;
  readonly contentYaml: string;
}

export function insertarTaxonomy(_store: Store, _reg: RegistroTaxonomy): void {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.PARSER_NOT_IMPLEMENTED,
    mensaje: 'insertarTaxonomy no implementado; HU-39 difererida.',
    metadatos: { tabla: 'taxonomies' },
  });
}
