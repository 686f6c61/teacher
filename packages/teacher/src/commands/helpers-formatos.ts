/**
 * @module @uni-686f6c61/teacher/commands/helpers-formatos
 *
 * Conversores de Markdown a LaTeX, PDF de texto, DOCX (zip OOXML sin
 * compresión) y texto plano. Paso 1c del troceo de dependencias-prod.ts
 * (C6, docs/plan-troceo-monolitos.md): funciones movidas tal cual.
 */
import { Buffer } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { limpiarMarkdownInline } from './helpers-html.js';

export function markdownALatex(markdown: string): string {
  const out = [
    '\\documentclass[11pt]{article}',
    '\\usepackage[spanish]{babel}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage{hyperref}',
    '\\begin{document}',
    '',
  ];
  let listaAbierta = false;
  let verbatim = false;
  const cerrarLista = () => {
    if (listaAbierta) {
      out.push('\\end{itemize}');
      listaAbierta = false;
    }
  };
  for (const linea of markdown.split(/\r?\n/u)) {
    if (linea.trim().startsWith('```')) {
      cerrarLista();
      out.push(verbatim ? '\\end{verbatim}' : '\\begin{verbatim}');
      verbatim = !verbatim;
      continue;
    }
    if (verbatim) {
      out.push(linea);
      continue;
    }
    const h1 = linea.match(/^#\s+(.+)$/u);
    const h2 = linea.match(/^##\s+(.+)$/u);
    const h3 = linea.match(/^###\s+(.+)$/u);
    const bullet = linea.match(/^\s*[-*]\s+(.+)$/u);
    if (h1 !== null) {
      cerrarLista();
      out.push(`\\section{${escaparLatexTexto(h1[1] ?? '')}}`);
    } else if (h2 !== null) {
      cerrarLista();
      out.push(`\\subsection{${escaparLatexTexto(h2[1] ?? '')}}`);
    } else if (h3 !== null) {
      cerrarLista();
      out.push(`\\subsubsection{${escaparLatexTexto(h3[1] ?? '')}}`);
    } else if (bullet !== null) {
      if (!listaAbierta) {
        out.push('\\begin{itemize}');
        listaAbierta = true;
      }
      out.push(`\\item ${escaparLatexTexto(limpiarMarkdownInline(bullet[1] ?? ''))}`);
    } else if (linea.trim().length === 0) {
      cerrarLista();
      out.push('');
    } else {
      cerrarLista();
      const texto = limpiarMarkdownInline(linea).trim();
      if (texto.length === 0) {
        out.push('');
      } else {
        out.push(escaparLatexTexto(texto), '');
      }
    }
  }
  cerrarLista();
  if (verbatim) out.push('\\end{verbatim}');
  out.push('', '\\end{document}', '');
  return out.join('\n');
}

export function crearPdfTexto(texto: string): Buffer {
  const paginas = partirEnPaginas(envolverLineas(texto, 92), 48);
  const objetos: string[] = [];
  objetos.push('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = paginas.map((_p, i) => `${String(4 + i * 2)} 0 R`).join(' ');
  objetos.push(`<< /Type /Pages /Kids [${kids}] /Count ${String(paginas.length)} >>`);
  objetos.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  for (let i = 0; i < paginas.length; i++) {
    const pageId = 4 + i * 2;
    const streamId = pageId + 1;
    objetos.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(streamId)} 0 R >>`,
    );
    const contenido = crearStreamPaginaPdf(paginas[i] ?? []);
    objetos.push(
      `<< /Length ${String(Buffer.byteLength(contenido, 'latin1'))} >>\nstream\n${contenido}\nendstream`,
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objetos.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${String(i + 1)} 0 obj\n${objetos[i] ?? ''}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${String(objetos.length + 1)}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${String(objetos.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

export function crearStreamPaginaPdf(lineas: readonly string[]): string {
  const out = ['BT', '/F1 10 Tf', '50 790 Td', '14 TL'];
  for (const linea of lineas) {
    out.push(`(${escaparPdfLatin1(linea)}) Tj`, 'T*');
  }
  out.push('ET');
  return out.join('\n');
}

export function crearDocxDesdeMarkdown(markdown: string, ruta: string): void {
  const zip = crearZipSinCompresion([
    { ruta: '[Content_Types].xml', contenido: Buffer.from(contenidoTypesDocx(), 'utf8') },
    { ruta: '_rels/.rels', contenido: Buffer.from(relacionesDocx(), 'utf8') },
    {
      ruta: 'word/document.xml',
      contenido: Buffer.from(documentXmlDesdeMarkdown(markdown), 'utf8'),
    },
  ]);
  writeFileSync(ruta, zip);
}

export function contenidoTypesDocx(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '</Types>',
  ].join('');
}

export function relacionesDocx(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
    '</Relationships>',
  ].join('');
}

export function documentXmlDesdeMarkdown(markdown: string): string {
  const body: string[] = [];
  let verbatim = false;
  for (const linea of markdown.split(/\r?\n/u)) {
    if (linea.trim().startsWith('```')) {
      verbatim = !verbatim;
      continue;
    }
    const texto = verbatim ? linea : limpiarMarkdownInline(linea.replace(/^#{1,6}\s+/u, ''));
    if (texto.trim().length === 0) {
      body.push('<w:p/>');
    } else {
      body.push(`<w:p><w:r><w:t xml:space="preserve">${escaparXml(texto)}</w:t></w:r></w:p>`);
    }
  }
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '<w:body>',
    ...body,
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
    '</w:body>',
    '</w:document>',
  ].join('');
}

export interface EntradaZip {
  readonly ruta: string;
  readonly contenido: Buffer;
}

export function crearZipSinCompresion(entradas: readonly EntradaZip[]): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let offset = 0;
  for (const entrada of entradas) {
    const nombre = Buffer.from(entrada.ruta.replace(/\\/g, '/'), 'utf8');
    const crc = crc32(entrada.contenido);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entrada.contenido.length, 18);
    local.writeUInt32LE(entrada.contenido.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    local.writeUInt16LE(0, 28);
    locales.push(local, nombre, entrada.contenido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entrada.contenido.length, 20);
    central.writeUInt32LE(entrada.contenido.length, 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrales.push(central, nombre);
    offset += local.length + nombre.length + entrada.contenido.length;
  }
  const centralDir = Buffer.concat(centrales);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entradas.length, 8);
  eocd.writeUInt16LE(entradas.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locales, centralDir, eocd]);
}

const CRC32_TABLA = crearTablaCrc32();

export function crearTablaCrc32(): Uint32Array {
  const tabla = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tabla[i] = c >>> 0;
  }
  return tabla;
}

