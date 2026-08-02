import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  archivosPrincipalesHtml,
  crearIndiceHtmlMarkdown,
  htmlInline,
  markdownAHtmlBasico,
  sanitizarUrlHtml,
} from './helpers-html.js';

describe('helpers-html', () => {
  it('renderiza Markdown inline sin dejar marcas crudas', () => {
    const html = htmlInline(
      '**Foco:** aplicar *Modus Ponens* con `regla` y [fuente](https://example.test).',
    );

    expect(html).toContain('<strong>Foco:</strong>');
    expect(html).toContain('<em>Modus Ponens</em>');
    expect(html).toContain('<code>regla</code>');
    expect(html).toContain('<a href="https://example.test">fuente</a>');
    expect(html).not.toContain('**');
    expect(html).not.toContain('`regla`');
  });

  it('renderiza negritas con énfasis anidado y separadores horizontales', () => {
    const html = markdownAHtmlBasico(
      ['**Error frecuente:** creer que las *keywords* bastan.', '', '---', '', 'Texto.'].join('\n'),
    );

    expect(html).toContain('<strong>Error frecuente:');
    expect(html).toContain('<em>keywords</em>');
    expect(html).toContain('<hr>');
    expect(html).not.toContain('**Error frecuente');
    expect(html).not.toContain('<p>---</p>');
  });

  it('convierte LaTeX docente en HTML legible para diapositivas y tablas', () => {
    const md = [
      '## Diapositiva 10',
      '',
      '**Título:** Fórmulas y Lógica en los SE',
      '',
      '- **Fórmula clave (Modus Ponens):**',
      '  $$ P \\rightarrow Q $$',
      '  $$ P $$',
      '  $$ \\therefore Q $$',
      '',
      '| Campo | Valor |',
      '| --- | --- |',
      '| Lógica | Si $A \\rightarrow B$ y $A$, entonces $B$. |',
      '',
    ].join('\n');

    const html = markdownAHtmlBasico(md);

    expect(html).toContain('<h3>Diapositiva 10</h3>');
    expect(html).toContain('<strong>Título:</strong>');
    expect(html).toContain('<strong>Fórmula clave (Modus Ponens):</strong>');
    expect(html).toContain('<div class="math-display" aria-label="Fórmula">');
    expect(html).toContain('P → Q');
    expect(html).toContain('∴ Q');
    expect(html).toContain('<span class="math-inline">A → B</span>');
    expect(html).not.toContain('$$');
    expect(html).not.toContain('\\rightarrow');
    expect(html).not.toContain('\\therefore');
  });

  it('normaliza estilos Mermaid generados por LLM a blanco y negro válido', () => {
    const html = markdownAHtmlBasico(
      [
        '# Esquema',
        '',
        '```mermaid',
        'graph TD',
        '  A[Inicio] --> B[Fin]',
        '  style B fill:#e1f5fe,stroke:#evidencia del tema',
        '```',
        '',
      ].join('\n'),
    );

    expect(html).toContain('style B fill:#ffffff,stroke:#000000,color:#000000');
    expect(html).not.toContain('stroke:#evidencia');
  });

  it('renderiza listas numeradas como listas ordenadas', () => {
    const html = markdownAHtmlBasico(['1. Primera decisión', '2. Segunda decisión'].join('\n'));

    expect(html).toContain('<ol>');
    expect(html).toContain('<li>Primera decisión</li>');
    expect(html).toContain('<li>Segunda decisión</li>');
    expect(html).not.toContain('<p>1. Primera decisión</p>');
  });

  it('no convierte multiplicaciones ni identificadores con guion bajo en cursiva', () => {
    const html = htmlInline('P_final = 150 * 0.80 * 0.25 y después *énfasis docente*.');

    expect(html).toContain('P_final = 150 * 0.80 * 0.25');
    expect(html).toContain('<em>énfasis docente</em>');
    expect(html).not.toContain('<em> 0.80 </em>');
    expect(html).not.toContain('P<em>final');
  });

  it('respeta saltos de línea explícitos dentro de tablas Markdown', () => {
    const html = markdownAHtmlBasico(
      ['| Criterio | Niveles |', '| --- | --- |', '| Claridad | Alto<br>Medio<br>Bajo |'].join(
        '\n',
      ),
    );

    expect(html).toContain('Alto<br>Medio<br>Bajo');
    expect(html).not.toContain('&lt;br&gt;');
  });

  it('mantiene listas numeradas dentro de citas Markdown', () => {
    const html = markdownAHtmlBasico(
      [
        '> Reglas:',
        '> ',
        '> 1. Si X croa, entonces X es rana.',
        '> 2. Si X canta, entonces X es canario.',
      ].join('\n'),
    );

    expect(html).toContain('<blockquote>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<li>Si X croa, entonces X es rana.</li>');
    expect(html).not.toContain('<p>1. Si X croa');
  });

  it('ordena el índice con secuencia docente y deja exportaciones al final', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-html-order-'));
    try {
      const tests = join(dir, '16-tests-opcion-unica');
      const aplicados = join(dir, '17-ejercicios-aplicados');
      const guion = join(dir, '01-guion-docente');
      const exportaciones = join(dir, '26-exportaciones', 'guion-docente');
      const visor = join(dir, '22-visor-rag');
      const data = join(dir, 'data', 'asignaturas', 'demo', 'rubrics');
      const coste = join(dir, '27-coste');
      mkdirSync(tests, { recursive: true });
      mkdirSync(aplicados, { recursive: true });
      mkdirSync(guion, { recursive: true });
      mkdirSync(exportaciones, { recursive: true });
      mkdirSync(visor, { recursive: true });
      mkdirSync(data, { recursive: true });
      mkdirSync(coste, { recursive: true });
      writeFileSync(join(tests, 'tests.md'), '# Tests\n\n1. Pregunta.', 'utf8');
      writeFileSync(
        join(aplicados, '04-ejercicios-codigo.md'),
        '# Ejercicios — Ejercicios de código\n\n- Aplicación.',
        'utf8',
      );
      writeFileSync(
        join(guion, 'guion.md'),
        '# Guion docente\n\nContenido.\n\n## Criterios no aplicables\n\n- Interno.',
        'utf8',
      );
      writeFileSync(
        join(guion, '00-auditoria-ok-ko.md'),
        '# Auditoría OK/KO\n\nTokens LLM: entrada 10, salida 20.',
        'utf8',
      );
      writeFileSync(join(exportaciones, 'guion.tex'), '\\section{Guion}', 'utf8');
      writeFileSync(join(exportaciones, 'guion.pdf'), 'PDF', 'utf8');
      writeFileSync(join(exportaciones, 'guion.docx'), 'DOCX', 'utf8');
      writeFileSync(join(visor, 'index.html'), '<!doctype html><h1>Visor RAG</h1>', 'utf8');
      writeFileSync(join(visor, 'snapshot.json'), '{"chunks":[]}', 'utf8');
      writeFileSync(join(data, 'rubrica.yml'), 'id: rubrica', 'utf8');
      writeFileSync(join(coste, 'coste-tokens.txt'), 'Tokens LLM: entrada 10', 'utf8');
      writeFileSync(join(dir, 'course.config.yml'), 'asignatura: demo', 'utf8');

      const archivos = archivosPrincipalesHtml([
        join(tests, 'tests.md'),
        join(aplicados, '04-ejercicios-codigo.md'),
        join(guion, 'guion.md'),
        join(guion, '00-auditoria-ok-ko.md'),
        join(exportaciones, 'guion.tex'),
        join(exportaciones, 'guion.pdf'),
        join(exportaciones, 'guion.docx'),
        join(visor, 'index.html'),
        join(visor, 'snapshot.json'),
        join(data, 'rubrica.yml'),
        join(coste, 'coste-tokens.txt'),
        join(dir, 'course.config.yml'),
      ]);
      const html = crearIndiceHtmlMarkdown({
        titulo: 'Índice',
        subtitulo: 'Demo',
        baseDir: dir,
        archivos,
      });

      expect(html.indexOf('Guion docente')).toBeLessThan(html.indexOf('Tests'));
      expect(html).toContain('Ejercicios aplicados');
      expect(html).not.toContain('Ejercicios de código');
      expect(html.indexOf('Tests')).toBeGreaterThan(0);
      expect(html).toContain('target="_blank" rel="noopener noreferrer"');
      expect(html).toContain('22-visor-rag/index.html');
      expect(html).toContain('26-exportaciones/guion-docente/guion.pdf');
      expect(html).toContain('26-exportaciones/guion-docente/guion.docx');
      expect(html).toContain('26-exportaciones/guion-docente/guion.tex');
      expect(html).not.toContain('artifact-nav');
      expect(html).not.toContain('Exportación: guion');
      expect(html).not.toContain('rubrica.yml');
      expect(html).not.toContain('course.config.yml');
      expect(html).not.toContain('coste-tokens.txt');
      expect(html).not.toContain('Documento generado en formatos descargables.');
      expect(html).not.toContain('Visor HTML ya generado.');
      expect(html).not.toContain('Contenido.');
      expect(html).not.toContain('1. Pregunta.');
      expect(html).not.toContain('Criterios no aplicables');
      expect(html).not.toContain('Tokens LLM');
      expect(html).not.toContain('\\section{Guion}');
      expect(html).not.toContain('snapshot.json');
      expect(html).not.toContain('&quot;chunks&quot;');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza esquemas peligrosos en href e img (S-A02)', () => {
    expect(sanitizarUrlHtml('javascript:alert(1)', 'a')).toBeUndefined();
    expect(sanitizarUrlHtml('data:text/html,<script>', 'a')).toBeUndefined();
    expect(sanitizarUrlHtml('vbscript:msgbox', 'img')).toBeUndefined();
    expect(sanitizarUrlHtml('https://example.test/doc', 'a')).toBe('https://example.test/doc');
    expect(sanitizarUrlHtml('./assets/img.png', 'img')).toBe('./assets/img.png');
    expect(sanitizarUrlHtml('data:image/png;base64,abc', 'img')).toBe('data:image/png;base64,abc');
    expect(sanitizarUrlHtml('data:image/png;base64,abc', 'a')).toBeUndefined();

    const html = htmlInline('[x](javascript:alert(1)) y [ok](https://example.test)');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('href="https://example.test"');
    expect(html).toContain('x');
  });
});
