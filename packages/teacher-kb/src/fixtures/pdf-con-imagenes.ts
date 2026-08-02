/**
 * @module @uni-686f6c61/teacher-kb/fixtures/pdf-con-imagenes
 *
 * Generador determinista de PDFs minimos con imagenes RGB embebidas
 * (fase 10, soporte de tests para `extraction/imagenes.ts`). Produce
 * PDF 1.4 con N paginas; cada pagina puede declarar 0..M imagenes con
 * datos RGB crudos (8 bits por componente, DeviceRGB, FlateDecode) y
 * una matriz de transformacion `cm` que las posiciona.
 *
 * No es un sustituto de PDFs reales con JPEG/PNG. Su unico proposito
 * es alimentar los tests del extractor de imagenes verificando que el
 * pipeline `getOperatorList` -> `objs.get` -> calculo de bbox -> hash
 * funciona de extremo a extremo.
 *
 * Tambien expone `construirPdfProtegido()` que devuelve los bytes de
 * un PDF marcado con `/Encrypt` para validar que el extractor lanza
 * `INGEST_PDF_PROTEGIDO` en lugar de un error generico.
 *
 * @see packages/teacher-kb/src/extraction/imagenes.test.ts
 */

import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';

/** Matriz de transformacion `cm` de PDF: [a b c d e f]. */
export type MatrizCm = readonly [number, number, number, number, number, number];

export interface ImagenFixture {
  readonly width: number;
  readonly height: number;
  /** Datos RGB crudos, longitud `width * height * 3`. */
  readonly rgb: ReadonlyArray<number>;
  /** Matriz `cm` que precede al operador `Do` (posicion/escala/rotacion). */
  readonly cm: MatrizCm;
}

export interface PaginaFixture {
  readonly imagenes: ReadonlyArray<ImagenFixture>;
  /**
   * Líneas de texto opcionales a renderizar en la página antes de las
   * imágenes. Usa la fuente estándar Helvetica (WinAnsi). Sólo ASCII:
   * los caracteres no-ASCII se sustituyen por su forma sin tilde para
   * evitar problemas con la codificación, igual que `pdf-minimo.ts`.
   *
   * Cuando alguna página tiene `lineasTexto` no vacío, el writer
   * declara `/F1` (Helvetica) en `/Resources/Font` y emite un bloque
   * `BT/ET` con las líneas apiladas verticalmente arriba del bloque
   * de imágenes.
   */
  readonly lineasTexto?: ReadonlyArray<string>;
}

/**
 * Construye un PDF binario con las paginas e imagenes indicadas.
 * Cada imagen se serializa como XObject `/Subtype /Image` con
 * `/Filter /FlateDecode` y `/ColorSpace /DeviceRGB`.
 *
 * Devuelve los bytes del fichero PDF, listos para pasar a pdfjs.
 */
