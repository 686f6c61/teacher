/**
 * @module @uni-686f6c61/teacher-kb/calendar/gaps
 *
 * Detección de huecos en el plan docente (HU-42).
 *
 * Algoritmo O(S + T) en una sola pasada tras tres SELECT iniciales:
 *  1. Carga ids de sesiones, ids de topics y bindings.
 *  2. `sesionesSinTema = sesiones \\ sesionesConBinding`.
 *  3. Conteo por tema desde bindings; `temasSinSesion = c=0`,
 *     `infrasaturaciones = 0 < c < underload`, `sobrecargas = c > overload`.
 *
 * Política de umbrales (estrictos `>` y `<`):
 *  - Defectos `overload=3`, `underload=0.5` (ADR-028).
 *  - Reconfigurables por parámetro opcional.
 *  - Resultado siempre objeto (nunca null), con cuatro listas vacías
 *    cuando no hay huecos.
 *
 */

import type { Store } from '../store/db.js';
import { type ResultadoHuecos, UMBRALES_HUECOS_DEFECTO, type UmbralesHuecos } from './tipos.js';

const SUGERENCIA_SOBRECARGA =
  'Considera dividir el tema en dos o redistribuir sesiones a temas relacionados.';
const SUGERENCIA_INFRA =
  'Tema con cobertura mínima. Considera añadir sesiones o consolidar con otro tema.';

/**
 * Resuelve los umbrales efectivos para una llamada concreta. Si el
 * caller pasa solo uno, el otro se completa con el defecto.
 */
export function resolverUmbrales(parametros?: Partial<UmbralesHuecos>): UmbralesHuecos {
  return {
    overload: parametros?.overload ?? UMBRALES_HUECOS_DEFECTO.overload,
    underload: parametros?.underload ?? UMBRALES_HUECOS_DEFECTO.underload,
  };
}

/**
 * Detecta huecos sobre el estado actual del calendario en `store`.
 *
 * @param store - Store con tablas `calendar_sessions`, `topics` y
 *   `calendar_bindings` ya pobladas.
 * @param umbrales - Umbrales explícitos. Si se omite, defectos ADR-028.
 * @returns Cuatro listas disjuntas y los umbrales efectivos aplicados.
 */
export function detectarHuecos(store: Store, umbrales?: Partial<UmbralesHuecos>): ResultadoHuecos {
  const efectivos = resolverUmbrales(umbrales);
  const db = store.conexion();

  const sesionesIds = (
    db.prepare('SELECT id FROM calendar_sessions ORDER BY fecha, id').all() as ReadonlyArray<{
      id: string;
    }>
  ).map((f) => f.id);

  const temasIds = (
    db.prepare('SELECT id FROM topics ORDER BY position, id').all() as ReadonlyArray<{ id: string }>
  ).map((f) => f.id);

  const bindings = db
    .prepare('SELECT session_id, topic_id FROM calendar_bindings')
    .all() as ReadonlyArray<{ session_id: string; topic_id: string }>;

  const sesionesConBinding = new Set<string>();
  const conteoPorTema = new Map<string, number>();
  for (const t of temasIds) conteoPorTema.set(t, 0);
  for (const b of bindings) {
    sesionesConBinding.add(b.session_id);
    // Solo contamos bindings cuyo topic existe en `topics` (defensa
    // ante FK relajadas).
    if (conteoPorTema.has(b.topic_id)) {
      conteoPorTema.set(b.topic_id, (conteoPorTema.get(b.topic_id) ?? 0) + 1);
    }
  }

  const sesionesSinTema = sesionesIds.filter((id) => !sesionesConBinding.has(id));

  const temasSinSesion: string[] = [];
  const sobrecargas: ResultadoHuecos['sobrecargas'][number][] = [];
  const infrasaturaciones: ResultadoHuecos['infrasaturaciones'][number][] = [];

  for (const [temaId, conteo] of conteoPorTema) {
    if (conteo === 0) {
      temasSinSesion.push(temaId);
      continue;
    }
    if (conteo > efectivos.overload) {
      sobrecargas.push({
        temaId,
        sesiones: conteo,
        umbral: efectivos.overload,
        sugerencia: SUGERENCIA_SOBRECARGA,
      });
      continue;
    }
    if (conteo < efectivos.underload) {
      infrasaturaciones.push({
        temaId,
        sesiones: conteo,
        umbral: efectivos.underload,
        sugerencia: SUGERENCIA_INFRA,
      });
    }
  }

  return {
    sesionesSinTema,
    temasSinSesion,
    sobrecargas,
    infrasaturaciones,
    umbralesEfectivos: efectivos,
  };
}
