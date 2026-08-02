/**
 * @module @uni-686f6c61/teacher-graph/render-svg
 *
 * Stub de render a SVG. La implementación real (mermaid-cli en sandbox
 * `child_process`) está diferida a una mini-iteración posterior. En 0.1.0
 * la firma se reserva para no romper la superficie pública cuando aterrice.
 *
 * Cumple PRD §5.o y threat model §3 (TM-GRAPH-06): mensaje estable sin
 * filtrar paths internos.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export interface OpcionesSvg {
  /** Timeout máximo del subproceso en ms (cuando se implemente). */
  readonly timeoutMs?: number;
  /** Ancho máximo de la imagen en píxeles (cuando se implemente). */
  readonly anchoMaxPx?: number;
}

/**
 * Renderiza una cadena Mermaid a SVG. **Stub**: siempre lanza
 * `KB_GRAPH_RENDER_FAILED` en 0.1.0.
 *
 * @throws {ErrorTipado} `KB_GRAPH_RENDER_FAILED` siempre.
 */
export function renderizarSvg(_mermaid: string, _opciones?: OpcionesSvg): Promise<Buffer> {
  return Promise.reject(
    new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_GRAPH_RENDER_FAILED,
      mensaje:
        'SVG requires mermaid-cli, diferido a mini-iteracion posterior. Usar renderizarMermaid() para obtener el string Mermaid.',
    }),
  );
}
