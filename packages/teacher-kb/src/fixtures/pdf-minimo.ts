/**
 * @module @uni-686f6c61/teacher-kb/fixtures/pdf-minimo
 *
 * Generador determinista de PDFs minimos validos para tests y smoke.
 * Produce un PDF 1.4 con N paginas, cada una con su contenido textual
 * usando la fuente estandar `Helvetica`. Sin imagenes, sin formularios,
 * sin cifrado. Texto ASCII (los acentos y caracteres no-ASCII se
 * sustituyen por su forma sin tilde para evitar problemas con la
 * codificacion WinAnsi por defecto).
 *
 * No es un sustituto de un PDF real ni de una libreria seria. Su
 * proposito unico es alimentar tests de `pdf-digital` y el smoke E2E
 * sin depender de ficheros binarios versionados en git.
 *
 * @see packages/teacher-kb/src/ingest/parsers/pdf-digital.test.ts
 */

/**
 * Construye un PDF binario con una pagina por entrada del array.
 * Cada entrada interna es un array de lineas de texto que se renderizan
 * apiladas verticalmente. Devuelve los bytes del fichero PDF.
 *
 * @example
 * const pdf = construirPdfMinimo([
 *   ['Pagina 1, linea 1', 'Pagina 1, linea 2'],
 *   ['Pagina 2'],
 * ]);
 * fs.writeFileSync('out.pdf', pdf);
 */
export function construirPdfMinimo(paginas: ReadonlyArray<ReadonlyArray<string>>): Uint8Array {
  if (paginas.length === 0) {
    throw new Error('construirPdfMinimo requiere al menos una pagina');
  }
  const encoder = new TextEncoder();

  type Objeto = { readonly id: number; readonly cuerpo: string };
  const objetos: Objeto[] = [];

  // Estructura: 1 Catalog, 2 Pages, 3..N Page, N+1..M Contents, M+1 Font.
  const catalogId = 1;
  const pagesId = 2;
  const fontId = 3;
  const idsPaginas: number[] = [];
  const idsContenidos: number[] = [];
  let nextId = 4;
  for (let i = 0; i < paginas.length; i++) {
    idsPaginas.push(nextId++);
    idsContenidos.push(nextId++);
  }

  // 1. Catalog
  objetos.push({
    id: catalogId,
    cuerpo: `<< /Type /Catalog /Pages ${pagesId} 0 R >>`,
  });

  // 2. Pages tree
  const kids = idsPaginas.map((id) => `${id} 0 R`).join(' ');
  objetos.push({
    id: pagesId,
    cuerpo: `<< /Type /Pages /Kids [ ${kids} ] /Count ${paginas.length} >>`,
  });

  // 3. Font (Helvetica)
  objetos.push({
    id: fontId,
    cuerpo: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  });

  // Paginas y streams.
  for (let i = 0; i < paginas.length; i++) {
    const pageId = idsPaginas[i] ?? 0;
    const contentId = idsContenidos[i] ?? 0;
    objetos.push({
      id: pageId,
      cuerpo: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    });
    const lineas = paginas[i] ?? [];
    const stream = construirStreamTexto(lineas);
    objetos.push({
      id: contentId,
      cuerpo: `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    });
  }

  // Serializar.
  let cuerpo = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  // Calcular offsets en bytes; primero serializamos a string ASCII.
  for (const obj of objetos.sort((a, b) => a.id - b.id)) {
    offsets[obj.id] = encoder.encode(cuerpo).length;
    cuerpo += `${obj.id} 0 obj\n${obj.cuerpo}\nendobj\n`;
  }

  const xrefOffset = encoder.encode(cuerpo).length;
  cuerpo += `xref\n0 ${objetos.length + 1}\n`;
  cuerpo += '0000000000 65535 f \n';
  for (let id = 1; id <= objetos.length; id++) {
    const off = offsets[id] ?? 0;
    cuerpo += `${off.toString().padStart(10, '0')} 00000 n \n`;
  }
  cuerpo += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogId} 0 R >>\n`;
  cuerpo += `startxref\n${xrefOffset}\n%%EOF\n`;

  return encoder.encode(cuerpo);
}

function construirStreamTexto(lineas: ReadonlyArray<string>): string {
  const partes: string[] = ['BT', '/F1 12 Tf', '72 720 Td', '14 TL'];
  for (let i = 0; i < lineas.length; i++) {
    const txt = escaparPdfString(quitarTildes(lineas[i] ?? ''));
    if (i === 0) {
      partes.push(`(${txt}) Tj`);
    } else {
      partes.push(`T* (${txt}) Tj`);
    }
  }
  partes.push('ET');
  return partes.join('\n');
}

function escaparPdfString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Devuelve el texto sin tildes ni eñes. WinAnsiEncoding admite tildes,
 * pero al codificarlas como UTF-8 desde JavaScript dentro del stream se
 * altera la longitud declarada. Aqui simplificamos: trabajamos solo en
 * ASCII para los fixtures (no afecta a la deteccion de "formula" ni a
 * la prueba de busqueda).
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