export function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = (CRC32_TABLA[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function markdownATextoPlano(markdown: string): string {
  return markdown
    .split(/\r?\n/u)
    .filter((linea) => !linea.trim().startsWith('```'))
    .map((linea) => limpiarMarkdownInline(linea.replace(/^#{1,6}\s+/u, '')))
    .join('\n');
}

export function envolverLineas(texto: string, ancho: number): readonly string[] {
  const out: string[] = [];
  for (const linea of texto.split(/\r?\n/u)) {
    const palabras = linea.trim().split(/\s+/u).filter(Boolean);
    if (palabras.length === 0) {
      out.push('');
      continue;
    }
    let actual = '';
    for (const palabra of palabras) {
      if (actual.length + palabra.length + 1 > ancho) {
        out.push(actual);
        actual = palabra;
      } else {
        actual = actual.length === 0 ? palabra : `${actual} ${palabra}`;
      }
    }
    if (actual.length > 0) out.push(actual);
  }
  return out.length > 0 ? out : [''];
}

export function partirEnPaginas(lineas: readonly string[], porPagina: number): readonly string[][] {
  const paginas: string[][] = [];
  for (let i = 0; i < lineas.length; i += porPagina) {
    paginas.push(lineas.slice(i, i + porPagina));
  }
  return paginas.length > 0 ? paginas : [['']];
}

export function escaparLatexTexto(texto: string): string {
  return texto
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/\$/g, '\\$')
    .replace(/#/g, '\\#')
    .replace(/_/g, '\\_')
    .replace(/{/g, '\\{')
    .replace(/}/g, '\\}')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

export function escaparPdfLatin1(texto: string): string {
  return reemplazarFueraDeLatin1(
    texto
      .replace(/[“”]/gu, '"')
      .replace(/[‘’]/gu, "'")
      .replace(/[–—]/gu, '-')
      .replace(/[→➜➡]/gu, '->')
      .replace(/[←]/gu, '<-')
      .replace(/[≥]/gu, '>=')
      .replace(/[≤]/gu, '<=')
      .replace(/[×]/gu, 'x')
      .replace(/[·]/gu, '*')
      .replace(/[•]/gu, '-'),
  )
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function escaparXml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function reemplazarFueraDeLatin1(texto: string): string {
  let out = '';
  for (let i = 0; i < texto.length; i++) {
    const codigo = texto.charCodeAt(i);
    if (codigo === 9 || codigo === 10 || codigo === 13 || (codigo >= 32 && codigo <= 255)) {
      out += texto[i] ?? '';
    } else {
      out += '?';
    }
  }
  return out;
}
