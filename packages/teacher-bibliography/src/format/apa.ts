/**
 * @module @uni-686f6c61/teacher-bibliography/format/apa
 *
 * Formateador APA 7. Función pura sin I/O. Despacha por `tipo` y aplica
 * la regla de listado de autores APA (hasta 20: separados por coma con
 * "&" antes del último; ≥21: lista los 19 primeros, elipsis, y el último).
 *
 * Defensa (TM-BIB-04): este módulo NO introduce HTML. La sanitización
 * `stripHtml` se aplica en la cache (`cache/store.ts`) AL GUARDAR los
 * campos textuales, no aquí. Pero `formatearApa` tampoco interpreta
 * Markdown ni HTML: produce texto plano.
 *
 * Errores: `KB_BIB_APA_FORMAT_FAILED` cuando el `tipo` no está en el
 * catálogo cerrado. No exponemos el cuerpo del proveedor en el mensaje.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Autor, MetadataReferencia } from '../tipos.js';

const LIMITE_AUTORES_LISTADOS = 20;

function autorAString(autor: Autor): string {
  const iniciales = autor.iniciales.trim();
  if (iniciales.length === 0) return autor.apellido;
  return `${autor.apellido}, ${iniciales}`;
}

/**
 * Sufijo del bloque "autores + año". APA 7 exige punto tras el bloque
 * de autor cuando éste es entidad corporativa (sin iniciales). Si el
 * último autor lleva iniciales, ya hay punto al final de las iniciales
 * y la coma+espacio antes de "(año)" basta.
 */
function separadorAutorAnio(autores: ReadonlyArray<Autor>): string {
  if (autores.length === 1) {
    const unico = autores[0];
    if (unico && unico.iniciales.trim().length === 0) return '. ';
  }
  return ' ';
}

function listarAutores(autores: ReadonlyArray<Autor>): string {
  if (autores.length === 0) return '';
  if (autores.length === 1) {
    const unico = autores[0];
    return unico ? autorAString(unico) : '';
  }
  if (autores.length <= LIMITE_AUTORES_LISTADOS) {
    const todosMenosUltimo = autores
      .slice(0, autores.length - 1)
      .map((a) => autorAString(a))
      .join(', ');
    const ultimo = autores[autores.length - 1];
    return ultimo ? `${todosMenosUltimo}, & ${autorAString(ultimo)}` : todosMenosUltimo;
  }
  // ≥ 21 autores: 19 primeros + elipsis + último (APA 7 § 9.8).
  const primeros19 = autores
    .slice(0, 19)
    .map((a) => autorAString(a))
    .join(', ');
  const ultimo = autores[autores.length - 1];
  return ultimo ? `${primeros19}, ..., ${autorAString(ultimo)}` : primeros19;
}

function bloqueDoiOUrl(metadata: MetadataReferencia): string {
  if (metadata.doi !== undefined && metadata.doi.length > 0) {
    return ` https://doi.org/${metadata.doi}`;
  }
  if (metadata.url !== undefined && metadata.url.length > 0) {
    if (metadata.fechaAcceso !== undefined) {
      return ` Recuperado el ${metadata.fechaAcceso} de ${metadata.url}`;
    }
    return ` ${metadata.url}`;
  }
  return '';
}

function formatearArticle(m: MetadataReferencia): string {
  const autores = listarAutores(m.autores);
  const sep = separadorAutorAnio(m.autores);
  const revista = m.revista ?? '';
  const volumen = m.volumen ?? '';
  const paginas = m.paginas ?? '';
  const bloqueRevista = [revista, volumen, paginas].filter((s) => s.length > 0).join(', ');
  const cola = bloqueDoiOUrl(m);
  const sufijoRevista = bloqueRevista.length > 0 ? ` ${bloqueRevista}.` : '';
  return `${autores}${sep}(${m.anio}). ${m.titulo}.${sufijoRevista}${cola}`.trim();
}

function formatearBook(m: MetadataReferencia): string {
  const autores = listarAutores(m.autores);
  const sep = separadorAutorAnio(m.autores);
  const editorial = m.editorial !== undefined && m.editorial.length > 0 ? ` ${m.editorial}.` : '';
  const cola = bloqueDoiOUrl(m);
  return `${autores}${sep}(${m.anio}). ${m.titulo}.${editorial}${cola}`.trim();
}

function formatearChapter(m: MetadataReferencia): string {
  const autores = listarAutores(m.autores);
  const sep = separadorAutorAnio(m.autores);
  const editoresLabel =
    m.editores !== undefined && m.editores.length > 0
      ? `En ${m.editores.map((e) => `${e.iniciales} ${e.apellido}`).join(', ')} (Eds.), `
      : '';
  const contenedor = m.libroContenedor ?? '';
  const paginas = m.paginas !== undefined && m.paginas.length > 0 ? ` (pp. ${m.paginas})` : '';
  const editorial = m.editorial !== undefined && m.editorial.length > 0 ? `. ${m.editorial}` : '';
  const cola = bloqueDoiOUrl(m);
  return `${autores}${sep}(${m.anio}). ${m.titulo}. ${editoresLabel}${contenedor}${paginas}${editorial}.${cola}`.trim();
}

function formatearConference(m: MetadataReferencia): string {
  const autores = listarAutores(m.autores);
  const sep = separadorAutorAnio(m.autores);
  const conf = m.conferencia ?? '';
  const paginas = m.paginas !== undefined && m.paginas.length > 0 ? `, ${m.paginas}` : '';
  const cola = bloqueDoiOUrl(m);
  return `${autores}${sep}(${m.anio}). ${m.titulo}. ${conf}${paginas}.${cola}`.trim();
}

function formatearWeb(m: MetadataReferencia): string {
  const autores = listarAutores(m.autores);
  const sep = separadorAutorAnio(m.autores);
  const cola = bloqueDoiOUrl(m);
  return `${autores}${sep}(${m.anio}). ${m.titulo}.${cola}`.trim();
}

/**
 * Devuelve la cita APA 7 correspondiente a la metadata. Función pura.
 * Lanza `KB_BIB_APA_FORMAT_FAILED` si `tipo` está fuera del catálogo.
 */
export function formatearApa(metadata: MetadataReferencia): string {
  switch (metadata.tipo) {
    case 'article':
      return formatearArticle(metadata);
    case 'book':
      return formatearBook(metadata);
    case 'chapter':
      return formatearChapter(metadata);
    case 'conference':
      return formatearConference(metadata);
    case 'web':
      return formatearWeb(metadata);
    default:
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_BIB_APA_FORMAT_FAILED,
        mensaje: `Tipo APA desconocido: ${String((metadata as { tipo: string }).tipo)}`,
        metadatos: { tipo: String((metadata as { tipo: string }).tipo) },
      });
  }
}
