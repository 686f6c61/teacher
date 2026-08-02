/**
 * @module @uni-686f6c61/teacher-graph/extract/definiciones
 *
 * Detector heurístico de definiciones de conceptos en los chunks del tema.
 * Marcadores léxicos reconocidos:
 *
 *   - "X se define como Y"
 *   - "X es Y"
 *   - "X consiste en Y"
 *
 * Las definiciones extraídas se truncan al límite del modelo
 * (`LIMITES.MAX_DEFINICION_BYTES` = 4096 bytes UTF-8).
 *
 * Determinismo: el orden de salida es lexicográfico por id de concepto.
 */

import type { Concepto } from '../model.js';
import { LIMITES } from '../model.js';
import type { ChunkConTexto } from './tipos.js';

const PATRON_DEFINE_COMO =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\w\sÁÉÍÓÚáéíóúÑñ-]{2,40}?)\s+se\s+define\s+como\s+([^.]{4,200})\./giu;
const PATRON_ES =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\w\sÁÉÍÓÚáéíóúÑñ-]{2,40}?)\s+es\s+(un|una)?\s*([^.]{4,200})\./giu;
const PATRON_CONSISTE =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\w\sÁÉÍÓÚáéíóúÑñ-]{2,40}?)\s+consiste\s+en\s+([^.]{4,200})\./giu;

function normalizarLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^(un|una|el|la|los|las)\s+/iu, '')
    .trim();
}

function idDesdeLabel(label: string): string {
  // Slug sin acentos para cumplir REGEX_ID (^[A-Za-z0-9._-]{1,128}$).
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length === 0 ? 'concepto' : slug.slice(0, 64);
}

function truncarDefinicion(texto: string): string {
  const buf = Buffer.from(texto, 'utf8');
  if (buf.byteLength <= LIMITES.MAX_DEFINICION_BYTES) return texto;
  return new TextDecoder('utf-8', { fatal: false }).decode(
    buf.subarray(0, LIMITES.MAX_DEFINICION_BYTES),
  );
}

/**
 * Detecta conceptos con definición a partir de los chunks del tema.
 *
 * @param chunks Lista de chunks (id + texto).
 * @param topicId Id del tema al que pertenecen los conceptos extraídos.
 * @returns Lista de conceptos detectados, deduplicados por id.
 */
export function detectarDefiniciones(
  chunks: ReadonlyArray<ChunkConTexto>,
  topicId: string,
): ReadonlyArray<Concepto> {
  const detectados = new Map<string, Concepto>();
  for (const chunk of chunks) {
    aplicarPatron(chunk, topicId, PATRON_DEFINE_COMO, detectados);
    aplicarPatron(chunk, topicId, PATRON_CONSISTE, detectados);
    aplicarPatron(chunk, topicId, PATRON_ES, detectados);
  }
  return [...detectados.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function aplicarPatron(
  chunk: ChunkConTexto,
  topicId: string,
  patron: RegExp,
  acumulador: Map<string, Concepto>,
): void {
  patron.lastIndex = 0;
  const coincidencias = [...chunk.contenido.matchAll(patron)];
  for (const captura of coincidencias) {
    const grupoLabel = captura[1];
    const grupoDef = captura[captura.length - 1];
    if (grupoLabel === undefined || grupoDef === undefined) continue;
    const label = normalizarLabel(grupoLabel);
    const definicion = grupoDef.trim();
    if (label.length === 0 || definicion.length === 0) continue;
    const id = idDesdeLabel(label);
    if (!acumulador.has(id)) {
      acumulador.set(id, {
        id,
        topicId,
        label,
        definicion: truncarDefinicion(definicion),
        chunkIds: [chunk.id],
      });
    }
  }
}