export function construirPdfConImagenes(paginas: ReadonlyArray<PaginaFixture>): Uint8Array {
  if (paginas.length === 0) {
    throw new Error('construirPdfConImagenes requiere al menos una pagina');
  }

  // Asignacion de ids:
  //   1: Catalog
  //   2: Pages
  //   3: Font (Helvetica) — solo si alguna pagina lleva `lineasTexto` no vacio
  //   4..4+N-1: Page por pagina
  //   4+N..: Contents stream por pagina, luego XObjects de imagenes
  const idCatalog = 1;
  const idPages = 2;
  const necesitaFuente = paginas.some(
    (p) => p.lineasTexto !== undefined && p.lineasTexto.length > 0,
  );
  let nextId = 3;
  const idFont = necesitaFuente ? nextId++ : undefined;
  const idsPagina: number[] = [];
  const idsContents: number[] = [];
  const idsXObject: number[][] = [];
  for (const _ of paginas) {
    idsPagina.push(nextId++);
  }
  for (const _ of paginas) {
    idsContents.push(nextId++);
  }
  for (const pagina of paginas) {
    const ids: number[] = [];
    for (const _ of pagina.imagenes) {
      ids.push(nextId++);
    }
    idsXObject.push(ids);
  }

  let bytes = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1');
  const offsets: number[] = [];

  function escribirObj(id: number, cabecera: string, stream?: Uint8Array): void {
    offsets[id] = bytes.length;
    let txt = `${id} 0 obj\n${cabecera}\n`;
    if (stream !== undefined) {
      txt += 'stream\n';
      bytes = Buffer.concat([
        bytes,
        Buffer.from(txt, 'latin1'),
        Buffer.from(stream),
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      ]);
    } else {
      txt += 'endobj\n';
      bytes = Buffer.concat([bytes, Buffer.from(txt, 'latin1')]);
    }
  }

  // 1. Catalog
  escribirObj(idCatalog, `<< /Type /Catalog /Pages ${idPages} 0 R >>`);

  // 2. Pages
  const kids = idsPagina.map((id) => `${id} 0 R`).join(' ');
  escribirObj(idPages, `<< /Type /Pages /Kids [ ${kids} ] /Count ${paginas.length} >>`);

  // 3. Font (Helvetica WinAnsi) — solo si alguna pagina lleva texto.
  if (idFont !== undefined) {
    escribirObj(
      idFont,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    );
  }

  // Por cada pagina: Page object + Contents stream + cada XObject Image.
  for (let i = 0; i < paginas.length; i++) {
    const pagina = paginas[i];
    if (pagina === undefined) continue;
    const idPage = idsPagina[i];
    const idContents = idsContents[i];
    const idsImg = idsXObject[i];
    if (idPage === undefined || idContents === undefined || idsImg === undefined) {
      continue;
    }

    // Recursos: XObjects de imagen + fuente (si la pagina o cualquier
    // otra del documento usa texto). Declaramos `/F1` en todas las
    // paginas para mantener el shape uniforme.
    const recursosXObject = idsImg.map((id, k) => `/Im${k} ${id} 0 R`).join(' ');
    const tieneImg = idsImg.length > 0;
    const tieneFont = idFont !== undefined;
    let recursos: string;
    if (!tieneImg && !tieneFont) {
      recursos = '<< >>';
    } else {
      const partes: string[] = [];
      if (tieneImg) partes.push(`/XObject << ${recursosXObject} >>`);
      if (tieneFont) partes.push(`/Font << /F1 ${String(idFont)} 0 R >>`);
      recursos = `<< ${partes.join(' ')} >>`;
    }

    escribirObj(
      idPage,
      `<< /Type /Page /Parent ${idPages} 0 R /MediaBox [0 0 612 792] ` +
        `/Resources ${recursos} /Contents ${idContents} 0 R >>`,
    );

    // Stream de contenido: primero bloque BT/ET con las lineas de texto
    // (si las hay), luego q+cm+Do+Q por cada imagen.
    const partes: string[] = [];
    const lineas = pagina.lineasTexto;
    if (lineas !== undefined && lineas.length > 0) {
      partes.push('BT', '/F1 12 Tf', '72 720 Td', '14 TL');
      for (let li = 0; li < lineas.length; li++) {
        const txt = escaparPdfString(quitarTildes(lineas[li] ?? ''));
        if (li === 0) {
          partes.push(`(${txt}) Tj`);
        } else {
          partes.push(`T* (${txt}) Tj`);
        }
      }
      partes.push('ET');
    }
    for (let k = 0; k < pagina.imagenes.length; k++) {
      const img = pagina.imagenes[k];
      if (img === undefined) continue;
      const cm = img.cm.join(' ');
      partes.push('q', `${cm} cm`, `/Im${k} Do`, 'Q');
    }
    const streamTexto = partes.join('\n');
    const streamBytes = Buffer.from(streamTexto, 'latin1');
    escribirObj(idContents, `<< /Length ${streamBytes.length} >>`, streamBytes);

    // Cada XObject Image.
    for (let k = 0; k < pagina.imagenes.length; k++) {
      const img = pagina.imagenes[k];
      const idImg = idsImg[k];
      if (img === undefined || idImg === undefined) continue;
      if (img.rgb.length !== img.width * img.height * 3) {
        throw new Error(
          `Imagen ${k} de pagina ${i + 1}: rgb.length=${img.rgb.length} ` +
            `no coincide con width*height*3=${img.width * img.height * 3}`,
        );
      }
      const flate = deflateSync(Buffer.from(img.rgb));
      const cabecera =
        `<< /Type /XObject /Subtype /Image ` +
        `/Width ${img.width} /Height ${img.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
        `/Filter /FlateDecode /Length ${flate.length} >>`;
      escribirObj(idImg, cabecera, flate);
    }
  }

  // xref + trailer.
  const totalObjetos = nextId - 1;
  const xrefOffset = bytes.length;
  let xref = `xref\n0 ${totalObjetos + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let id = 1; id <= totalObjetos; id++) {
    const off = offsets[id] ?? 0;
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${totalObjetos + 1} /Root ${idCatalog} 0 R >>\n`;
  xref += `startxref\n${xrefOffset}\n%%EOF\n`;
  bytes = Buffer.concat([bytes, Buffer.from(xref, 'latin1')]);

  return new Uint8Array(bytes);
}

function escaparPdfString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * WinAnsiEncoding admite tildes, pero codificarlas como UTF-8 dentro
 * del stream rompe la longitud declarada. Para mantener determinismo
 * y simplicidad, trabajamos en ASCII puro (igual que `pdf-minimo.ts`).
 */
function quitarTildes(s: string): string {
  return s
    .replace(/á/g, 'a')
    .replace(/é/g, 'e')
    .replace(/í/g, 'i')
    .replace(/ó/g, 'o')
    .replace(/ú/g, 'u')
    .replace(/Á/g, 'A')
    .replace(/É/g, 'E')
    .replace(/Í/g, 'I')
    .replace(/Ó/g, 'O')
    .replace(/Ú/g, 'U')
    .replace(/ñ/g, 'n')
    .replace(/Ñ/g, 'N')
    .replace(/ü/g, 'u')
    .replace(/Ü/g, 'U');
}

/**
 * Construye un PDF minimo marcado como cifrado en el trailer. Sirve
 * para verificar que el extractor reacciona con
 * `INGEST_PDF_PROTEGIDO` (PasswordException de pdfjs con codigo
 * NEED_PASSWORD).
 */
export function construirPdfProtegido(): Uint8Array {
  const cuerpo =
    '%PDF-1.4\n' +
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
    '3 0 obj\n<< /Filter /Standard /V 1 /R 2 ' +
    '/O <0123456789abcdef0123456789abcdef> ' +
    '/U <0123456789abcdef0123456789abcdef> ' +
    '/P -4 /Length 40 >>\nendobj\n' +
    'xref\n0 4\n' +
    '0000000000 65535 f \n' +
    '0000000010 00000 n \n' +
    '0000000056 00000 n \n' +
    '0000000100 00000 n \n' +
    'trailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R ' +
    '/ID [<aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa> ' +
    '<bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb>] >>\n' +
    'startxref\n300\n%%EOF\n';
  return new Uint8Array(Buffer.from(cuerpo, 'latin1'));
}
