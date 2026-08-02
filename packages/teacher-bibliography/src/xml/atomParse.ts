/**
 * @module @uni-686f6c61/teacher-bibliography/xml/atomParse
 *
 * Parser Atom de arXiv aislado en su propio módulo (ADR-038). Cumple la
 * **condición 1** del threat model (TM-BIB-02 XXE/billion laughs):
 *
 *   - `fast-xml-parser@5.8.0` con las 4 opciones obligatorias:
 *       processEntities: false
 *       ignoreAttributes: false
 *       parseAttributeValue: false
 *       allowBooleanAttributes: false
 *   - **DOCTYPE rejection explícito** (condición 10): cualquier DTD o
 *     entidad declarada rechaza el cuerpo con
 *     `KB_BIB_XML_DOCTYPE_REJECTED` ANTES de pasar al parser.
 *   - Profundidad máxima validada post-parse: > 10 niveles → rechazo.
 *
 * El módulo está aislado para que sustituir el parser en el futuro NO
 * toque los providers.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { apellidoDe } from '../matching/similarity.js';
import type { Autor, MetadataReferencia } from '../tipos.js';

const PROFUNDIDAD_MAX = 10;

/** Comprueba que el cuerpo no contiene declaraciones DOCTYPE o ENTITY. */
function rechazarDoctype(xml: string): void {
  if (/<!DOCTYPE\b/i.test(xml) || /<!ENTITY\b/i.test(xml)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_XML_DOCTYPE_REJECTED,
      mensaje: 'XML contiene declaración DOCTYPE/ENTITY (XXE rechazado)',
      metadatos: { motivo: 'doctype-rejection' },
    });
  }
}

function profundidad(valor: unknown, nivel = 0): number {
  if (nivel > PROFUNDIDAD_MAX) return nivel;
  if (Array.isArray(valor)) {
    let max = nivel;
    for (const v of valor) {
      const p = profundidad(v, nivel + 1);
      if (p > max) max = p;
      if (max > PROFUNDIDAD_MAX) return max;
    }
    return max;
  }
  if (valor !== null && typeof valor === 'object') {
    let max = nivel;
    for (const v of Object.values(valor as Record<string, unknown>)) {
      const p = profundidad(v, nivel + 1);
      if (p > max) max = p;
      if (max > PROFUNDIDAD_MAX) return max;
    }
    return max;
  }
  return nivel;
}

function comoString(valor: unknown): string {
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number') return String(valor);
  if (valor !== null && typeof valor === 'object' && '#text' in (valor as object)) {
    const txt = (valor as { '#text': unknown })['#text'];
    return typeof txt === 'string' ? txt : '';
  }
  return '';
}

function nombreAAutor(nombre: string): Autor {
  // arXiv suele dar "Nombre Apellido". Reusamos `apellidoDe` para canonizar.
  const partes = nombre.trim().split(/\s+/);
  const apellido = partes[partes.length - 1] ?? '';
  const iniciales = partes
    .slice(0, -1)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ')
    .trim();
  // Mantener el apellido en su forma original (no usamos `apellidoDe`
  // porque ése está pensado para matching, no para mostrar).
  void apellidoDe; // dejar la referencia explícita
  return {
    apellido: apellido.charAt(0).toUpperCase() + apellido.slice(1),
    iniciales,
    nombreCompleto: nombre,
  };
}

/**
 * Parsea un feed Atom de arXiv y devuelve `MetadataReferencia` para la
 * primera entrada. Si el feed no tiene entradas, devuelve `null`. Si el
 * XML está malformado, lanza `KB_BIB_PROVIDER_UNAVAILABLE`. Si contiene
 * DOCTYPE/ENTITY, lanza `KB_BIB_XML_DOCTYPE_REJECTED`.
 *
 * @param xml  Cuerpo Atom como string (ya en UTF-8). Se asume < 1 MiB.
 * @param arxivId  ID arXiv del recurso solicitado (se vuelca en el resultado).
 */
export function parsearAtomArxiv(xml: string, arxivId: string): MetadataReferencia | null {
  rechazarDoctype(xml);
  // Validación previa: si no parece XML bien formado, fail fast antes del parser.
  const validation = XMLValidator.validate(xml, {
    allowBooleanAttributes: false,
  });
  if (validation !== true) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
      mensaje: 'XML arXiv malformado',
      metadatos: { motivo: 'validator', causa: 'xml-malformed' },
    });
  }
  const parser = new XMLParser({
    processEntities: false,
    ignoreAttributes: false,
    parseAttributeValue: false,
    allowBooleanAttributes: false,
    attributeNamePrefix: '@',
    isArray: (name) => name === 'entry' || name === 'author',
  });
  let parsed: unknown;
  try {
    parsed = parser.parse(xml);
  } catch (err) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
      mensaje: 'Error de parseo XML arXiv',
      metadatos: { motivo: 'parser-throw' },
      causa: err,
    });
  }
  // Validación de profundidad (defensa anti-DoS post-parse).
  if (profundidad(parsed) > PROFUNDIDAD_MAX) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
      mensaje: `XML arXiv excede profundidad máxima (${PROFUNDIDAD_MAX})`,
      metadatos: { motivo: 'depth-exceeded' },
    });
  }

  const feed = (parsed as Record<string, unknown>)['feed'];
  if (feed === null || typeof feed !== 'object') return null;
  const feedObj = feed as Record<string, unknown>;
  const entries = feedObj['entry'];
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const entry = entries[0] as Record<string, unknown>;

  const titulo = comoString(entry['title']).trim();
  if (titulo.length === 0) return null;

  const published = comoString(entry['published']);
  const anioMatch = published.match(/^(\d{4})/);
  const anio = anioMatch ? Number.parseInt(anioMatch[1] ?? '0', 10) : 0;

  const autoresRaw = entry['author'];
  const autores: Autor[] = [];
  if (Array.isArray(autoresRaw)) {
    for (const a of autoresRaw) {
      const nombre =
        a !== null && typeof a === 'object'
          ? comoString((a as Record<string, unknown>)['name'])
          : '';
      if (nombre.length > 0) autores.push(nombreAAutor(nombre));
    }
  }

  const abstract = comoString(entry['summary']).trim();

  return {
    tipo: 'article',
    titulo,
    autores,
    anio: anio > 0 ? anio : 1970,
    arxivId,
    ...(abstract.length > 0 ? { abstract } : {}),
  };
}

/** Tamaño máximo del cuerpo arXiv (condición 1 § max body 1 MiB). */
export const MAX_BYTES_ARXIV = 1 * 1024 * 1024;
